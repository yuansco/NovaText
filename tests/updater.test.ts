import { describe, expect, it } from 'vitest';
import { compareVersions } from '../electron/main/updater/updateService';

describe('updateService compareVersions', () => {
  it('correctly compares version numbers with or without v prefix', () => {
    expect(compareVersions('v1.0.1', '1.0.0')).toBe(1);
    expect(compareVersions('1.1.0', '1.0.5')).toBe(1);
    expect(compareVersions('2.0.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('v1.0.0', '1.0.0')).toBe(0);
    expect(compareVersions('1.0.0', '1.0.1')).toBe(-1);
    expect(compareVersions('1.0.0', '1.1.0')).toBe(-1);
  });
});
