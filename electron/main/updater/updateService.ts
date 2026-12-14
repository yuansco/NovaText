import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { app, type BrowserWindow, shell } from 'electron';
import type { UpdateCheckResult, UpdateProgressEvent } from '@shared/types/ipc';

const GITHUB_REPO = 'yuansco/NovaText';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
const MAX_REDIRECTS = 5;
const ALLOWED_UPDATE_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

export function validateUpdateUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid update download URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Update download URL must use HTTPS');
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_UPDATE_HOSTS.has(host) && !host.endsWith('.githubusercontent.com')) {
    throw new Error(`Untrusted update download host: ${host}`);
  }
  return parsed.toString();
}

export function sanitizeUpdateFileName(fileName: string): string {
  const base = path.basename((fileName || '').trim());
  if (!base || base === '.' || base === '..') {
    return `novatext-update-${Date.now()}`;
  }
  const cleaned = base.replace(/[^a-zA-Z0-9._-]/g, '_');
  return cleaned || `novatext-update-${Date.now()}`;
}

export function compareVersions(remote: string, current: string): number {
  const clean = (v: string) => v.replace(/^v/i, '').trim();
  const rParts = clean(remote).split('.').map((n) => parseInt(n, 10) || 0);
  const cParts = clean(current).split('.').map((n) => parseInt(n, 10) || 0);
  const len = Math.max(rParts.length, cParts.length);
  for (let i = 0; i < len; i++) {
    const r = rParts[i] || 0;
    const c = cParts[i] || 0;
    if (r > c) return 1;
    if (r < c) return -1;
  }
  return 0;
}

interface GitHubAsset {
  name: string;
  size: number;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  name: string;
  body: string;
  published_at: string;
  assets: GitHubAsset[];
}

export async function checkForUpdates(): Promise<UpdateCheckResult> {
  const currentVersion = app.getVersion();
  const res = await fetch(LATEST_RELEASE_API, {
    headers: {
      'User-Agent': `NovaText/${currentVersion}`,
      Accept: 'application/vnd.github.v3+json',
    },
  });

  if (!res.ok) {
    throw new Error(`GitHub API returned status ${res.status}: ${res.statusText}`);
  }

  const release = (await res.json()) as GitHubRelease;
  const latestTag = release.tag_name || '';
  const hasUpdate = compareVersions(latestTag, currentVersion) > 0;

  let matchedAsset: GitHubAsset | undefined;
  if (process.platform === 'win32') {
    matchedAsset = release.assets.find((a) => a.name.endsWith('.exe'));
  } else {
    matchedAsset = release.assets.find((a) => a.name.endsWith('.deb'));
  }

  return {
    hasUpdate,
    currentVersion,
    latestVersion: latestTag.replace(/^v/i, ''),
    releaseName: release.name || latestTag,
    releaseNotes: release.body || '',
    downloadUrl: matchedAsset?.browser_download_url,
    fileName: matchedAsset?.name,
    fileSize: matchedAsset?.size,
    publishedAt: release.published_at,
  };
}

function downloadFileWithProgress(
  url: string,
  destPath: string,
  onProgress: (progress: UpdateProgressEvent) => void,
): Promise<void> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const fail = (err: Error) => {
      if (settled) return;
      settled = true;
      fs.unlink(destPath, () => {});
      reject(err);
    };

    function request(targetUrl: string, redirectsLeft: number) {
      let validatedUrl: string;
      try {
        validatedUrl = validateUpdateUrl(targetUrl);
      } catch (err) {
        fail(err instanceof Error ? err : new Error(String(err)));
        return;
      }

      https
        .get(
          validatedUrl,
          {
            headers: {
              'User-Agent': 'NovaText-Updater',
            },
          },
          (res) => {
            if (
              res.statusCode &&
              res.statusCode >= 300 &&
              res.statusCode < 400 &&
              res.headers.location
            ) {
              res.resume();
              if (redirectsLeft <= 0) {
                fail(new Error('Too many redirects while downloading update'));
                return;
              }
              const nextUrl = new URL(res.headers.location, validatedUrl).toString();
              request(nextUrl, redirectsLeft - 1);
              return;
            }

            if (res.statusCode !== 200) {
              res.resume();
              fail(new Error(`Download failed with status ${res.statusCode}`));
              return;
            }

            const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
            let receivedBytes = 0;
            const fileStream = fs.createWriteStream(destPath);

            res.on('data', (chunk: Buffer) => {
              receivedBytes += chunk.length;
              if (!fileStream.write(chunk)) {
                res.pause();
                fileStream.once('drain', () => res.resume());
              }
              const percent = totalBytes > 0 ? Math.round((receivedBytes / totalBytes) * 100) : 0;
              onProgress({
                receivedBytes,
                totalBytes,
                percent,
              });
            });

            res.on('end', () => {
              fileStream.end();
            });

            fileStream.on('finish', () => {
              if (!settled) {
                settled = true;
                resolve();
              }
            });

            fileStream.on('error', (err) => fail(err));
            res.on('error', (err) => fail(err));
          },
        )
        .on('error', (err) => fail(err));
    }

    request(url, MAX_REDIRECTS);
  });
}

export async function downloadAndInstallUpdate(
  downloadUrl: string,
  fileName: string,
  getMainWindow: () => BrowserWindow | null,
): Promise<{ success: boolean; message?: string }> {
  const tmpDir = path.resolve(os.tmpdir());
  const safeFileName = sanitizeUpdateFileName(fileName);
  const filePath = path.resolve(tmpDir, safeFileName);
  if (!filePath.startsWith(`${tmpDir}${path.sep}`)) {
    return { success: false, message: 'Invalid update file path' };
  }

  const emitProgress = (progress: UpdateProgressEvent) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('updater:progress', progress);
    }
  };

  try {
    const validatedUrl = validateUpdateUrl(downloadUrl);
    await downloadFileWithProgress(validatedUrl, filePath, emitProgress);

    if (process.platform === 'win32') {
      // Windows: launch setup installer executable
      const openErr = await shell.openPath(filePath);
      if (openErr) {
        return { success: false, message: openErr };
      }
      return { success: true, message: 'Installer launched. Please follow setup instructions.' };
    }

    // Linux: try pkexec apt install -y filePath
    return new Promise((resolve) => {
      execFile('pkexec', ['apt', 'install', '-y', filePath], async (error) => {
        if (!error) {
          try {
            fs.unlinkSync(filePath);
          } catch {
            // Ignore cleanup error
          }
          resolve({ success: true, message: 'Updated successfully. Restart NovaText to apply.' });
        } else {
          // If pkexec failed or user canceled, try opening package with system handler
          const openErr = await shell.openPath(filePath);
          if (openErr) {
            resolve({ success: false, message: openErr });
            return;
          }
          resolve({
            success: true,
            message: 'Opened package installer. Please complete installation.',
          });
        }
      });
    });
  } catch (err) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    return { success: false, message: errorMsg };
  }
}
