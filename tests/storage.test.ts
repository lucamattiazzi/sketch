import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadInitialExcalidraw, saveSketchResult } from '../src/server/storage.js';

const ONE_BY_ONE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=';

describe('storage', () => {
  let tempDir: string | undefined;

  afterEach(async () => {
    if (tempDir) {
      await fs.rm(tempDir, { recursive: true, force: true });
      tempDir = undefined;
    }
  });

  it('saves valid PNG and reloadable .excalidraw file', async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'harness-input-test-'));

    const saved = await saveSketchResult({
      pngDataUrl: ONE_BY_ONE_PNG,
      elements: [
        { id: 't1', version: 1, versionNonce: 1, type: 'text', text: 'API Gateway', x: 10, y: 10 },
      ],
      note: 'Check this flow',
      outputDir: tempDir,
    });

    expect(saved.note).toBe('Check this flow');
    expect(saved.textLabels).toEqual(['API Gateway']);

    const pngBuf = await fs.readFile(saved.pngPath);
    // PNG magic header
    expect(pngBuf.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const reloaded = await loadInitialExcalidraw(saved.excalidrawPath);
    expect(reloaded.elements).toHaveLength(1);
    expect(reloaded.elements[0]?.text).toBe('API Gateway');
  });

  it('rejects invalid PNG data URLs', async () => {
    await expect(
      saveSketchResult({
        pngDataUrl: 'not-a-png',
        elements: [],
      }),
    ).rejects.toThrow('Invalid PNG data URL');
  });
});
