import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import type { FlawCategory, FlawSeverity, RawFinding } from '@codementor/shared';
import { logger } from '../config.js';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

const MAX_FINDINGS = 50;
const MAX_BUFFER = 50 * 1024 * 1024;

interface EslintMessage {
  ruleId: string | null;
  severity: 1 | 2;
  message: string;
  line?: number;
}

interface EslintFileResult {
  filePath: string;
  messages: EslintMessage[];
}

export async function runEslint(projectId: string, srcDir: string): Promise<RawFinding[]> {
  const configPath = path.join('/tmp', `eslint.${projectId}.config.mjs`);

  try {
    const securityPluginUrl = pathToFileURL(require.resolve('eslint-plugin-security')).href;
    const nodePluginUrl = pathToFileURL(require.resolve('eslint-plugin-n')).href;
    const tsParserUrl = pathToFileURL(require.resolve('@typescript-eslint/parser')).href;
    const eslintBin = require.resolve('eslint/bin/eslint.js');

    const flatConfig = `
import security from ${JSON.stringify(securityPluginUrl)};
import nodePlugin from ${JSON.stringify(nodePluginUrl)};
import tsParser from ${JSON.stringify(tsParserUrl)};

export default [
  security.configs.recommended,
  {
    files: ['**/*.{js,jsx,mjs,cjs,ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
    },
    plugins: {
      n: nodePlugin,
    },
    rules: {
      'no-eval': 'error',
      'no-implied-eval': 'error',
      'no-new-func': 'error',
      'n/no-sync': 'warn',
    },
  },
];
`;

    await fs.writeFile(configPath, flatConfig, 'utf8');

    let stdout = '';
    try {
      const res = await execFileAsync(
        process.execPath,
        [eslintBin, '--no-config-lookup', '-c', configPath, '--format', 'json', srcDir],
        {
          cwd: srcDir,
          timeout: 60_000,
          maxBuffer: MAX_BUFFER,
          env: { ...process.env, HOME: '/tmp' },
        },
      );
      stdout = res.stdout;
    } catch (err) {
      const execErr = err as { killed?: boolean; stdout?: string; message?: string };
      if (!execErr.killed && typeof execErr.stdout === 'string' && execErr.stdout.trim().startsWith('[')) {
        stdout = execErr.stdout;
      } else {
        logger.warn({ projectId, err: execErr.message }, 'ESLint failed; continuing without ESLint findings');
        return [];
      }
    }

    const parsed = JSON.parse(stdout) as EslintFileResult[];
    const findings: RawFinding[] = [];

    for (const fileRes of parsed) {
      const relFile = path.relative(srcDir, fileRes.filePath).split(path.sep).join('/');
      if (relFile.startsWith('..')) continue;

      for (const msg of fileRes.messages) {
        if (!msg.ruleId) continue;
        const mapped = mapEslintRule(msg.ruleId);
        if (!mapped) continue;

        const severity: FlawSeverity = msg.severity === 2 ? 'high' : 'medium';
        findings.push({
          file: relFile,
          line: Math.max(1, msg.line ?? 1),
          category: mapped,
          severity,
          issue: `[${msg.ruleId}] ${msg.message}`,
          why: `Flagged by ESLint rule "${msg.ruleId}": ${msg.message}`,
          hint: `Review how inputs or I/O calls are handled around line ${msg.line ?? 1} to satisfy ${msg.ruleId}.`,
          source: 'eslint',
        });

        if (findings.length >= MAX_FINDINGS) {
          return findings;
        }
      }
    }

    return findings;
  } catch (err) {
    logger.warn({ projectId, err }, 'ESLint runner encountered an error; returning empty list');
    return [];
  } finally {
    await fs.rm(configPath, { force: true }).catch(() => undefined);
  }
}

function mapEslintRule(ruleId: string): FlawCategory | null {
  if (
    ruleId.startsWith('security/') ||
    ruleId === 'no-eval' ||
    ruleId === 'no-implied-eval' ||
    ruleId === 'no-new-func'
  ) {
    return 'security';
  }
  if (ruleId === 'n/no-sync' || ruleId === 'no-sync') {
    return 'performance';
  }
  return 'error_handling';
}
