import { execFile } from 'node:child_process';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FlawSeverity, RawFinding } from '@codementor/shared';
import { logger } from '../config.js';

const execFileAsync = promisify(execFile);

const MAX_FINDINGS = 50;
const MAX_BUFFER = 50 * 1024 * 1024;
const CRITICAL_RULE_RE = /(sql-injection|command-injection|hardcoded-secret|jwt-none)/i;

interface SemgrepResultItem {
  check_id: string;
  path: string;
  start?: { line?: number };
  extra?: {
    message?: string;
    severity?: string;
  };
}

interface SemgrepJsonOutput {
  results?: SemgrepResultItem[];
}

export async function runSemgrep(projectId: string, srcDir: string): Promise<RawFinding[]> {
  try {
    let stdout = '';
    try {
      const res = await execFileAsync(
        'semgrep',
        [
          '--config',
          'p/javascript',
          '--config',
          'p/nodejs',
          '--config',
          'p/security-audit',
          '--json',
          '--quiet',
          '--timeout',
          '20',
          '--metrics=off',
          '--disable-version-check',
          srcDir,
        ],
        {
          cwd: srcDir,
          timeout: 120_000,
          maxBuffer: MAX_BUFFER,
          env: {
            ...process.env,
            HOME: '/tmp',
            SEMGREP_VERSION_CACHE_PATH: '/tmp/.semgrep_version',
          },
        },
      );
      stdout = res.stdout;
    } catch (err) {
      const execErr = err as { killed?: boolean; stdout?: string; message?: string };
      if (!execErr.killed && typeof execErr.stdout === 'string' && execErr.stdout.trim().startsWith('{')) {
        stdout = execErr.stdout;
      } else {
        logger.warn({ projectId, err: execErr.message }, 'Semgrep failed or unavailable; skipping');
        return [];
      }
    }

    const parsed = JSON.parse(stdout) as SemgrepJsonOutput;
    const findings: RawFinding[] = [];

    for (const item of parsed.results ?? []) {
      const relFile = path.isAbsolute(item.path)
        ? path.relative(srcDir, item.path).split(path.sep).join('/')
        : item.path.split(path.sep).join('/');

      if (relFile.startsWith('..')) continue;

      const rawSeverity = (item.extra?.severity || 'WARNING').toUpperCase();
      let severity: FlawSeverity =
        rawSeverity === 'ERROR' ? 'high' : rawSeverity === 'WARNING' ? 'medium' : 'low';

      if (CRITICAL_RULE_RE.test(item.check_id)) {
        severity = 'critical';
      }

      const shortRule = item.check_id.split('.').slice(-2).join('.');
      const message = item.extra?.message?.trim() || `Semgrep security finding (${shortRule})`;

      findings.push({
        file: relFile,
        line: Math.max(1, item.start?.line ?? 1),
        category: 'security',
        severity,
        issue: `[${shortRule}] ${message.slice(0, 240)}`,
        why: message,
        hint: 'Validate and sanitize untrusted inputs or replace the flagged pattern with a parameterized/safe API.',
        source: 'semgrep',
      });

      if (findings.length >= MAX_FINDINGS) {
        break;
      }
    }

    return findings;
  } catch (err) {
    logger.warn({ projectId, err }, 'Semgrep runner encountered an error; returning empty list');
    return [];
  }
}
