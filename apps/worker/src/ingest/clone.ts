import fs from 'node:fs/promises';
import { simpleGit } from 'simple-git';
import { GITHUB_URL_REGEX } from '@codementor/shared';

export async function cloneRepository(githubUrl: string, targetDir: string): Promise<void> {
  const cleanUrl = githubUrl.trim().replace(/\/+$/, '');
  if (!GITHUB_URL_REGEX.test(cleanUrl)) {
    throw new Error('Invalid GitHub repository URL; only https://github.com/<owner>/<repo> is allowed');
  }

  await fs.mkdir(targetDir, { recursive: true });

  const git = simpleGit({
    timeout: {
      block: 60_000,
    },
    config: [
      'core.hooksPath=/dev/null',
      'submodule.recurse=false',
      'protocol.file.allow=never',
    ],
  }).env({
    ...process.env,
    GIT_TERMINAL_PROMPT: '0',
    GIT_ASKPASS: 'echo',
  });

  await git.clone(cleanUrl, targetDir, [
    '--depth',
    '1',
    '--single-branch',
    '--no-tags',
  ]);
}
