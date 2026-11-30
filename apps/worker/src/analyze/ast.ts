import { parse } from '@babel/parser';
import _traverse, { type NodePath } from '@babel/traverse';
import type * as t from '@babel/types';
import type { FileInfo, FunctionInfo, RawFinding } from '@codementor/shared';

const traverse = (
  typeof _traverse === 'function'
    ? _traverse
    : (_traverse as unknown as { default: typeof _traverse }).default
);

const ROUTE_METHODS = new Set(['use', 'get', 'post', 'put', 'delete', 'patch', 'all']);
const SQL_METHODS = new Set(['query', 'execute', 'raw', 'unsafe']);
const DB_OR_HTTP_NAMES =
  /(query|execute|find|findOne|findMany|create|update|delete|save|insert|fetch|axios|request|get|post|put|send|invoke)/i;
const SQL_KEYWORDS = /\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE|DROP|ALTER|JOIN|INTO)\b/i;
const ERROR_WRAPPERS = new Set(['asyncHandler', 'catchAsync', 'expressAsyncHandler', 'wrapAsync']);

export interface AstAnalysisResult {
  files: FileInfo[];
  findings: RawFinding[];
}

export function analyzeAst(
  codeFiles: string[],
  fileContents: Map<string, string>,
): AstAnalysisResult {
  const files: FileInfo[] = [];
  const findings: RawFinding[] = [];
  let serverEntryFile: string | null = null;
  let anyUnhandledRejection = false;

  for (const filePath of codeFiles) {
    const code = fileContents.get(filePath) ?? '';
    const loc = code.split('\n').length;

    let ast: ReturnType<typeof parse>;
    try {
      ast = parse(code, {
        sourceType: 'unambiguous',
        errorRecovery: true,
        plugins: ['jsx', 'typescript', 'decorators-legacy'],
      });
    } catch {
      files.push({
        path: filePath,
        loc,
        unparsed: true,
        imports: [],
        exports: [],
        functions: [],
        framework: null,
        hasUnhandledRejectionHandler: false,
      });
      continue;
    }

    const imports = new Set<string>();
    const exports = new Set<string>();
    const functions: FunctionInfo[] = [];
    let framework: FileInfo['framework'] = null;
    let hasUnhandledRejectionHandler = false;
    let hasRouteRegistrations = false;
    const fsNamespaceIds = new Set<string>(['fs']);
    const syncFsImportedIds = new Set<string>();
    const topLevelMutableStores = new Map<string, number>();

    const recordImport = (specifier: string) => {
      imports.add(specifier);
      const clean = specifier.replace(/^node:/, '');
      if (clean === 'express') framework = 'express';
      else if (clean === 'fastify') framework = 'fastify';
      else if (clean === 'koa' || clean === '@koa/router') framework = 'koa';
    };

    traverse(ast, {
      ImportDeclaration(p) {
        const src = p.node.source.value;
        recordImport(src);
        if (src === 'fs' || src === 'node:fs') {
          for (const spec of p.node.specifiers) {
            if (spec.type === 'ImportDefaultSpecifier' || spec.type === 'ImportNamespaceSpecifier') {
              fsNamespaceIds.add(spec.local.name);
            } else if (spec.type === 'ImportSpecifier') {
              const importedName =
                spec.imported.type === 'Identifier' ? spec.imported.name : spec.imported.value;
              if (importedName.endsWith('Sync')) {
                syncFsImportedIds.add(spec.local.name);
              }
            }
          }
        }
      },

      ExportNamedDeclaration(p) {
        if (p.node.source) {
          recordImport(p.node.source.value);
        }
        if (p.node.declaration) {
          const decl = p.node.declaration;
          if (decl.type === 'FunctionDeclaration' && decl.id) {
            exports.add(decl.id.name);
          } else if (decl.type === 'ClassDeclaration' && decl.id) {
            exports.add(decl.id.name);
          } else if (decl.type === 'VariableDeclaration') {
            for (const d of decl.declarations) {
              if (d.id.type === 'Identifier') exports.add(d.id.name);
            }
          }
        }
        for (const spec of p.node.specifiers) {
          if (spec.exported.type === 'Identifier') {
            exports.add(spec.exported.name);
          }
        }
      },

      ExportDefaultDeclaration() {
        exports.add('default');
      },

      ExportAllDeclaration(p) {
        recordImport(p.node.source.value);
      },

      VariableDeclarator(p) {
        // Detect require('...')
        if (
          p.node.init?.type === 'CallExpression' &&
          p.node.init.callee.type === 'Identifier' &&
          p.node.init.callee.name === 'require' &&
          p.node.init.arguments[0]?.type === 'StringLiteral'
        ) {
          const reqSpec = p.node.init.arguments[0].value;
          recordImport(reqSpec);
          if ((reqSpec === 'fs' || reqSpec === 'node:fs') && p.node.id.type === 'Identifier') {
            fsNamespaceIds.add(p.node.id.name);
          }
        }

        // Detect top-level mutable Map/Set/object/array stores
        if (p.parentPath.isVariableDeclaration() && p.parentPath.parentPath.isProgram()) {
          if (p.node.id.type === 'Identifier') {
            const varName = p.node.id.name;
            const kind = p.parentPath.node.kind;
            const init = p.node.init;
            const isMapOrSet =
              init?.type === 'NewExpression' &&
              init.callee.type === 'Identifier' &&
              (init.callee.name === 'Map' || init.callee.name === 'Set');
            const isObjectOrArray =
              init?.type === 'ObjectExpression' || init?.type === 'ArrayExpression';
            const looksLikeStore =
              /(cache|session|sessions|store|tokens|rateLimit|clients|buckets|onlineUsers)/i.test(
                varName,
              );
            if (looksLikeStore && (kind === 'let' || isMapOrSet || isObjectOrArray)) {
              topLevelMutableStores.set(varName, p.node.loc?.start.line ?? 1);
            }
          }
        }
      },

      AssignmentExpression(p) {
        const left = p.node.left;
        if (
          left.type === 'MemberExpression' &&
          left.object.type === 'Identifier' &&
          (left.object.name === 'exports' || left.object.name === 'module')
        ) {
          exports.add('cjs');
        }
      },

      Function(p) {
        const name = inferFunctionName(p);
        const startLine = p.node.loc?.start.line ?? 1;
        const endLine = p.node.loc?.end.line ?? startLine;
        const complexity = computeComplexity(p);
        functions.push({
          name,
          startLine,
          endLine,
          params: p.node.params.length,
          complexity,
        });

        if (complexity > 15) {
          findings.push({
            file: filePath,
            line: startLine,
            category: 'scalability',
            severity: 'low',
            issue: `Function "${name}" has high cyclomatic complexity (${complexity})`,
            why: 'Deeply branched functions are hard to reason about, test thoroughly, and safely extend without introducing regressions.',
            hint: 'Extract cohesive validation, transformation, or branching blocks into smaller single-purpose helper functions.',
            source: 'graph',
          });
        }
      },

      NewExpression(p) {
        if (p.node.callee.type === 'Identifier' && p.node.callee.name === 'Function') {
          findings.push({
            file: filePath,
            line: p.node.loc?.start.line ?? 1,
            category: 'security',
            severity: 'high',
            issue: 'Dynamic code generation with "new Function()"',
            why: 'Constructing functions from strings behaves like eval() and enables remote code execution if any user input reaches it.',
            hint: 'Replace dynamic code generation with explicit lookup tables, safe expression parsers, or structured configuration.',
            source: 'graph',
          });
        }
      },

      AwaitExpression(p) {
        if (!isInsideLoop(p)) return;
        const argCode = extractCalleeName(p.node.argument);
        if (argCode && DB_OR_HTTP_NAMES.test(argCode)) {
          findings.push({
            file: filePath,
            line: p.node.loc?.start.line ?? 1,
            category: 'performance',
            severity: 'medium',
            issue: `Sequential "await ${argCode}(...)" inside a loop (potential N+1 pattern)`,
            why: 'Awaiting network or database operations one-by-one in a loop multiplies latency linearly with input size and degrades throughput.',
            hint: 'Batch the database query (e.g., WHERE id = ANY($1)) or run independent requests with bounded concurrency via Promise.all.',
            source: 'graph',
          });
        }
      },

      CallExpression(p) {
        const line = p.node.loc?.start.line ?? 1;
        const callee = p.node.callee;

        // Dynamic import('x') or require('x')
        if (callee.type === 'Import' && p.node.arguments[0]?.type === 'StringLiteral') {
          recordImport(p.node.arguments[0].value);
        }
        if (
          callee.type === 'Identifier' &&
          callee.name === 'require' &&
          p.node.arguments[0]?.type === 'StringLiteral'
        ) {
          recordImport(p.node.arguments[0].value);
        }

        // process.on('unhandledRejection', ...)
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'process' &&
          callee.property.type === 'Identifier' &&
          (callee.property.name === 'on' || callee.property.name === 'addListener') &&
          p.node.arguments[0]?.type === 'StringLiteral' &&
          p.node.arguments[0].value === 'unhandledRejection'
        ) {
          hasUnhandledRejectionHandler = true;
          anyUnhandledRejection = true;
        }

        // eval(...)
        if (callee.type === 'Identifier' && callee.name === 'eval') {
          findings.push({
            file: filePath,
            line,
            category: 'security',
            severity: 'high',
            issue: 'Dangerous use of eval()',
            why: 'eval() executes arbitrary JavaScript in the current scope, creating a critical code-injection vector and disabling V8 optimizations.',
            hint: 'Parse data with JSON.parse or replace dynamic evaluation with a whitelist dispatch map.',
            source: 'graph',
          });
        }

        // Synchronous fs calls inside route/request handlers
        const syncFsName = getSyncFsCallName(callee, fsNamespaceIds, syncFsImportedIds);
        if (syncFsName && isInsideRouteHandler(p)) {
          findings.push({
            file: filePath,
            line,
            category: 'performance',
            severity: 'high',
            issue: `Synchronous filesystem call "${syncFsName}" inside a request handler`,
            why: 'Synchronous I/O blocks the single Node.js event loop thread, freezing all concurrent HTTP requests until disk I/O finishes.',
            hint: 'Use async filesystem promises from "node:fs/promises" and await them instead.',
            source: 'graph',
          });
        }

        // JSON.parse outside try/catch inside route handler
        if (
          callee.type === 'MemberExpression' &&
          callee.object.type === 'Identifier' &&
          callee.object.name === 'JSON' &&
          callee.property.type === 'Identifier' &&
          callee.property.name === 'parse' &&
          !isInsideTryBlock(p) &&
          isInsideRouteHandler(p)
        ) {
          findings.push({
            file: filePath,
            line,
            category: 'error_handling',
            severity: 'low',
            issue: 'Unprotected JSON.parse() inside request handler without try/catch',
            why: 'Malformed JSON throws a synchronous SyntaxError that can crash or return an unhandled 500 error if not caught.',
            hint: 'Wrap JSON.parse in a try/catch block and handle invalid payloads with a controlled 400 error.',
            source: 'graph',
          });
        }

        // String-concatenated or interpolated SQL in .query(...) / .execute(...)
        if (
          callee.type === 'MemberExpression' &&
          callee.property.type === 'Identifier' &&
          SQL_METHODS.has(callee.property.name)
        ) {
          const firstArg = p.node.arguments[0];
          if (firstArg && isDynamicSqlString(firstArg)) {
            findings.push({
              file: filePath,
              line,
              category: 'security',
              severity: 'critical',
              issue: `Potential SQL injection via dynamic string in .${callee.property.name}()`,
              why: 'Interpolating or concatenating values directly into SQL queries allows attackers to alter query structure, bypass auth, or exfiltrate data.',
              hint: 'Pass placeholders ($1, $2 or ?) in a static SQL string and provide dynamic values in the separate parameters array.',
              source: 'graph',
            });
          }
        }

        // Promise .then() chain without .catch() as standalone statement
        if (
          callee.type === 'MemberExpression' &&
          callee.property.type === 'Identifier' &&
          callee.property.name === 'then' &&
          p.parentPath.isExpressionStatement() &&
          p.node.arguments.length < 2
        ) {
          findings.push({
            file: filePath,
            line,
            category: 'error_handling',
            severity: 'low',
            issue: 'Floating promise .then() chain without a .catch() handler',
            why: 'Rejected promises without a catch handler trigger unhandled rejections that can terminate the Node.js process.',
            hint: 'Use async/await inside try/catch or attach a .catch() error handler at the end of the promise chain.',
            source: 'graph',
          });
        }

        // Route registrations: app.get('/users', async (req, res) => ...)
        if (
          callee.type === 'MemberExpression' &&
          callee.property.type === 'Identifier' &&
          ROUTE_METHODS.has(callee.property.name) &&
          callee.object.type === 'Identifier' &&
          /^(app|router|server|fastify|api)$/i.test(callee.object.name) &&
          p.node.arguments.length >= 2
        ) {
          hasRouteRegistrations = true;
          if (!serverEntryFile) serverEntryFile = filePath;

          // Check Express async route handlers lacking try/catch and error wrapper
          if (framework !== 'fastify' && framework !== 'koa') {
            for (const arg of p.node.arguments.slice(1)) {
              if (
                (arg.type === 'ArrowFunctionExpression' || arg.type === 'FunctionExpression') &&
                arg.async &&
                arg.params.length < 3 && // not an (err, req, res, next) error middleware
                arg.body.type === 'BlockStatement' &&
                !hasTopLevelTryCatch(arg.body)
              ) {
                findings.push({
                  file: filePath,
                  line: arg.loc?.start.line ?? line,
                  category: 'error_handling',
                  severity: 'medium',
                  issue: `Async route handler on .${callee.property.name}() lacks try/catch or async error wrapper`,
                  why: 'In Express 4, rejected promises from async handlers are not automatically forwarded to error middleware, causing hung requests or crashes.',
                  hint: 'Wrap async route logic in try/catch calling next(err), or wrap handlers in a reusable asyncHandler helper.',
                  source: 'graph',
                });
              } else if (
                arg.type === 'CallExpression' &&
                arg.callee.type === 'Identifier' &&
                ERROR_WRAPPERS.has(arg.callee.name)
              ) {
                // Properly wrapped; nothing to flag
              }
            }
          }
        }
      },
    });

    if (
      (hasRouteRegistrations || framework !== null) &&
      topLevelMutableStores.size > 0
    ) {
      for (const [storeName, storeLine] of topLevelMutableStores) {
        findings.push({
          file: filePath,
          line: storeLine,
          category: 'scalability',
          severity: 'medium',
          issue: `In-memory mutable state "${storeName}" in server module breaks horizontal scaling`,
          why: 'Storing sessions, rate limits, or caches in process memory causes inconsistent state across multiple instances and leaks memory if unbounded.',
          hint: 'Move shared state to an external store like Redis, or bound local caches strictly with an LRU eviction policy and TTL.',
          source: 'graph',
        });
      }
    }

    if (framework !== null && !serverEntryFile) {
      serverEntryFile = filePath;
    }

    files.push({
      path: filePath,
      loc,
      imports: [...imports],
      exports: [...exports],
      functions,
      framework,
      hasUnhandledRejectionHandler,
    });
  }

  if (serverEntryFile && !anyUnhandledRejection) {
    findings.push({
      file: serverEntryFile,
      line: 1,
      category: 'error_handling',
      severity: 'low',
      issue: 'No process.on("unhandledRejection") safety listener registered',
      why: 'Without centralized unhandledRejection/uncaughtException logging and graceful shutdown, unexpected async failures crash silently without telemetry.',
      hint: 'Register process-level unhandledRejection and uncaughtException listeners in your server entrypoint to log fatally and shut down cleanly.',
      source: 'graph',
    });
  }

  return { files, findings };
}

