import { describe, expect, it } from 'vitest';
import {
  extractTextSummary,
  mergeElements,
  type SyncElement,
} from '../src/shared/protocol.js';

describe('mergeElements', () => {
  it('appends new elements and keeps higher version', () => {
    const a: SyncElement = { id: '1', version: 1, versionNonce: 10, type: 'rect' };
    const aUpdated: SyncElement = { id: '1', version: 2, versionNonce: 5, type: 'rect' };
    const b: SyncElement = { id: '2', version: 1, versionNonce: 1, type: 'freedraw' };

    const merged = mergeElements([a], [aUpdated, b]);
    expect(merged.changed).toBe(true);
    expect(merged.elements).toEqual([aUpdated, b]);
  });

  it('breaks version ties using versionNonce', () => {
    const low: SyncElement = { id: '1', version: 3, versionNonce: 10 };
    const high: SyncElement = { id: '1', version: 3, versionNonce: 20 };

    expect(mergeElements([low], [high]).elements[0]?.versionNonce).toBe(20);
    expect(mergeElements([high], [low]).changed).toBe(false);
  });

  it('returns changed=false when incoming has no newer elements', () => {
    const existing: SyncElement = { id: '1', version: 4, versionNonce: 100 };
    const stale: SyncElement = { id: '1', version: 2, versionNonce: 999 };

    const res = mergeElements([existing], [stale]);
    expect(res.changed).toBe(false);
    expect(res.elements).toEqual([existing]);
  });
});

describe('extractTextSummary', () => {
  it('orders non-deleted text elements top-to-bottom, left-to-right', () => {
    const elements: SyncElement[] = [
      { id: '1', version: 1, versionNonce: 1, type: 'text', text: 'Footer', x: 10, y: 200 },
      { id: '2', version: 1, versionNonce: 1, type: 'text', text: 'Right', x: 300, y: 20 },
      { id: '3', version: 1, versionNonce: 1, type: 'text', text: 'Left', x: 20, y: 22 },
      {
        id: '4',
        version: 1,
        versionNonce: 1,
        type: 'text',
        text: 'Deleted',
        x: 0,
        y: 0,
        isDeleted: true,
      },
      { id: '5', version: 1, versionNonce: 1, type: 'rectangle', x: 0, y: 0 },
    ];

    expect(extractTextSummary(elements)).toEqual(['Left', 'Right', 'Footer']);
  });
});
