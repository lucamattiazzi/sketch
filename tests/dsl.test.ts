import { describe, expect, it } from 'vitest';
import { applyCoopOps, summarizeScene } from '../src/shared/dsl.js';

describe('applyCoopOps & summarizeScene', () => {
  it('creates boxes, bound arrows, updates labels, and removes elements cleanly', () => {
    const step1 = applyCoopOps([], [
      { op: 'addBox', id: 'client', label: 'Client', x: 100, y: 100 },
      { op: 'addBox', id: 'api', label: 'API', x: 400, y: 100 },
      { op: 'addArrow', id: 'req', fromId: 'client', toId: 'api', label: 'HTTPS' },
      { op: 'addText', id: 'note', text: 'v1 draft', x: 100, y: 20 },
    ]);

    expect(step1.createdIds).toEqual(['client', 'api', 'req', 'note']);

    const summary1 = summarizeScene(step1.elements);
    expect(summary1.boxes).toHaveLength(2);
    expect(summary1.boxes.find((b) => b.id === 'client')?.label).toBe('Client');
    expect(summary1.arrows).toEqual([
      { id: 'req', fromId: 'client', toId: 'api', label: 'HTTPS' },
    ]);
    expect(summary1.texts).toEqual([{ id: 'note', text: 'v1 draft', x: 100, y: 20 }]);

    // Update box label and remove the draft note
    const step2 = applyCoopOps(step1.elements, [
      { op: 'update', id: 'api', label: 'API Gateway', backgroundColor: '#e7f5ff' },
      { op: 'remove', id: 'note' },
    ]);

    const summary2 = summarizeScene(step2.elements);
    expect(summary2.boxes.find((b) => b.id === 'api')?.label).toBe('API Gateway');
    expect(summary2.texts).toHaveLength(0);
  });
});
