import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Excalidraw, exportToBlob } from '@excalidraw/excalidraw';
import type { BinaryFiles, ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';
import {
  mergeElements,
  type BinaryFileRecord,
  type ClientWsMessage,
  type ServerWsMessage,
  type SessionInfo,
  type SyncElement,
} from '../shared/protocol';

function makeClientId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to encode PNG blob'));
      }
    };
    reader.onerror = () => reject(reader.error ?? new Error('FileReader error'));
    reader.readAsDataURL(blob);
  });
}

function createBlankNotePng(note: string): string {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 180;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#111827';
    ctx.font = '18px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(note.slice(0, 120) || 'Empty sketch', 24, 96);
  }
  return canvas.toDataURL('image/png');
}

function detectInitialEinkMode(): boolean {
  const params = new URLSearchParams(window.location.search);
  return window.location.pathname.startsWith('/eink') || params.get('eink') === '1';
}

export function App() {
  const clientIdRef = useRef<string>(makeClientId());
  const excalidrawRef = useRef<ExcalidrawImperativeAPI | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const syncedVersionsRef = useRef<Map<string, string>>(new Map());
  const syncedFileIdsRef = useRef<Set<string>>(new Set());
  const isApplyingRemoteRef = useRef(false);
  const pendingInitRef = useRef<{
    elements: SyncElement[];
    files: BinaryFileRecord;
  } | null>(null);

  const [info, setInfo] = useState<SessionInfo | null>(null);
  const [wsConnected, setWsConnected] = useState(false);
  const [clientCount, setClientCount] = useState(1);
  const [note, setNote] = useState('');
  const [einkMode, setEinkMode] = useState<boolean>(detectInitialEinkMode);
  const [showQr, setShowQr] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [doneStatus, setDoneStatus] = useState<'submitted' | 'cancelled' | 'closed' | null>(null);
  const isCoop = info?.mode === 'coop';

  useEffect(() => {
    fetch('/api/info')
      .then((r) => r.json() as Promise<SessionInfo>)
      .then((data) => {
        setInfo(data);
        setClientCount(Math.max(1, data.clientCount));
        if (data.title) {
          document.title = `Sketch — ${data.title}`;
        }
      })
      .catch(() => {
        // Non-fatal if info fetch fails
      });
  }, []);

  const applyRemoteScene = useCallback(
    (incomingElements: SyncElement[], incomingFiles?: BinaryFileRecord) => {
      const api = excalidrawRef.current;
      if (!api) {
        pendingInitRef.current = {
          elements: incomingElements,
          files: incomingFiles ?? {},
        };
        return;
      }

      isApplyingRemoteRef.current = true;
      try {
        if (incomingFiles && Object.keys(incomingFiles).length > 0) {
          const newFiles = Object.values(incomingFiles).filter((f) => {
            const id = typeof f.id === 'string' ? f.id : '';
            if (!id || syncedFileIdsRef.current.has(id)) return false;
            syncedFileIdsRef.current.add(id);
            return true;
          });
          if (newFiles.length > 0) {
            api.addFiles(newFiles as unknown as Parameters<ExcalidrawImperativeAPI['addFiles']>[0]);
          }
        }

        const current = api.getSceneElementsIncludingDeleted() as unknown as SyncElement[];
        const merged = mergeElements(current, incomingElements);
        if (merged.changed) {
          for (const el of merged.elements) {
            syncedVersionsRef.current.set(el.id, `${el.version}:${el.versionNonce}`);
          }
          api.updateScene({
            elements: merged.elements as unknown as Parameters<
              ExcalidrawImperativeAPI['updateScene']
            >[0]['elements'],
          });
        }
      } finally {
        queueMicrotask(() => {
          isApplyingRemoteRef.current = false;
        });
      }
    },
    [],
  );

  const exportCurrentPng = useCallback(async (): Promise<string | null> => {
    const api = excalidrawRef.current;
    if (!api) return null;

    const allElements = api.getSceneElements() as unknown as SyncElement[];
    const visibleElements = allElements.filter((el) => !el.isDeleted);

    if (visibleElements.length === 0) {
      return createBlankNotePng(note.trim() || 'Empty canvas');
    }

    const blob = await exportToBlob({
      elements: visibleElements as unknown as Parameters<typeof exportToBlob>[0]['elements'],
      appState: {
        exportWithDarkMode: false,
        exportBackground: true,
        viewBackgroundColor: '#ffffff',
      },
      files: api.getFiles(),
      mimeType: 'image/png',
      exportPadding: 24,
    });
    return blobToDataUrl(blob);
  }, [note]);

  const exportCurrentPngRef = useRef(exportCurrentPng);
  exportCurrentPngRef.current = exportCurrentPng;
  // Connect WebSocket with automatic reconnect (for tablet sleep/wake)
  useEffect(() => {
    let closedByUnmount = false;
    let reconnectTimer: number | undefined;

    const connect = () => {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        setWsConnected(true);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as ServerWsMessage;
          if (msg.type === 'scene:init') {
            setClientCount(msg.clientCount);
            if (msg.note) setNote(msg.note);
            if (msg.elements.length > 0 || Object.keys(msg.files).length > 0) {
              applyRemoteScene(msg.elements, msg.files);
            }
          } else if (msg.type === 'scene:update') {
            if (msg.senderId === clientIdRef.current) return;
            applyRemoteScene(msg.elements, msg.files);
          } else if (msg.type === 'note:update') {
            if (msg.senderId === clientIdRef.current) return;
            setNote(msg.note);
          } else if (msg.type === 'peers:update') {
            setClientCount(msg.clientCount);
          } else if (msg.type === 'export:request') {
            void exportCurrentPngRef
              .current()
              .then((pngDataUrl) => {
                if (ws.readyState === WebSocket.OPEN) {
                  const reply: ClientWsMessage = {
                    type: 'export:response',
                    requestId: msg.requestId,
                    pngDataUrl,
                  };
                  ws.send(JSON.stringify(reply));
                }
              })
              .catch((err) => {
                if (ws.readyState === WebSocket.OPEN) {
                  const reply: ClientWsMessage = {
                    type: 'export:response',
                    requestId: msg.requestId,
                    pngDataUrl: null,
                    error: err instanceof Error ? err.message : 'Export failed',
                  };
                  ws.send(JSON.stringify(reply));
                }
              });
          } else if (msg.type === 'session:done') {
            setDoneStatus(msg.status);
          }
        } catch {
          // Ignore malformed server message
        }
      };

      ws.onclose = () => {
        setWsConnected(false);
        if (!closedByUnmount && !doneStatus) {
          reconnectTimer = window.setTimeout(connect, 1200);
        }
      };
    };

    connect();

    return () => {
      closedByUnmount = true;
      if (reconnectTimer !== undefined) window.clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [applyRemoteScene, doneStatus]);

  const handleExcalidrawApi = useCallback(
    (api: ExcalidrawImperativeAPI) => {
      excalidrawRef.current = api;
      if (pendingInitRef.current) {
        const { elements, files } = pendingInitRef.current;
        pendingInitRef.current = null;
        applyRemoteScene(elements, files);
      }
    },
    [applyRemoteScene],
  );

  const handleSceneChange = useCallback(
    (elements: readonly unknown[], _appState: unknown, files: BinaryFiles) => {
      if (isApplyingRemoteRef.current) return;
      const ws = wsRef.current;
      if (!ws || ws.readyState !== WebSocket.OPEN) return;

      const typedElements = elements as readonly SyncElement[];
      const changedElements: SyncElement[] = [];

      for (const el of typedElements) {
        const key = `${el.version}:${el.versionNonce}`;
        if (syncedVersionsRef.current.get(el.id) !== key) {
          syncedVersionsRef.current.set(el.id, key);
          changedElements.push(el);
        }
      }

      let newFiles: BinaryFileRecord | undefined;
      for (const [id, fileObj] of Object.entries(files)) {
        if (!syncedFileIdsRef.current.has(id)) {
          syncedFileIdsRef.current.add(id);
          if (!newFiles) newFiles = {};
          newFiles[id] = fileObj as unknown as Record<string, unknown>;
        }
      }

      if (changedElements.length === 0 && !newFiles) return;

      const msg: ClientWsMessage = {
        type: 'scene:update',
        clientId: clientIdRef.current,
        elements: changedElements,
        files: newFiles,
      };
      ws.send(JSON.stringify(msg));
    },
    [],
  );

  const handleNoteChange = (nextNote: string) => {
    setNote(nextNote);
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
      const msg: ClientWsMessage = {
        type: 'note:update',
        clientId: clientIdRef.current,
        note: nextNote,
      };
      ws.send(JSON.stringify(msg));
    }
  };

  const handleSubmit = useCallback(async () => {
    if (submitting || doneStatus) return;
    const api = excalidrawRef.current;
    if (!api) return;

    const allElements = api.getSceneElements() as unknown as SyncElement[];
    const visibleElements = allElements.filter((el) => !el.isDeleted);
    const trimmedNote = note.trim();

    if (visibleElements.length === 0 && !trimmedNote) {
      setError('Draw something or add a note before sending.');
      return;
    }

    setError(null);
    setSubmitting(true);

    try {
      const files = api.getFiles();
      let pngDataUrl: string;

      if (visibleElements.length > 0) {
        const blob = await exportToBlob({
          elements: visibleElements as unknown as Parameters<typeof exportToBlob>[0]['elements'],
          appState: {
            exportWithDarkMode: false,
            exportBackground: true,
            viewBackgroundColor: '#ffffff',
          },
          files,
          mimeType: 'image/png',
          exportPadding: 24,
        });
        pngDataUrl = await blobToDataUrl(blob);
      } else {
        pngDataUrl = createBlankNotePng(trimmedNote);
      }

      const res = await fetch('/api/submit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pngDataUrl,
          elements: visibleElements,
          files,
          note: trimmedNote,
        }),
      });

      if (!res.ok) {
        const errBody = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(errBody.error ?? `HTTP ${res.status}`);
      }

      setDoneStatus('submitted');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send sketch');
      setSubmitting(false);
    }
  }, [doneStatus, note, submitting]);

  const handleCancel = useCallback(async () => {
    if (submitting || doneStatus) return;
    setSubmitting(true);
    try {
      await fetch('/api/cancel', { method: 'POST' });
    } finally {
      setDoneStatus('cancelled');
    }
  }, [doneStatus, submitting]);

  const handleCloseCoop = useCallback(async () => {
    if (submitting || doneStatus) return;
    setSubmitting(true);
    try {
      await fetch('/api/close', { method: 'POST' });
    } finally {
      setDoneStatus('closed');
    }
  }, [doneStatus, submitting]);

  // Global Cmd/Ctrl+Enter shortcut to submit (oneshot mode only)
  useEffect(() => {
    if (isCoop) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        void handleSubmit();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleSubmit, isCoop]);

  const setTool = (tool: 'text' | 'freedraw') => {
    excalidrawRef.current?.setActiveTool({ type: tool });
  };

  const copyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      window.setTimeout(() => setCopiedUrl(null), 1500);
    } catch {
      // Clipboard may be unavailable on non-HTTPS LAN origins
    }
  };

  return (
    <div className={`app-shell${einkMode ? ' eink' : ''}`}>
      <header className="top-bar">
        <div className="top-left">
          <span className="brand">harness-input</span>
          {info?.title && <span className="session-title">— {info.title}</span>}
          <button
            type="button"
            className="btn"
            onClick={() => setTool('text')}
            title="Click anywhere on canvas to write (shortcut: T)"
          >
            Write (T)
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => setTool('freedraw')}
            title="Draw with mouse, Apple Pencil, or stylus (shortcut: P)"
          >
            Draw (P)
          </button>
        </div>

        <div className="top-right">
          <span className={`pill${wsConnected ? '' : ' offline'}`}>
            {wsConnected
              ? clientCount > 1
                ? `${clientCount} devices live`
                : 'Live sync ready'
              : 'Reconnecting...'}
          </span>

          <button
            type="button"
            className={`btn${showQr ? ' btn-active' : ''}`}
            onClick={() => setShowQr((v) => !v)}
          >
            iPad / Tablet QR
          </button>

          <button
            type="button"
            className={`btn${einkMode ? ' btn-active' : ''}`}
            onClick={() => setEinkMode((v) => !v)}
            title="Toggle monochrome high-contrast mode for E-Ink tablets"
          >
            E-Ink
          </button>

          {isCoop ? (
            <button
              type="button"
              className="btn"
              onClick={() => void handleCloseCoop()}
              disabled={submitting}
            >
              Close Session
            </button>
          ) : (
            <>
              <button
                type="button"
                className="btn"
                onClick={() => void handleCancel()}
                disabled={submitting}
              >
                Cancel
              </button>

              <button
                type="button"
                className="btn btn-primary"
                onClick={() => void handleSubmit()}
                disabled={submitting}
              >
                {submitting ? 'Sending...' : 'Send to Agent (⌘↵)'}
              </button>
            </>
          )}
        </div>
      </header>

      {error && <div className="error-banner">{error}</div>}

      {showQr && (
        <div className="qr-popover">
          <h3>Draw from iPad or Boox</h3>
          <p>
            Open this URL in Safari (iPad) or Chrome/EinkBro (Boox). Strokes sync live to this
            canvas.
          </p>
          {info?.networkUrls && info.networkUrls.length > 0 ? (
            info.networkUrls.map((item) => (
              <div className="qr-item" key={item.url}>
                <span className="qr-label">{item.label}</span>
                <div
                  className="qr-svg"
                  dangerouslySetInnerHTML={{ __html: item.qrSvg }}
                />
                <span className="qr-url">{item.url}</span>
                <div className="qr-actions">
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void copyUrl(item.url)}
                  >
                    {copiedUrl === item.url ? 'Copied!' : 'Copy URL'}
                  </button>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void copyUrl(`${item.url}/eink`)}
                  >
                    {copiedUrl === `${item.url}/eink` ? 'Copied!' : 'Copy /eink URL'}
                  </button>
                </div>
              </div>
            ))
          ) : (
            <p>No LAN or Tailscale IPv4 address detected on this machine.</p>
          )}
        </div>
      )}

      <main className="canvas-wrap">
        <Excalidraw
          excalidrawAPI={handleExcalidrawApi}
          onChange={handleSceneChange}
          theme="light"
          UIOptions={{
            canvasActions: {
              loadScene: true,
              saveToActiveFile: false,
              export: false,
              toggleTheme: false,
            },
          }}
        />
      </main>

      <footer className="bottom-bar">
        <input
          type="text"
          className="note-input"
          value={note}
          onChange={(e) => handleNoteChange(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
              e.preventDefault();
              void handleSubmit();
            }
          }}
          placeholder="Optional note for the agent (synced across devices)..."
        />
        <span className="hint">Double-click anywhere to type · Paste images with ⌘V</span>
      </footer>

      {doneStatus && (
        <div className="done-overlay">
          <h2>
            {doneStatus === 'submitted'
              ? 'Sketch sent to agent'
              : doneStatus === 'closed'
                ? 'Co-op session closed'
                : 'Sketch cancelled'}
          </h2>
          <p>You can close this window and return to your terminal.</p>
        </div>
      )}
    </div>
  );
}