function inferFunctionName(p: NodePath<t.Function>): string {
  const node = p.node;
  if ((node.type === 'FunctionDeclaration' || node.type === 'FunctionExpression') && node.id) {
    return node.id.name;
  }
  if ((node.type === 'ObjectMethod' || node.type === 'ClassMethod') && node.key.type === 'Identifier') {
    return node.key.name;
  }
  if (p.parent.type === 'VariableDeclarator' && p.parent.id.type === 'Identifier') {
    return p.parent.id.name;
  }
  if (p.parent.type === 'ObjectProperty' && p.parent.key.type === 'Identifier') {
    return p.parent.key.name;
  }
  return '<anonymous>';
}

function computeComplexity(fnPath: NodePath<t.Function>): number {
  let complexity = 1;
  fnPath.traverse({
    Function(inner) {
      inner.skip();
    },
    IfStatement() {
      complexity += 1;
    },
    ForStatement() {
      complexity += 1;
    },
    ForInStatement() {
      complexity += 1;
    },
    ForOfStatement() {
      complexity += 1;
    },
    WhileStatement() {
      complexity += 1;
    },
    DoWhileStatement() {
      complexity += 1;
    },
    SwitchCase(c) {
      if (c.node.test) complexity += 1;
    },
    CatchClause() {
      complexity += 1;
    },
    ConditionalExpression() {
      complexity += 1;
    },
    LogicalExpression(l) {
      if (l.node.operator === '&&' || l.node.operator === '||' || l.node.operator === '??') {
        complexity += 1;
      }
    },
  });
  return complexity;
}

