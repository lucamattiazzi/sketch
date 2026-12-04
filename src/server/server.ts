import fs from 'node:fs/promises';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import {
  applyCoopOps,
  summarizeScene,
  type CoopOp,
} from '../shared/dsl.js';
import {
  extractTextSummary,
  mergeElements,
  type BinaryFileRecord,
  type ClientWsMessage,
  type NetworkUrl,
  type ServerWsMessage,
  type SessionInfo,
  type SessionMode,
  type SubmitPayload,
  type SyncElement,
} from '../shared/protocol.js';
import { getShareableNetworkUrls } from './network.js';
import { DEFAULT_OUTPUT_DIR, saveSketchResult, type SavedSketchResult } from './storage.js';

export type SketchSessionOutcome =
  | { status: 'submitted'; result: SavedSketchResult }
  | { status: 'cancelled' }
  | { status: 'closed' };

export interface SketchServerOptions {
  mode?: SessionMode;
  port?: number;
  host?: string;
  title?: string;
  outputDir?: string;
  webDistDir?: string;
  initialElements?: SyncElement[];
  initialFiles?: BinaryFileRecord;
}

export interface RunningSketchServer {
  port: number;
  localUrl: string;
  networkUrls: NetworkUrl[];
  waitForOutcome: () => Promise<SketchSessionOutcome>;
  close: () => Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  '.wasm': 'application/wasm',
};

const MAX_BODY_BYTES = 25 * 1024 * 1024; // 25MB (allows pasted screenshots)

function defaultWebDistDir(): string {
  const here = path.dirname(fileURLToPath(import.meta.url));
  return path.resolve(here, '..', 'web');
}

async function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];
  let total = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_BODY_BYTES) {
      throw new Error('Request body too large');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8');
  return JSON.parse(raw) as T;
}

function sendJson(res: http.ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function listenWithFallback(
  server: http.Server,
  preferredPort: number,
  host: string,
): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE' && preferredPort !== 0) {
        server.off('error', onError);
        server.listen(0, host, () => {
          const addr = server.address();
          if (addr && typeof addr === 'object') {
            resolve(addr.port);
          } else {
            reject(new Error('Failed to bind fallback port'));
          }
        });
        return;
      }
      reject(err);
    };

    server.once('error', onError);
    server.listen(preferredPort, host, () => {
      server.off('error', onError);
      const addr = server.address();
      if (addr && typeof addr === 'object') {
        resolve(addr.port);
      } else {
        reject(new Error('Failed to bind server port'));
      }
    });
  });
}

