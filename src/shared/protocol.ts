export interface SyncElement {
  id: string;
  version: number;
  versionNonce: number;
  isDeleted?: boolean;
  type?: string;
  text?: string;
  x?: number;
  y?: number;
  [key: string]: unknown;
}

export type BinaryFileRecord = Record<string, Record<string, unknown>>;

export interface NetworkUrl {
  label: string;
  url: string;
  qrSvg: string;
}

export type SessionMode = 'oneshot' | 'coop';

export interface SessionInfo {
  mode: SessionMode;
  title?: string;
  localUrl: string;
  networkUrls: NetworkUrl[];
  clientCount: number;
}

export interface SubmitPayload {
  pngDataUrl: string;
  elements: SyncElement[];
  files?: BinaryFileRecord;
  note?: string;
}

export type ClientWsMessage =
  | {
      type: 'scene:update';
      clientId: string;
      elements: SyncElement[];
      files?: BinaryFileRecord;
    }
  | {
      type: 'note:update';
      clientId: string;
      note: string;
    }
  | {
      type: 'export:response';
      requestId: string;
      pngDataUrl: string | null;
      error?: string;
    };

export type ServerWsMessage =
  | {
      type: 'scene:init';
      elements: SyncElement[];
      files: BinaryFileRecord;
      note: string;
      clientCount: number;
    }
  | {
      type: 'scene:update';
      senderId: string;
      elements: SyncElement[];
      files?: BinaryFileRecord;
    }
  | {
      type: 'note:update';
      senderId: string;
      note: string;
    }
  | {
      type: 'peers:update';
      clientCount: number;
    }
  | {
      type: 'export:request';
      requestId: string;
    }
  | {
      type: 'session:done';
      status: 'submitted' | 'cancelled' | 'closed';
    };

/**
 * Standard Excalidraw LWW element merge:
 * Higher `version` wins; on tie, higher `versionNonce` wins.
 */
export function mergeElements(
  current: readonly SyncElement[],
  incoming: readonly SyncElement[],
): { elements: SyncElement[]; changed: boolean } {
  const byId = new Map<string, SyncElement>();
  const order: string[] = [];

  for (const el of current) {
    byId.set(el.id, el);
    order.push(el.id);
  }

  let changed = false;

  for (const el of incoming) {
    const existing = byId.get(el.id);
    if (!existing) {
      byId.set(el.id, el);
      order.push(el.id);
      changed = true;
      continue;
    }

    const isNewer =
      el.version > existing.version ||
      (el.version === existing.version && el.versionNonce > existing.versionNonce);

    if (isNewer) {
      byId.set(el.id, el);
      changed = true;
    }
  }

  if (!changed) {
    return { elements: current as SyncElement[], changed: false };
  }

  const merged: SyncElement[] = [];
  for (const id of order) {
    const el = byId.get(id);
    if (el) merged.push(el);
  }

  return { elements: merged, changed: true };
}

/**
 * Extracts non-deleted text labels ordered top-to-bottom, left-to-right.
 */
export function extractTextSummary(elements: readonly SyncElement[]): string[] {
  return elements
    .filter(
      (el) =>
        !el.isDeleted &&
        el.type === 'text' &&
        typeof el.text === 'string' &&
        el.text.trim().length > 0,
    )
    .sort((a, b) => {
      const dy = (a.y ?? 0) - (b.y ?? 0);
      if (Math.abs(dy) > 12) return dy;
      return (a.x ?? 0) - (b.x ?? 0);
    })
    .map((el) => (el.text as string).trim());
}