function isInsideLoop(p: NodePath): boolean {
  let cur: NodePath | null = p.parentPath;
  while (cur) {
    if (cur.isFunction()) return false;
    if (
      cur.isForStatement() ||
      cur.isForOfStatement() ||
      cur.isForInStatement() ||
      cur.isWhileStatement() ||
      cur.isDoWhileStatement()
    ) {
      return true;
    }
    cur = cur.parentPath;
  }
  return false;
}

function isInsideTryBlock(p: NodePath): boolean {
  let cur: NodePath | null = p.parentPath;
  while (cur) {
    if (cur.isFunction()) return false;
    if (cur.isTryStatement()) return true;
    cur = cur.parentPath;
  }
  return false;
}

function isInsideRouteHandler(p: NodePath): boolean {
  let cur: NodePath | null = p.parentPath;
  while (cur) {
    if (
      cur.isCallExpression() &&
      cur.node.callee.type === 'MemberExpression' &&
      cur.node.callee.property.type === 'Identifier' &&
      ROUTE_METHODS.has(cur.node.callee.property.name)
    ) {
      return true;
    }
    if (
      cur.isFunction() &&
      cur.node.params.length >= 2 &&
      cur.node.params[0]?.type === 'Identifier' &&
      /^(req|request|ctx)$/i.test(cur.node.params[0].name)
    ) {
      return true;
    }
    cur = cur.parentPath;
  }
  return false;
}

