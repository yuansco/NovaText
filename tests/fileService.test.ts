import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  checkFilesExist,
  readFileWithMetadata,
  writeFileAtomic,
} from '../electron/main/file-system/fileService';

describe('fileService', () => {
  let tempDir = '';

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = '';
    }
  });

  it('writes and reads back files with encoding and line-ending metadata', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novatext-filesvc-'));
    const target = path.join(tempDir, 'nested', 'sample.txt');

    const writeRes = await writeFileAtomic(target, 'line1\nline2', 'utf-8-bom', 'CRLF');
    expect(writeRes.fileName).toBe('sample.txt');
    expect(writeRes.byteSize).toBeGreaterThan(0);

    const readRes = await readFileWithMetadata(target);
    expect(readRes.encoding).toBe('utf-8-bom');
    expect(readRes.lineEnding).toBe('CRLF');
    expect(readRes.content).toBe('line1\nline2');
  });

  it('checks existence of multiple paths concurrently', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'novatext-filesvc-'));
    const existing = path.join(tempDir, 'exists.txt');
    const missing = path.join(tempDir, 'missing.txt');
    await fs.writeFile(existing, 'ok', 'utf8');

    const res = await checkFilesExist([existing, missing]);
    expect(res[existing]).toBe(true);
    expect(res[missing]).toBe(false);
  });
});
