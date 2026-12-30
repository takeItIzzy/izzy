import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buildAccessibilitySnapshot, type RawAxNode } from '../axSnapshot';

describe('buildAccessibilitySnapshot', () => {
  it('prunes ignored/layout nodes, deduplicates interactive static text, and maps refs to backendDOMNodeId', () => {
    const raw: RawAxNode[] = [
      {
        nodeId: '1',
        role: { value: 'RootWebArea' },
        name: { value: 'Dashboard' },
        childIds: ['2', '3', '4', '5'],
      },
      { nodeId: '2', ignored: true, role: { value: 'generic' }, name: { value: 'Hidden' } },
      { nodeId: '3', role: { value: 'none' }, name: { value: 'Divider' } },
      {
        nodeId: '4',
        role: { value: 'button' },
        name: { value: 'Save Changes' },
        backendDOMNodeId: 101,
        properties: [{ name: 'focused', value: { value: true } }],
        childIds: ['4a'],
      },
      {
        nodeId: '4a',
        role: { value: 'StaticText' },
        name: { value: 'Save Changes' },
      },
      {
        nodeId: '5',
        role: { value: 'textbox' },
        name: { value: 'Email' },
        value: { value: 'user@izzy.local' },
        backendDOMNodeId: 202,
      },
    ];

    const built = buildAccessibilitySnapshot(raw, {
      url: 'http://localhost:5173/dashboard',
      title: 'Dashboard',
      interactiveOnly: false,
      maxNodes: 50,
    });

    assert.equal(built.result.truncated, false);
    assert.equal(built.result.nodeCount, 3);
    assert.deepEqual(
      built.result.nodes.map((n) => ({ ref: n.ref, role: n.role, name: n.name })),
      [
        { ref: 'e1', role: 'RootWebArea', name: 'Dashboard' },
        { ref: 'e2', role: 'button', name: 'Save Changes' },
        { ref: 'e3', role: 'textbox', name: 'Email' },
      ],
    );
    assert.equal(built.refToBackendNodeId.get('e2'), 101);
    assert.equal(built.refToBackendNodeId.get('e3'), 202);
    assert.match(built.result.treeText, /\[e2\] button "Save Changes" \(focused\)/);
    assert.match(built.result.treeText, /\[e3\] textbox "Email" value="user@izzy.local"/);
  });

  it('filters to interactive-only controls and caps nodeCount with truncated flag', () => {
    const raw: RawAxNode[] = [
      {
        nodeId: 'root',
        role: { value: 'RootWebArea' },
        name: { value: 'List' },
        childIds: ['h', 'b1', 'b2', 'b3'],
      },
      { nodeId: 'h', role: { value: 'heading' }, name: { value: 'Title' } },
      { nodeId: 'b1', role: { value: 'button' }, name: { value: 'One' }, backendDOMNodeId: 11 },
      { nodeId: 'b2', role: { value: 'link' }, name: { value: 'Two' }, backendDOMNodeId: 12 },
      { nodeId: 'b3', role: { value: 'checkbox' }, name: { value: 'Three' }, backendDOMNodeId: 13 },
    ];

    const built = buildAccessibilitySnapshot(raw, {
      url: 'http://localhost:5173/list',
      title: 'List',
      interactiveOnly: true,
      maxNodes: 2,
    });

    assert.equal(built.result.truncated, true);
    assert.equal(built.result.nodeCount, 2);
    assert.deepEqual(
      built.result.nodes.map((n) => n.name),
      ['One', 'Two'],
    );
  });

  it('drops empty or whitespace-only StaticText nodes while keeping meaningful text', () => {
    const raw: RawAxNode[] = [
      {
        nodeId: 'root',
        role: { value: 'RootWebArea' },
        name: { value: 'Page' },
        childIds: ['t1', 't2', 't3'],
      },
      { nodeId: 't1', role: { value: 'StaticText' }, name: { value: '   \n\t ' } },
      { nodeId: 't2', role: { value: 'StaticText' }, name: { value: '' } },
      { nodeId: 't3', role: { value: 'StaticText' }, name: { value: 'Hello world' } },
    ];

    const built = buildAccessibilitySnapshot(raw, {
      url: 'http://localhost:5173/page',
      title: 'Page',
      interactiveOnly: false,
      maxNodes: 50,
    });

    assert.deepEqual(
      built.result.nodes.map((n) => ({ role: n.role, name: n.name })),
      [
        { role: 'RootWebArea', name: 'Page' },
        { role: 'StaticText', name: 'Hello world' },
      ],
    );
  });
});