function getSyncFsCallName(
  callee: t.Expression | t.V8IntrinsicIdentifier,
  fsNamespaceIds: Set<string>,
  syncFsImportedIds: Set<string>,
): string | null {
  if (callee.type === 'Identifier' && syncFsImportedIds.has(callee.name)) {
    return callee.name;
  }
  if (
    callee.type === 'MemberExpression' &&
    callee.object.type === 'Identifier' &&
    fsNamespaceIds.has(callee.object.name) &&
    callee.property.type === 'Identifier' &&
    callee.property.name.endsWith('Sync')
  ) {
    return `${callee.object.name}.${callee.property.name}`;
  }
  return null;
}

function extractCalleeName(expr: t.Expression): string | null {
  if (expr.type !== 'CallExpression') return null;
  const c = expr.callee;
  if (c.type === 'Identifier') return c.name;
  if (c.type === 'MemberExpression' && c.property.type === 'Identifier') {
    return c.property.name;
  }
  return null;
}

function isDynamicSqlString(node: t.Node): boolean {
  if (node.type === 'TemplateLiteral' && node.expressions.length > 0) {
    const rawText = node.quasis.map((q) => q.value.raw).join(' ');
    return SQL_KEYWORDS.test(rawText);
  }
  if (node.type === 'BinaryExpression' && node.operator === '+') {
    const literals = collectStringLiterals(node);
    return SQL_KEYWORDS.test(literals);
  }
  return false;
}

function collectStringLiterals(node: t.Node): string {
  if (node.type === 'StringLiteral') return node.value;
  if (node.type === 'TemplateLiteral') return node.quasis.map((q) => q.value.raw).join(' ');
  if (node.type === 'BinaryExpression') {
    return `${collectStringLiterals(node.left)} ${collectStringLiterals(node.right)}`;
  }
  return '';
}

function hasTopLevelTryCatch(body: t.BlockStatement): boolean {
  return body.body.some((stmt) => stmt.type === 'TryStatement');
}
