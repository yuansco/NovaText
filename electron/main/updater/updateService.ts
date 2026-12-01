import { execFile } from 'node:child_process';
import fs from 'node:fs';
import https from 'node:https';
import os from 'node:os';
import path from 'node:path';
import { app, type BrowserWindow, shell } from 'electron';
import type { UpdateCheckResult, UpdateProgressEvent } from '@shared/types/ipc';

const GITHUB_REPO = 'yuansco/NovaText';
const LATEST_RELEASE_API = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;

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
    function request(targetUrl: string) {
      https
        .get(
          targetUrl,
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
              request(res.headers.location);
              return;
            }

            if (res.statusCode !== 200) {
              reject(new Error(`Download failed with status ${res.statusCode}`));
              return;
            }

            const totalBytes = parseInt(res.headers['content-length'] || '0', 10);
            let receivedBytes = 0;
            const fileStream = fs.createWriteStream(destPath);

            res.on('data', (chunk: Buffer) => {
              receivedBytes += chunk.length;
              fileStream.write(chunk);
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
              resolve();
            });

            fileStream.on('error', (err) => {
              fs.unlink(destPath, () => {});
              reject(err);
            });

            res.on('error', (err) => {
              fs.unlink(destPath, () => {});
              reject(err);
            });
          },
        )
        .on('error', (err) => {
          reject(err);
        });
    }

    request(url);
  });
}

export async function downloadAndInstallUpdate(
  downloadUrl: string,
  fileName: string,
  getMainWindow: () => BrowserWindow | null,
): Promise<{ success: boolean; message?: string }> {
  const tmpDir = os.tmpdir();
  const safeFileName = fileName && fileName.trim() ? fileName : `novatext-update-${Date.now()}`;
  const filePath = path.join(tmpDir, safeFileName);

  const emitProgress = (progress: UpdateProgressEvent) => {
    const win = getMainWindow();
    if (win && !win.isDestroyed()) {
      win.webContents.send('updater:progress', progress);
    }
  };

  try {
    await downloadFileWithProgress(downloadUrl, filePath, emitProgress);

    if (process.platform === 'win32') {
      // Windows: launch setup installer executable
      await shell.openPath(filePath);
      return { success: true, message: 'Installer launched. Please follow setup instructions.' };
    }

    // Linux: try pkexec apt install -y filePath
    return new Promise((resolve) => {
      execFile('pkexec', ['apt', 'install', '-y', filePath], (error) => {
        if (!error) {
          try {
            fs.unlinkSync(filePath);
          } catch {
            // Ignore cleanup error
          }
          resolve({ success: true, message: 'Updated successfully. Restart NovaText to apply.' });
        } else {
          // If pkexec failed or user canceled, open package with system handler
          void shell.openPath(filePath);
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
