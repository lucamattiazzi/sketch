import type { SyncElement } from './protocol.js';

export type CoopOp =
  | {
      op: 'addBox';
      id?: string;
      label?: string;
      x: number;
      y: number;
      width?: number;
      height?: number;
      shape?: 'rectangle' | 'ellipse' | 'diamond';
      strokeColor?: string;
      backgroundColor?: string;
    }
  | {
      op: 'addText';
      id?: string;
      text: string;
      x: number;
      y: number;
      fontSize?: number;
      strokeColor?: string;
    }
  | {
      op: 'addArrow';
      id?: string;
      fromId?: string;
      toId?: string;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      label?: string;
      strokeColor?: string;
    }
  | {
      op: 'update';
      id: string;
      label?: string;
      text?: string;
      x?: number;
      y?: number;
      strokeColor?: string;
      backgroundColor?: string;
    }
  | {
      op: 'remove';
      id: string;
    }
  | {
      op: 'clear';
    };

export interface SceneSummary {
  boxes: Array<{ id: string; type: string; label: string; x: number; y: number; width: number; height: number }>;
  texts: Array<{ id: string; text: string; x: number; y: number }>;
  arrows: Array<{ id: string; fromId?: string; toId?: string; label?: string }>;
  freedrawCount: number;
  totalElements: number;
}

function randomInt(): number {
  return Math.floor(Math.random() * 2_000_000_000) + 1;
}

function makeId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function baseElement(
  id: string,
  type: string,
  x: number,
  y: number,
  width: number,
  height: number,
  overrides: Record<string, unknown> = {},
): SyncElement {
  return {
    id,
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: '#1e1e1e',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 1,
    opacity: 100,
    groupIds: [],
    frameId: null,
    roundness: type === 'rectangle' || type === 'arrow' ? { type: 3 } : null,
    seed: randomInt(),
    version: 1,
    versionNonce: randomInt(),
    isDeleted: false,
    boundElements: [],
    updated: Date.now(),
    link: null,
    locked: false,
    ...overrides,
  };
}

function makeTextElement(opts: {
  id: string;
  text: string;
  x: number;
  y: number;
  width?: number;
  height?: number;
  fontSize?: number;
  strokeColor?: string;
  containerId?: string | null;
}): SyncElement {
  const fontSize = opts.fontSize ?? 18;
  const lines = opts.text.split('\n');
  const maxLen = Math.max(1, ...lines.map((l) => l.length));
  const width = opts.width ?? Math.max(40, Math.round(maxLen * fontSize * 0.6));
  const height = opts.height ?? Math.round(lines.length * fontSize * 1.3);

  return baseElement(opts.id, 'text', opts.x, opts.y, width, height, {
    text: opts.text,
    originalText: opts.text,
    fontSize,
    fontFamily: 1,
    textAlign: opts.containerId ? 'center' : 'left',
    verticalAlign: opts.containerId ? 'middle' : 'top',
    containerId: opts.containerId ?? null,
    lineHeight: 1.25,
    autoResize: true,
    strokeColor: opts.strokeColor ?? '#1e1e1e',
    roundness: null,
  });
}

function bumpVersion(el: SyncElement, patch: Record<string, unknown>): SyncElement {
  return {
    ...el,
    ...patch,
    version: el.version + 1,
    versionNonce: randomInt(),
    updated: Date.now(),
  };
}

function getBounds(el: SyncElement): { x: number; y: number; w: number; h: number } {
  return {
    x: typeof el.x === 'number' ? el.x : 0,
    y: typeof el.y === 'number' ? el.y : 0,
    w: typeof el.width === 'number' ? el.width : 160,
    h: typeof el.height === 'number' ? el.height : 70,
  };
}

function computeEdgePoints(
  from: SyncElement,
  to: SyncElement,
): { x1: number; y1: number; x2: number; y2: number } {
  const a = getBounds(from);
  const b = getBounds(to);
  const acx = a.x + a.w / 2;
  const acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2;
  const bcy = b.y + b.h / 2;
  const dx = bcx - acx;
  const dy = bcy - acy;

  if (Math.abs(dx) >= Math.abs(dy)) {
    const x1 = dx >= 0 ? a.x + a.w : a.x;
    const x2 = dx >= 0 ? b.x : b.x + b.w;
    return { x1, y1: acy, x2, y2: bcy };
  }
  const y1 = dy >= 0 ? a.y + a.h : a.y;
  const y2 = dy >= 0 ? b.y : b.y + b.h;
  return { x1: acx, y1, x2: bcx, y2 };
}

