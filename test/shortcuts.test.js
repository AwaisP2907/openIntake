'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('child_process');
const { SPECS, spec, compile, xml } = require('../tools/build-shortcuts.js');

const RUN = { identifier: 'test.RunScript', parameters: { code: '$CODE', texts: ['$ITEM'] } };

test('shortcut files: every variable comes from an earlier step, and blocks are closed', () => {
  for (const n of SPECS) {
    const made = new Set(), open = [];
    for (const { WFWorkflowActionParameters: p } of compile(spec(n), RUN).WFWorkflowActions) {
      for (const [, id] of JSON.stringify(p).matchAll(/"OutputUUID":"([^"]+)"/g)) assert.ok(made.has(id), n);
      if (p.UUID) { assert.match(p.UUID, /^[0-9A-F]{8}-[0-9A-F]{4}-4[0-9A-F]{3}-8[0-9A-F]{3}-[0-9A-F]{12}$/); made.add(p.UUID); }
      if (p.WFControlFlowMode === 0) open.push(p.GroupingIdentifier);
      if (p.WFControlFlowMode > 0) assert.equal(open[open.length - 1], p.GroupingIdentifier);
      if (p.WFControlFlowMode === 2) open.pop();
    }
    assert.deepEqual(open, []);
  }
});

test('shortcut files: variables sit where the text says', () => {
  const label = compile(spec('scan-label'), RUN).WFWorkflowActions[2].WFWorkflowActionParameters.WFTextActionText.Value;
  assert.equal(label.string, 'label: \ufffc\n\ufffc');
  assert.deepEqual(Object.keys(label.attachmentsByRange), ['{7, 1}', '{9, 1}']);
});

test('shortcut files: readable property lists', { skip: !hasPython() }, () => {
  for (const n of SPECS) {
    const count = execFileSync('python3', ['-c', 'import plistlib,sys; print(len(plistlib.loads(sys.stdin.buffer.read())["WFWorkflowActions"]))'], { input: xml(compile(spec(n), RUN)) });
    assert.equal(Number(count), compile(spec(n), RUN).WFWorkflowActions.length);
  }
});
function hasPython() { try { execFileSync('python3', ['-V']); return true; } catch (e) { return false; } }
