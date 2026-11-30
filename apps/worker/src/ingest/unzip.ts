import fs from 'node:fs/promises';
import path from 'node:path';
import AdmZip from 'adm-zip';

const MAX_ENTRIES = 5000;
const MAX_UNCOMPRESSED_BYTES = 100 * 1024 * 1024; // 100 MB

export async function unzipSafe(zipPath: string, targetDir: string): Promise<void> {
  const resolvedTarget = path.resolve(targetDir);
  await fs.mkdir(resolvedTarget, { recursive: true });

  let zip: AdmZip;
  try {
    zip = new AdmZip(zipPath);
  } catch {
    throw new Error('Invalid or corrupted .zip archive');
  }

  const entries = zip.getEntries();
  if (entries.length === 0) {
    throw new Error('Uploaded .zip archive is empty');
  }
  if (entries.length > MAX_ENTRIES) {
    throw new Error(`Zip archive exceeds maximum entry limit (${MAX_ENTRIES})`);
  }

  let totalBytes = 0;

  for (const entry of entries) {
    const rawName = entry.entryName.replace(/\\/g, '/');
    if (rawName.includes('\0') || rawName.startsWith('/')) {
      throw new Error('Unsafe zip entry path detected');
    }

    const destPath = path.resolve(resolvedTarget, rawName);
    if (destPath !== resolvedTarget && !destPath.startsWith(resolvedTarget + path.sep)) {
      throw new Error('Unsafe zip entry escaping target directory');
    }

    // Skip Unix symlinks encoded in external file attributes
    const unixMode = (entry.header.attr >>> 16) & 0o170000;
    if (unixMode === 0o120000) {
      continue;
    }

    if (entry.isDirectory) {
      await fs.mkdir(destPath, { recursive: true });
      continue;
    }

    if (entry.header.size > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('Zip entry exceeds maximum uncompressed size of 100 MB');
    }

    const buffer = entry.getData();
    totalBytes += buffer.length;
    if (totalBytes > MAX_UNCOMPRESSED_BYTES) {
      throw new Error('Zip archive exceeds maximum uncompressed size of 100 MB');
    }

    await fs.mkdir(path.dirname(destPath), { recursive: true });
    await fs.writeFile(destPath, buffer);
  }

  await unwrapSingleTopFolder(resolvedTarget);
}

async function unwrapSingleTopFolder(targetDir: string): Promise<void> {
  const items = await fs.readdir(targetDir, { withFileTypes: true });
  const visible = items.filter((item) => item.name !== '__MACOSX' && item.name !== '.DS_Store');
  if (visible.length !== 1 || !visible[0].isDirectory()) {
    return;
  }

  const innerDir = path.join(targetDir, visible[0].name);
  const innerItems = await fs.readdir(innerDir);
  for (const child of innerItems) {
    await fs.rename(path.join(innerDir, child), path.join(targetDir, child));
  }
  await fs.rm(innerDir, { recursive: true, force: true });
}