export function applyCoopOps(
  current: readonly SyncElement[],
  ops: readonly CoopOp[],
): { elements: SyncElement[]; changedElements: SyncElement[]; createdIds: string[] } {
  const byId = new Map<string, SyncElement>();
  const order: string[] = [];

  for (const el of current) {
    byId.set(el.id, el);
    order.push(el.id);
  }

  const changedIds = new Set<string>();
  const createdIds: string[] = [];

  const put = (el: SyncElement, isNew = false) => {
    if (!byId.has(el.id)) {
      order.push(el.id);
    }
    byId.set(el.id, el);
    changedIds.add(el.id);
    if (isNew) createdIds.push(el.id);
  };

  for (const op of ops) {
    if (op.op === 'clear') {
      for (const [id, el] of byId.entries()) {
        if (!el.isDeleted) {
          put(bumpVersion(el, { isDeleted: true }));
        }
      }
      continue;
    }

    if (op.op === 'addBox') {
      const id = op.id ?? makeId('box');
      const width = op.width ?? 180;
      const height = op.height ?? 72;
      const shape = op.shape ?? 'rectangle';
      const boundElements: Array<{ id: string; type: string }> = [];

      let textEl: SyncElement | undefined;
      if (op.label && op.label.trim().length > 0) {
        const textId = `${id}-text`;
        boundElements.push({ id: textId, type: 'text' });
        textEl = makeTextElement({
          id: textId,
          text: op.label,
          x: op.x + 12,
          y: op.y + Math.max(8, Math.round((height - 24) / 2)),
          width: Math.max(40, width - 24),
          height: 24,
          strokeColor: op.strokeColor ?? '#1e1e1e',
          containerId: id,
        });
      }

      const boxEl = baseElement(id, shape, op.x, op.y, width, height, {
        strokeColor: op.strokeColor ?? '#1e1e1e',
        backgroundColor: op.backgroundColor ?? '#f8f9fa',
        boundElements,
      });

      put(boxEl, true);
      if (textEl) put(textEl);
      continue;
    }

    if (op.op === 'addText') {
      const id = op.id ?? makeId('text');
      const textEl = makeTextElement({
        id,
        text: op.text,
        x: op.x,
        y: op.y,
        fontSize: op.fontSize,
        strokeColor: op.strokeColor,
      });
      put(textEl, true);
      continue;
    }

    if (op.op === 'addArrow') {
      const id = op.id ?? makeId('arrow');
      const fromEl = op.fromId ? byId.get(op.fromId) : undefined;
      const toEl = op.toId ? byId.get(op.toId) : undefined;

      let x1 = op.x1 ?? 0;
      let y1 = op.y1 ?? 0;
      let x2 = op.x2 ?? x1 + 120;
      let y2 = op.y2 ?? y1;

      if (fromEl && toEl) {
        const pts = computeEdgePoints(fromEl, toEl);
        x1 = pts.x1;
        y1 = pts.y1;
        x2 = pts.x2;
        y2 = pts.y2;
      }

      const dx = x2 - x1;
      const dy = y2 - y1;
      const boundElements: Array<{ id: string; type: string }> = [];

      let labelEl: SyncElement | undefined;
      if (op.label && op.label.trim().length > 0) {
        const labelId = `${id}-label`;
        boundElements.push({ id: labelId, type: 'text' });
        labelEl = makeTextElement({
          id: labelId,
          text: op.label,
          x: x1 + dx / 2 - 30,
          y: y1 + dy / 2 - 12,
          fontSize: 15,
          strokeColor: op.strokeColor ?? '#1e1e1e',
          containerId: id,
        });
      }

      const arrowEl = baseElement(id, 'arrow', x1, y1, Math.abs(dx), Math.abs(dy), {
        strokeColor: op.strokeColor ?? '#1e1e1e',
        points: [
          [0, 0],
          [dx, dy],
        ],
        lastCommittedPoint: null,
        startBinding: fromEl ? { elementId: fromEl.id, focus: 0, gap: 4 } : null,
        endBinding: toEl ? { elementId: toEl.id, focus: 0, gap: 4 } : null,
        startArrowhead: null,
        endArrowhead: 'arrow',
        boundElements,
      });

      put(arrowEl, true);
      if (labelEl) put(labelEl);

      if (fromEl) {
        const existingBound = Array.isArray(fromEl.boundElements)
          ? (fromEl.boundElements as Array<{ id: string; type: string }>)
          : [];
        put(bumpVersion(fromEl, { boundElements: [...existingBound, { id, type: 'arrow' }] }));
      }
      if (toEl) {
        const existingBound = Array.isArray(toEl.boundElements)
          ? (toEl.boundElements as Array<{ id: string; type: string }>)
          : [];
        put(bumpVersion(toEl, { boundElements: [...existingBound, { id, type: 'arrow' }] }));
      }
      continue;
    }

    if (op.op === 'update') {
      const existing = byId.get(op.id);
      if (!existing || existing.isDeleted) continue;

      const patch: Record<string, unknown> = {};
      if (op.x !== undefined) patch.x = op.x;
      if (op.y !== undefined) patch.y = op.y;
      if (op.strokeColor !== undefined) patch.strokeColor = op.strokeColor;
      if (op.backgroundColor !== undefined) patch.backgroundColor = op.backgroundColor;
      if (op.text !== undefined && existing.type === 'text') {
        patch.text = op.text;
        patch.originalText = op.text;
      }

      if (Object.keys(patch).length > 0) {
        put(bumpVersion(existing, patch));
      }

      if (op.label !== undefined) {
        const boundText = Array.from(byId.values()).find(
          (el) => !el.isDeleted && el.type === 'text' && el.containerId === existing.id,
        );
        if (boundText) {
          put(bumpVersion(boundText, { text: op.label, originalText: op.label }));
        } else if (existing.type === 'text') {
          put(bumpVersion(existing, { text: op.label, originalText: op.label }));
        }
      }
      continue;
    }

    if (op.op === 'remove') {
      const existing = byId.get(op.id);
      if (!existing || existing.isDeleted) continue;
      put(bumpVersion(existing, { isDeleted: true }));

      // Also soft-delete any bound text inside the removed container
      for (const el of byId.values()) {
        if (!el.isDeleted && el.containerId === op.id) {
          put(bumpVersion(el, { isDeleted: true }));
        }
      }
    }
  }

  const elements: SyncElement[] = [];
  const changedElements: SyncElement[] = [];
  for (const id of order) {
    const el = byId.get(id);
    if (!el) continue;
    elements.push(el);
    if (changedIds.has(id)) {
      changedElements.push(el);
    }
  }

  return { elements, changedElements, createdIds };
}

