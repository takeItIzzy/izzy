import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildKeyInputPlan } from '../browserDomHelpers';

describe('buildKeyInputPlan', () => {
  it('maps primary editing shortcuts to native WebContents commands per platform', () => {
    assert.deepEqual(buildKeyInputPlan('Meta+A', 'darwin'), {
      events: [],
      editingCommand: 'selectAll',
    });
    assert.deepEqual(buildKeyInputPlan('Meta+Shift+Z', 'darwin'), {
      events: [],
      editingCommand: 'redo',
    });
    assert.deepEqual(buildKeyInputPlan('Control+A', 'linux'), {
      events: [],
      editingCommand: 'selectAll',
    });
    assert.deepEqual(buildKeyInputPlan('Ctrl+Shift+Z', 'win32'), {
      events: [],
      editingCommand: 'redo',
    });
  });

  it('builds keyDown + char + keyUp for Enter and plain printable characters', () => {
    assert.deepEqual(buildKeyInputPlan('Enter', 'darwin'), {
      events: [
        { type: 'keyDown', keyCode: 'Return' },
        { type: 'char', keyCode: '\r' },
        { type: 'keyUp', keyCode: 'Return' },
      ],
    });
    assert.deepEqual(buildKeyInputPlan('a', 'darwin'), {
      events: [
        { type: 'keyDown', keyCode: 'A' },
        { type: 'char', keyCode: 'a' },
        { type: 'keyUp', keyCode: 'A' },
      ],
    });
  });

  it('omits char event for non-editing modified chords like Meta+K', () => {
    assert.deepEqual(buildKeyInputPlan('Meta+K', 'darwin'), {
      events: [
        { type: 'keyDown', keyCode: 'K', modifiers: ['meta'] },
        { type: 'keyUp', keyCode: 'K', modifiers: ['meta'] },
      ],
    });
  });
});
