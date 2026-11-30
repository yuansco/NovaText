import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { getNovaAPI, hasNovaAPI } from '@/ipc/novaApi';
import { useT } from '@/i18n/translations';
import { useBottomPanelStore } from '@/stores/useBottomPanelStore';
import { useSettingsStore } from '@/stores/useSettingsStore';
import { resolveUITheme } from '@/themes/presets';

interface XTermViewProps {
  sessionId: string;
}

interface ContextMenuPosition {
  x: number;
  y: number;
  hasSelection: boolean;
}

export function XTermView({ sessionId }: XTermViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const fitAddonRef = useRef<FitAddon | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuPosition | null>(null);

  const t = useT();
  const settings = useSettingsStore((s) => s.settings);
  const uiTheme = resolveUITheme(settings.uiThemeId, settings.customUITheme);

  // Close context menu on outside click or escape
  useEffect(() => {
    if (!contextMenu) return;
    const handleDismiss = () => setContextMenu(null);
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setContextMenu(null);
    };

    window.addEventListener('click', handleDismiss);
    window.addEventListener('contextmenu', handleDismiss);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('click', handleDismiss);
      window.removeEventListener('contextmenu', handleDismiss);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [contextMenu]);

  useEffect(() => {
    if (!containerRef.current) return;

    const term = new Terminal({
      cursorBlink: true,
      fontSize: Math.max(11, settings.editor.fontSize - 1),
      fontFamily: settings.editor.fontFamily,
      theme: {
        background: uiTheme.colors.bgPrimary,
        foreground: uiTheme.colors.textPrimary,
        cursor: uiTheme.colors.accent,
        selectionBackground: 'rgba(79, 143, 247, 0.3)',
      },
    });

    const fitAddon = new FitAddon();
    term.loadAddon(fitAddon);
    term.open(containerRef.current);

    const syncFit = () => {
      try {
        fitAddon.fit();
        if (hasNovaAPI() && term.cols > 0 && term.rows > 0) {
          getNovaAPI().terminal.resize(sessionId, term.cols, term.rows);
        }
      } catch {
        // Ignore fit errors when hidden
      }
    };
    syncFit();

    terminalRef.current = term;
    fitAddonRef.current = fitAddon;

    const disposableInput = term.onData((data) => {
      if (hasNovaAPI()) {
        getNovaAPI().terminal.write(sessionId, data);
      }
    });

    let cleanupData: (() => void) | undefined;
    let cleanupExit: (() => void) | undefined;

    if (hasNovaAPI()) {
      const api = getNovaAPI();
      cleanupData = api.terminal.onData((ev) => {
        if (ev.sessionId === sessionId) {
          term.write(ev.data);
        }
      });
      cleanupExit = api.terminal.onExit((ev) => {
        if (ev.sessionId === sessionId) {
          term.writeln(`\r\n[Process exited with code ${ev.exitCode ?? 0}]`);
          useBottomPanelStore.getState().markTerminalExited(sessionId);
        }
      });
    }

    let rafId: number | null = null;
    const observer = new ResizeObserver(() => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncFit();
      });
    });
    observer.observe(containerRef.current);

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      observer.disconnect();
      disposableInput.dispose();
      cleanupData?.();
      cleanupExit?.();
      term.dispose();
      terminalRef.current = null;
      fitAddonRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  useEffect(() => {
    const term = terminalRef.current;
    if (!term) return;
    term.options.theme = {
      background: uiTheme.colors.bgPrimary,
      foreground: uiTheme.colors.textPrimary,
      cursor: uiTheme.colors.accent,
      selectionBackground: 'rgba(79, 143, 247, 0.3)',
    };
  }, [uiTheme]);

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const term = terminalRef.current;
    const hasSelection = Boolean(term && term.hasSelection());
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      hasSelection,
    });
  };

  const handleCopy = async () => {
    const term = terminalRef.current;
    if (!term) return;
    const selection = term.getSelection();
    if (selection) {
      await navigator.clipboard.writeText(selection);
    }
    setContextMenu(null);
    term.focus();
  };

  const handlePaste = async () => {
    const term = terminalRef.current;
    if (!term) return;
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        term.paste(text);
      }
    } catch {
      // Ignore clipboard read errors
    }
    setContextMenu(null);
    term.focus();
  };

  const handleSelectAll = () => {
    const term = terminalRef.current;
    if (!term) return;
    term.selectAll();
    setContextMenu(null);
    term.focus();
  };

  const handleClear = () => {
    const term = terminalRef.current;
    if (!term) return;
    term.clear();
    setContextMenu(null);
    term.focus();
  };

  const menuPosition = contextMenu
    ? {
        x: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 180)),
        y: Math.max(8, Math.min(contextMenu.y, window.innerHeight - 170)),
      }
    : null;

  return (
    <div
      className="relative h-full w-full overflow-hidden p-1.5"
      onContextMenu={handleContextMenu}
    >
      <div ref={containerRef} className="h-full w-full overflow-hidden" />

      {/* Terminal Context Menu */}
      {contextMenu && menuPosition && (
        <div
          ref={menuRef}
          className="fixed z-50 min-w-[150px] rounded border py-1 text-xs shadow-xl select-none"
          style={{
            top: menuPosition.y,
            left: menuPosition.x,
            backgroundColor: 'var(--bg-elevated)',
            borderColor: 'var(--border-color)',
            color: 'var(--text-primary)',
          }}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={!contextMenu.hasSelection}
            onClick={() => void handleCopy()}
            className={`flex w-full items-center justify-between px-3 py-1.5 text-left ${
              contextMenu.hasSelection
                ? 'hover:bg-[var(--bg-hover)]'
                : 'opacity-40 cursor-not-allowed'
            }`}
          >
            <span>{t.terminalCopy}</span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+Shift+C</span>
          </button>

          <button
            type="button"
            onClick={() => void handlePaste()}
            className="flex w-full items-center justify-between px-3 py-1.5 hover:bg-[var(--bg-hover)] text-left"
          >
            <span>{t.terminalPaste}</span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">Ctrl+Shift+V</span>
          </button>

          <div className="my-1 border-t" style={{ borderColor: 'var(--border-color)' }} />

          <button
            type="button"
            onClick={handleSelectAll}
            className="flex w-full items-center justify-between px-3 py-1.5 hover:bg-[var(--bg-hover)] text-left"
          >
            <span>{t.terminalSelectAll}</span>
          </button>

          <button
            type="button"
            onClick={handleClear}
            className="flex w-full items-center justify-between px-3 py-1.5 hover:bg-[var(--bg-hover)] text-left text-[var(--danger-color)]"
          >
            <span>{t.terminalClear}</span>
          </button>
        </div>
      )}
    </div>
  );
}
