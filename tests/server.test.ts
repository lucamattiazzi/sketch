import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { startSketchServer, type RunningSketchServer } from '../src/server/server.js';
import type { ServerWsMessage } from '../src/shared/protocol.js';

const ONE_BY_ONE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

function nextMessage(ws: WebSocket, predicate: (msg: ServerWsMessage) => boolean): Promise<ServerWsMessage> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Timed out waiting for WS message')), 3000);
    const onMsg = (raw: WebSocket.RawData) => {
      const msg = JSON.parse(raw.toString('utf8')) as ServerWsMessage;
      if (predicate(msg)) {
        clearTimeout(timer);
        ws.off('message', onMsg);
        resolve(msg);
      }
    };
    ws.on('message', onMsg);
  });
}

describe('sketch server live sync & submit', () => {
  let running: RunningSketchServer | undefined;
  let tempDir: string | undefined;

  afterEach(async () => {
    if (running) {
      await running.close();
      running = undefined;
    }
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('syncs strokes between two WebSocket clients (Mac + iPad) and resolves on submit', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-input-srv-'));
    running = await startSketchServer({
      port: 0,
      host: '127.0.0.1',
      title: 'Test session',
      outputDir: tempDir,
    });

    const wsUrl = `ws://127.0.0.1:${running.port}/ws`;
    const mac = new WebSocket(wsUrl);
    const ipad = new WebSocket(wsUrl);

    await Promise.all([
      nextMessage(mac, (m) => m.type === 'scene:init'),
      nextMessage(ipad, (m) => m.type === 'scene:init'),
    ]);

    const macReceivesStroke = nextMessage(mac, (m) => m.type === 'scene:update');

    // iPad draws a stroke
    ipad.send(
      JSON.stringify({
        type: 'scene:update',
        clientId: 'ipad-1',
        elements: [{ id: 'stroke-1', version: 1, versionNonce: 42, type: 'freedraw' }],
      }),
    );

    const update = await macReceivesStroke;
    expect(update.type).toBe('scene:update');
    if (update.type === 'scene:update') {
      expect(update.elements[0]?.id).toBe('stroke-1');
    }

    // Mac submits
    const res = await fetch(`${running.localUrl}/api/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        pngDataUrl: ONE_BY_ONE_PNG,
        elements: [{ id: 'stroke-1', version: 1, versionNonce: 42, type: 'freedraw' }],
        note: 'Drawn on iPad',
      }),
    });
    expect(res.status).toBe(200);

    const outcome = await running.waitForOutcome();
    expect(outcome.status).toBe('submitted');
    if (outcome.status === 'submitted') {
      expect(outcome.result.note).toBe('Drawn on iPad');
      const stat = await fs.stat(outcome.result.pngPath);
      expect(stat.size).toBeGreaterThan(0);
    }

    mac.close();
    ipad.close();
  });

  it('supports coop mode: agent mutates live to browser and requests PNG snapshot over WS', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-input-coop-'));
    running = await startSketchServer({
      mode: 'coop',
      port: 0,
      host: '127.0.0.1',
      title: 'Co-op test',
      outputDir: tempDir,
    });

    const browser = new WebSocket(`ws://127.0.0.1:${running.port}/ws`);
    await nextMessage(browser, (m) => m.type === 'scene:init');

    // Browser listens for agent mutations and export requests
    const receivedMutation = nextMessage(browser, (m) => m.type === 'scene:update');

    const mutateRes = await fetch(`${running.localUrl}/api/mutate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ops: [
          { op: 'addBox', id: 'svc', label: 'Auth Service', x: 100, y: 100 },
        ],
      }),
    });
    expect(mutateRes.status).toBe(200);
    const mutateJson = (await mutateRes.json()) as {
      ok: boolean;
      createdIds: string[];
      summary: { boxes: Array<{ id: string; label: string }> };
    };
    expect(mutateJson.ok).toBe(true);
    expect(mutateJson.createdIds).toEqual(['svc']);
    expect(mutateJson.summary.boxes[0]?.label).toBe('Auth Service');

    const wsUpdate = await receivedMutation;
    expect(wsUpdate.type).toBe('scene:update');

    // Handle export:request from server when /api/snapshot is called
    browser.on('message', (raw) => {
      const msg = JSON.parse(raw.toString('utf8')) as ServerWsMessage;
      if (msg.type === 'export:request') {
        browser.send(
          JSON.stringify({
            type: 'export:response',
            requestId: msg.requestId,
            pngDataUrl: ONE_BY_ONE_PNG,
          }),
        );
      }
    });

    const snapRes = await fetch(`${running.localUrl}/api/snapshot`, { method: 'POST' });
    expect(snapRes.status).toBe(200);
    const snapJson = (await snapRes.json()) as {
      pngPath: string;
      summary: { boxes: Array<{ id: string; label: string }> };
    };
    expect(snapJson.pngPath).toMatch(/\.png$/);
    expect(snapJson.summary.boxes[0]?.label).toBe('Auth Service');

    browser.close();
  });
});
