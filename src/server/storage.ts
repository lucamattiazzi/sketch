import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  extractTextSummary,
  type BinaryFileRecord,
  type SyncElement,
} from '../shared/protocol.js';

export interface SavedSketchResult {
  pngPath: string;
  excalidrawPath: string;
  note: string;
  textLabels: string[];
}

export interface InitialSceneData {
  elements: SyncElement[];
  files: BinaryFileRecord;
}

export const DEFAULT_OUTPUT_DIR = path.join(os.tmpdir(), 'harness-input');

export async function saveSketchResult(opts: {
  pngDataUrl: string;
  elements: SyncElement[];
  files?: BinaryFileRecord;
  note?: string;
  outputDir?: string;
}): Promise<SavedSketchResult> {
  const match = opts.pngDataUrl.match(/^data:image\/png;base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match || !match[1]) {
    throw new Error('Invalid PNG data URL');
  }

  const outputDir = opts.outputDir ?? DEFAULT_OUTPUT_DIR;
  await fs.mkdir(outputDir, { recursive: true });

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const baseName = `sketch-${stamp}`;
  const pngPath = path.join(outputDir, `${baseName}.png`);
  const excalidrawPath = path.join(outputDir, `${baseName}.excalidraw`);

  const pngBuffer = Buffer.from(match[1].replace(/\s+/g, ''), 'base64');
  await fs.writeFile(pngPath, pngBuffer);

  const excalidrawDoc = {
    type: 'excalidraw',
    version: 2,
    source: 'harness-input',
    elements: opts.elements,
    appState: {
      viewBackgroundColor: '#ffffff',
    },
    files: opts.files ?? {},
  };
  await fs.writeFile(excalidrawPath, JSON.stringify(excalidrawDoc, null, 2), 'utf8');

  return {
    pngPath,
    excalidrawPath,
    note: (opts.note ?? '').trim(),
    textLabels: extractTextSummary(opts.elements),
  };
}

export async function loadInitialExcalidraw(filePath: string): Promise<InitialSceneData> {
  const raw = await fs.readFile(filePath, 'utf8');
  const parsed = JSON.parse(raw) as {
    elements?: unknown;
    files?: unknown;
  };

  if (!Array.isArray(parsed.elements)) {
    throw new Error(`Invalid .excalidraw file: missing "elements" array in ${filePath}`);
  }

  return {
    elements: parsed.elements as SyncElement[],
    files:
      parsed.files && typeof parsed.files === 'object'
        ? (parsed.files as BinaryFileRecord)
        : {},
  };
}
