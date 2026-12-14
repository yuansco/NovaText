import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

let tempUserData = '';

vi.mock('electron', () => ({
  app: {
    getPath: () => tempUserData,
  },
}));

import { loadPersistedState, savePersistedState } from '../electron/main/persistence/stateStore';

describe('stateStore', () => {
  afterEach(async () => {
    if (tempUserData) {
      await fs.rm(tempUserData, { recursive: true, force: true });
      tempUserData = '';
    }
  });

  it('serializes concurrent savePersistedState calls without losing updates', async () => {
    tempUserData = await fs.mkdtemp(path.join(os.tmpdir(), 'novatext-statestore-'));

    const pinned = [{ id: '1', filePath: '/a.ts', fileName: 'a.ts', order: 0, exists: true }];
    const recent = [{ filePath: '/b.ts', fileName: 'b.ts', lastOpenedAt: 1000 }];

    await Promise.all([
      savePersistedState({ pinnedFiles: pinned }),
      savePersistedState({ recentFiles: recent }),
      savePersistedState({ activeFilePath: '/a.ts' }),
    ]);

    const loaded = await loadPersistedState();
    expect(loaded.pinnedFiles).toEqual(pinned);
    expect(loaded.recentFiles).toEqual(recent);
    expect(loaded.activeFilePath).toBe('/a.ts');
  });
});