export function summarizeScene(elements: readonly SyncElement[]): SceneSummary {
  const active = elements.filter((el) => !el.isDeleted);
  const textByContainer = new Map<string, string>();

  for (const el of active) {
    if (el.type === 'text' && typeof el.containerId === 'string' && typeof el.text === 'string') {
      textByContainer.set(el.containerId, el.text.trim());
    }
  }

  const boxes: SceneSummary['boxes'] = [];
  const texts: SceneSummary['texts'] = [];
  const arrows: SceneSummary['arrows'] = [];
  let freedrawCount = 0;

  for (const el of active) {
    if (el.type === 'rectangle' || el.type === 'ellipse' || el.type === 'diamond') {
      const b = getBounds(el);
      boxes.push({
        id: el.id,
        type: el.type,
        label: textByContainer.get(el.id) ?? '',
        x: Math.round(b.x),
        y: Math.round(b.y),
        width: Math.round(b.w),
        height: Math.round(b.h),
      });
    } else if (el.type === 'text' && !el.containerId && typeof el.text === 'string') {
      texts.push({
        id: el.id,
        text: el.text.trim(),
        x: Math.round(typeof el.x === 'number' ? el.x : 0),
        y: Math.round(typeof el.y === 'number' ? el.y : 0),
      });
    } else if (el.type === 'arrow') {
      const start = el.startBinding as { elementId?: string } | null | undefined;
      const end = el.endBinding as { elementId?: string } | null | undefined;
      arrows.push({
        id: el.id,
        fromId: start?.elementId,
        toId: end?.elementId,
        label: textByContainer.get(el.id),
      });
    } else if (el.type === 'freedraw') {
      freedrawCount++;
    }
  }

  return {
    boxes,
    texts,
    arrows,
    freedrawCount,
    totalElements: active.length,
  };
}
