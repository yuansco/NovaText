import { describe, expect, it } from 'vitest';
import {
  compareVersions,
  sanitizeUpdateFileName,
  validateUpdateUrl,
} from '../electron/main/updater/updateService';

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

describe('updateService security helpers', () => {
  it('accepts trusted HTTPS GitHub URLs and rejects untrusted or HTTP URLs', () => {
    expect(validateUpdateUrl('https://github.com/yuansco/NovaText/releases/download/v1.0.1/app.deb')).toContain(
      'https://github.com/',
    );
    expect(validateUpdateUrl('https://objects.githubusercontent.com/some/asset')).toContain(
      'https://objects.githubusercontent.com/',
    );
    expect(() => validateUpdateUrl('http://github.com/foo')).toThrow();
    expect(() => validateUpdateUrl('https://evil.example.com/payload.deb')).toThrow();
    expect(() => validateUpdateUrl('not-a-url')).toThrow();
  });

  it('sanitizes update filenames against path traversal', () => {
    expect(sanitizeUpdateFileName('../../etc/passwd')).toBe('passwd');
    expect(sanitizeUpdateFileName('NovaText Setup 1.0.1.exe')).toBe('NovaText_Setup_1.0.1.exe');
    expect(sanitizeUpdateFileName('')).toMatch(/^novatext-update-\d+$/);
    expect(sanitizeUpdateFileName('..')).toMatch(/^novatext-update-\d+$/);
  });
});
