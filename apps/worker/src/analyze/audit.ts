import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type { FlawSeverity, RawFinding } from '@codementor/shared';
import { logger } from '../config.js';

const execFileAsync = promisify(execFile);

const MAX_FINDINGS = 20;
const MAX_BUFFER = 50 * 1024 * 1024;

interface NpmAdvisoryViaObject {
  title?: string;
  url?: string;
}

interface NpmVulnerability {
  name: string;
  severity: string;
  via?: Array<string | NpmAdvisoryViaObject>;
  fixAvailable?: boolean | { name: string; version: string };
}

interface NpmAuditOutput {
  vulnerabilities?: Record<string, NpmVulnerability>;
}

export async function runNpmAudit(
  projectId: string,
  srcDir: string,
  lockfilePaths: string[],
): Promise<RawFinding[]> {
  if (lockfilePaths.length === 0) {
    return [];
  }

  const findings: RawFinding[] = [];

  for (const lockfile of lockfilePaths) {
    if (findings.length >= MAX_FINDINGS) break;

    const lockDir = path.dirname(lockfile);
    const pkgJsonPath = path.join(lockDir, 'package.json');
    try {
      await fs.access(pkgJsonPath);
    } catch {
      continue;
    }

    const relPkgJson = path.relative(srcDir, pkgJsonPath).split(path.sep).join('/') || 'package.json';

    try {
      let stdout = '';
      try {
        const res = await execFileAsync(
          'npm',
          ['audit', '--package-lock-only', '--json', '--ignore-scripts'],
          {
            cwd: lockDir,
            timeout: 60_000,
            maxBuffer: MAX_BUFFER,
            env: {
              ...process.env,
              HOME: '/tmp',
              NPM_CONFIG_CACHE: '/tmp/.npm',
            },
          },
        );
        stdout = res.stdout;
      } catch (err) {
        const execErr = err as { killed?: boolean; stdout?: string; message?: string };
        if (!execErr.killed && typeof execErr.stdout === 'string' && execErr.stdout.trim().startsWith('{')) {
          stdout = execErr.stdout;
        } else {
          logger.warn({ projectId, err: execErr.message }, 'npm audit failed; skipping lockfile');
          continue;
        }
      }

      const parsed = JSON.parse(stdout) as NpmAuditOutput;
      const vulns = parsed.vulnerabilities ?? {};

      for (const [pkgName, vuln] of Object.entries(vulns)) {
        const mappedSeverity = mapAuditSeverity(vuln.severity);
        if (!mappedSeverity) continue;

        const titles = (vuln.via ?? [])
          .filter((v): v is NpmAdvisoryViaObject => typeof v === 'object' && v !== null)
          .map((v) => v.title)
          .filter((t): t is string => Boolean(t));

        const summaryTitle = titles[0] || `Known ${vuln.severity} vulnerability in dependency "${pkgName}"`;
        const fixNote =
          typeof vuln.fixAvailable === 'object'
            ? `Upgrade "${vuln.fixAvailable.name}" to >= ${vuln.fixAvailable.version}.`
            : vuln.fixAvailable
              ? `Update "${pkgName}" to a patched version via npm audit fix.`
              : `Check "${pkgName}" release notes or replace with an actively maintained alternative.`;

        findings.push({
          file: relPkgJson,
          line: 1,
          category: 'security',
          severity: mappedSeverity,
          issue: `Vulnerable dependency "${pkgName}": ${summaryTitle}`,
          why: `Using vulnerable versions of "${pkgName}" exposes the application to known security advisories (${vuln.severity} severity).`,
          hint: fixNote,
          source: 'audit',
        });

        if (findings.length >= MAX_FINDINGS) break;
      }
    } catch (err) {
      logger.warn({ projectId, err }, 'Failed parsing npm audit output');
    }
  }

  return findings;
}

function mapAuditSeverity(severity: string): FlawSeverity | null {
  switch (severity.toLowerCase()) {
    case 'critical':
      return 'critical';
    case 'high':
      return 'high';
    case 'moderate':
    case 'medium':
      return 'medium';
    case 'low':
      return 'low';
    default:
      return null;
  }
}