export async function startSketchServer(
  options: SketchServerOptions = {},
): Promise<RunningSketchServer> {
  const mode: SessionMode = options.mode ?? 'oneshot';
  const host = options.host ?? '0.0.0.0';
  const preferredPort = options.port ?? 4343;
  const webDistDir = options.webDistDir ?? defaultWebDistDir();
  const outputDir = options.outputDir ?? DEFAULT_OUTPUT_DIR;

  let elements: SyncElement[] = [...(options.initialElements ?? [])];
  const files: BinaryFileRecord = { ...(options.initialFiles ?? {}) };
  let note = '';
  let settled = false;

  const pendingExports = new Map<
    string,
    { resolve: (pngDataUrl: string | null) => void; timer: NodeJS.Timeout }
  >();

  let resolveOutcome!: (outcome: SketchSessionOutcome) => void;
  const outcomePromise = new Promise<SketchSessionOutcome>((resolve) => {
    resolveOutcome = resolve;
  });

  const settle = (outcome: SketchSessionOutcome) => {
    if (settled) return;
    settled = true;
    resolveOutcome(outcome);
  };

  let port = preferredPort;
  let localUrl = `http://127.0.0.1:${port}`;
  let networkUrls: NetworkUrl[] = [];

  const clients = new Set<WebSocket>();

  const broadcast = (msg: ServerWsMessage, exclude?: WebSocket) => {
    const serialized = JSON.stringify(msg);
    for (const ws of clients) {
      if (ws !== exclude && ws.readyState === WebSocket.OPEN) {
        ws.send(serialized);
      }
    }
  };

  const requestPngFromBrowser = (): Promise<string | null> => {
    const openClients = Array.from(clients).filter((ws) => ws.readyState === WebSocket.OPEN);
    if (openClients.length === 0) return Promise.resolve(null);

    const requestId = `exp-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pendingExports.delete(requestId);
        resolve(null);
      }, 5000);

      pendingExports.set(requestId, { resolve, timer });
      const msg: ServerWsMessage = { type: 'export:request', requestId };
      openClients[0]!.send(JSON.stringify(msg));
    });
  };

  const server = http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url ?? '/', `http://${req.headers.host ?? '127.0.0.1'}`);
      const pathname = reqUrl.pathname;

      if (req.method === 'GET' && pathname === '/api/info') {
        const info: SessionInfo = {
          mode,
          title: options.title,
          localUrl,
          networkUrls,
          clientCount: clients.size,
        };
        sendJson(res, 200, info);
        return;
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        sendJson(res, 200, {
          mode,
          title: options.title,
          note,
          clientCount: clients.size,
          textLabels: extractTextSummary(elements),
          summary: summarizeScene(elements),
          localUrl,
          networkUrls: networkUrls.map(({ label, url }) => ({ label, url })),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/snapshot') {
        const pngDataUrl = await requestPngFromBrowser();
        if (pngDataUrl) {
          const saved = await saveSketchResult({
            pngDataUrl,
            elements,
            files,
            note,
            outputDir,
          });
          sendJson(res, 200, {
            ...saved,
            summary: summarizeScene(elements),
            clientCount: clients.size,
          });
          return;
        }

        // Fallback when no browser client is connected: still save .excalidraw + summary
        await fs.mkdir(outputDir, { recursive: true });
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        const excalidrawPath = path.join(outputDir, `sketch-${stamp}.excalidraw`);
        await fs.writeFile(
          excalidrawPath,
          JSON.stringify(
            {
              type: 'excalidraw',
              version: 2,
              source: 'harness-input',
              elements,
              appState: { viewBackgroundColor: '#ffffff' },
              files,
            },
            null,
            2,
          ),
          'utf8',
        );
        sendJson(res, 200, {
          pngPath: null,
          excalidrawPath,
          note,
          textLabels: extractTextSummary(elements),
          summary: summarizeScene(elements),
          clientCount: clients.size,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/mutate') {
        const body = await readJsonBody<{ ops?: CoopOp[]; note?: string }>(req);
        const ops = Array.isArray(body.ops) ? body.ops : [];
        const applied = applyCoopOps(elements, ops);
        elements = applied.elements;

        if (applied.changedElements.length > 0) {
          broadcast({
            type: 'scene:update',
            senderId: 'agent',
            elements: applied.changedElements,
          });
        }

        if (typeof body.note === 'string' && body.note !== note) {
          note = body.note;
          broadcast({ type: 'note:update', senderId: 'agent', note });
        }

        sendJson(res, 200, {
          ok: true,
          appliedCount: ops.length,
          createdIds: applied.createdIds,
          summary: summarizeScene(elements),
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/close') {
        broadcast({ type: 'session:done', status: 'closed' });
        sendJson(res, 200, { ok: true });
        settle({ status: 'closed' });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/submit') {
        if (settled) {
          sendJson(res, 409, { error: 'Session already completed' });
          return;
        }
        const body = await readJsonBody<SubmitPayload>(req);
        const merged = mergeElements(elements, body.elements ?? []);
        elements = merged.elements;
        if (body.files) {
          Object.assign(files, body.files);
        }
        const finalNote = typeof body.note === 'string' ? body.note : note;

        const saved = await saveSketchResult({
          pngDataUrl: body.pngDataUrl,
          elements,
          files,
          note: finalNote,
          outputDir: options.outputDir,
        });

        broadcast({ type: 'session:done', status: 'submitted' });
        sendJson(res, 200, { ok: true, ...saved });
        settle({ status: 'submitted', result: saved });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/cancel') {
        broadcast({ type: 'session:done', status: 'cancelled' });
        sendJson(res, 200, { ok: true });
        settle({ status: 'cancelled' });
        return;
      }

      if (req.method !== 'GET' && req.method !== 'HEAD') {
        sendJson(res, 405, { error: 'Method not allowed' });
        return;
      }

      // Serve built web assets
      const requested = pathname === '/' ? '/index.html' : pathname;
      const safeRel = path.normalize(requested).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(webDistDir, safeRel);

      try {
        const stat = await fs.stat(filePath);
        if (stat.isDirectory()) {
          filePath = path.join(filePath, 'index.html');
        }
      } catch {
        // SPA fallback to index.html for routes like /eink
        filePath = path.join(webDistDir, 'index.html');
      }

      try {
        const data = await fs.readFile(filePath);
        const ext = path.extname(filePath).toLowerCase();
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] ?? 'application/octet-stream',
          'Cache-Control': ext === '.html' ? 'no-store' : 'public, max-age=3600',
        });
        res.end(req.method === 'HEAD' ? undefined : data);
      } catch {
        sendJson(res, 404, {
          error: 'Web UI not built yet. Run "pnpm build" first.',
        });
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Internal server error';
      sendJson(res, 500, { error: message });
    }
  });

  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws) => {
    clients.add(ws);

    const initMsg: ServerWsMessage = {
      type: 'scene:init',
      elements,
      files,
      note,
      clientCount: clients.size,
    };
    ws.send(JSON.stringify(initMsg));
    broadcast({ type: 'peers:update', clientCount: clients.size }, ws);

    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(raw.toString('utf8')) as ClientWsMessage;
        if (msg.type === 'scene:update' && Array.isArray(msg.elements)) {
          const merged = mergeElements(elements, msg.elements);
          let filesChanged = false;
          if (msg.files) {
            for (const [id, fileObj] of Object.entries(msg.files)) {
              if (!files[id]) {
                files[id] = fileObj;
                filesChanged = true;
              }
            }
          }
          if (merged.changed || filesChanged) {
            elements = merged.elements;
            broadcast(
              {
                type: 'scene:update',
                senderId: msg.clientId,
                elements: msg.elements,
                files: filesChanged ? msg.files : undefined,
              },
              ws,
            );
          }
        } else if (msg.type === 'note:update' && typeof msg.note === 'string') {
          if (msg.note !== note) {
            note = msg.note;
            broadcast({ type: 'note:update', senderId: msg.clientId, note }, ws);
          }
        } else if (msg.type === 'export:response' && typeof msg.requestId === 'string') {
          const pending = pendingExports.get(msg.requestId);
          if (pending) {
            clearTimeout(pending.timer);
            pendingExports.delete(msg.requestId);
            pending.resolve(msg.pngDataUrl);
          }
        }
      } catch {
        // Ignore malformed messages from peers
      }
    });

    ws.on('close', () => {
      clients.delete(ws);
      broadcast({ type: 'peers:update', clientCount: clients.size });
    });
  });

  port = await listenWithFallback(server, preferredPort, host);
  localUrl = `http://127.0.0.1:${port}`;
  networkUrls = await getShareableNetworkUrls(port);

  const close = async () => {
    for (const pending of pendingExports.values()) {
      clearTimeout(pending.timer);
      pending.resolve(null);
    }
    pendingExports.clear();
    for (const ws of clients) {
      ws.close();
    }
    clients.clear();
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return {
    port,
    localUrl,
    networkUrls,
    waitForOutcome: () => outcomePromise,
    close,
  };
}
