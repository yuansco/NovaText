import { describe, expect, it } from 'vitest';
import {
  hydrateGithubAlertIcons,
  parseMarkdownRaw,
  resolveRelativeImagePaths,
} from '../src/markdown/markdownRenderer';

describe('markdownRenderer', () => {
  it('renders GitHub-style alerts for all 5 types', () => {
    const types = [
      ['NOTE', 'note', 'Note'],
      ['TIP', 'tip', 'Tip'],
      ['IMPORTANT', 'important', 'Important'],
      ['WARNING', 'warning', 'Warning'],
      ['CAUTION', 'caution', 'Caution'],
    ] as const;

    for (const [tag, cls, label] of types) {
      const md = `> [!${tag}]\n> Body for ${label}`;
      const raw = parseMarkdownRaw(md);
      expect(raw).toContain(`class="markdown-alert markdown-alert-${cls}"`);
      expect(raw).toContain(`data-alert="${cls}">${label}</p>`);
      expect(raw).not.toContain(`[!${tag}]`);
      expect(raw).toContain(`<p>Body for ${label}</p>`);

      const hydrated = hydrateGithubAlertIcons(raw);
      expect(hydrated).toContain('<svg class="markdown-alert-icon"');
      expect(hydrated).toContain(`<span>${label}</span>`);
    }
  });

  it('handles inline code and multi-paragraph content inside alerts', () => {
    const md =
      '> [!IMPORTANT]\n> 確認終端機輸出 `WRITE_AND_VERIFY_OK` 後再執行重開機。\n>\n> 第二段說明。';
    const raw = parseMarkdownRaw(md);
    expect(raw).toContain('class="markdown-alert markdown-alert-important"');
    expect(raw).toContain('<code>WRITE_AND_VERIFY_OK</code>');
    expect(raw).toContain('<p>第二段說明。</p>');
    expect(raw).not.toContain('[!IMPORTANT]');
  });

  it('handles blank line or list directly after alert marker', () => {
    const md = '> [!NOTE]\n>\n> - Item 1\n> - Item 2';
    const raw = parseMarkdownRaw(md);
    expect(raw).toContain('class="markdown-alert markdown-alert-note"');
    expect(raw).toContain('<li>Item 1</li>');
    expect(raw).not.toContain('[!NOTE]');
  });

  it('keeps normal blockquotes intact', () => {
    const md = '> Just a regular blockquote.';
    const raw = parseMarkdownRaw(md);
    expect(raw).toContain('<blockquote>');
    expect(raw).not.toContain('markdown-alert');
  });

  it('hydrates alert icons regardless of attribute order', () => {
    const reordered =
      '<div class="markdown-alert markdown-alert-tip"><p data-alert="tip" class="markdown-alert-title">Tip</p><p>Hi</p></div>';
    const hydrated = hydrateGithubAlertIcons(reordered);
    expect(hydrated).toContain('<svg class="markdown-alert-icon"');
    expect(hydrated).toContain('<span>Tip</span>');
  });

  it('resolves local relative image paths while preserving remote and data URLs', () => {
    const html =
      '<img src="./img/a.png" alt="a"><img src="https://example.com/b.png" alt="b"><img src="data:image/png;base64,abc">';
    const resolved = resolveRelativeImagePaths(html, '/home/user/docs/readme.md');
    expect(resolved).toContain('src="file:///home/user/docs/img/a.png"');
    expect(resolved).toContain('src="https://example.com/b.png"');
    expect(resolved).toContain('src="data:image/png;base64,abc"');
  });

  it('blocks unsafe schemes and escapes special characters in image paths', () => {
    const html =
      '<img src="javascript:alert(1)"><img src="//evil.com/x.png"><img src="a&b.png">';
    const resolved = resolveRelativeImagePaths(html, '/home/user/docs/readme.md');
    expect(resolved).not.toContain('javascript:');
    expect(resolved).not.toContain('//evil.com');
    expect(resolved).toContain('src="file:///home/user/docs/a&amp;b.png"');
  });
});
