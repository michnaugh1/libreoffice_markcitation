import test from 'node:test';
import assert from 'node:assert/strict';
import { sortDefs, previewText, canOk, buildResult, fieldsFor } from '../toa/js/mark-dialog.js';

const defs = [
  { defId: 'b', short_form: 'zeta', long_form: 'Z', category: 'Cases' },
  { defId: 'a', short_form: 'Alpha', long_form: 'A', category: 'Rules' },
  { defId: 'c', short_form: 'beta', long_form: 'B', category: 'Cases' },
];

test('sortDefs sorts by lowercased short form without mutating input', () => {
  assert.deepEqual(sortDefs(defs).map((d) => d.defId), ['a', 'c', 'b']);
  assert.equal(defs[0].defId, 'b');
  assert.deepEqual(sortDefs(null), []);
});

test('previewText truncates at 85 chars with ellipsis', () => {
  assert.equal(previewText('x'.repeat(85)), 'Selected: ' + 'x'.repeat(85));
  assert.equal(previewText('x'.repeat(86)), 'Selected: ' + 'x'.repeat(85) + '…');
});

test('canOk requires long and short for a new citation; a chosen def is always ok', () => {
  assert.equal(canOk({ defId: null, long_form: 'a', short_form: 'b' }), true);
  assert.equal(canOk({ defId: null, long_form: '  ', short_form: 'b' }), false);
  assert.equal(canOk({ defId: null, long_form: 'a', short_form: '' }), false);
  assert.equal(canOk({ defId: 'a', long_form: '', short_form: '' }), true);
});

test('buildResult: def choice yields {def_id}; new yields fields with def_id null', () => {
  assert.deepEqual(buildResult({ defId: 'a', long_form: 'x', short_form: 'y', category: 'Cases' }), { def_id: 'a' });
  assert.deepEqual(buildResult({ defId: null, long_form: 'x', short_form: 'y', category: 'Cases' }),
    { long_form: 'x', short_form: 'y', category: 'Cases', def_id: null });
});

test('fieldsFor: new defaults to selected text + first category; def fills its own', () => {
  assert.deepEqual(fieldsFor({ selectedText: 'Sel', categories: ['Cases', 'Rules'] }),
    { long_form: 'Sel', short_form: 'Sel', category: 'Cases' });
  assert.deepEqual(fieldsFor({ selectedText: 'Sel', categories: ['Cases', 'Rules'], def: defs[1] }),
    { long_form: 'A', short_form: 'Alpha', category: 'Rules' });
  assert.deepEqual(fieldsFor({ selectedText: 'Sel', categories: ['Cases'], initial: { long_form: 'L', short_form: 'S', category: 'Gone' } }),
    { long_form: 'L', short_form: 'S', category: 'Gone' });
});

import { linkingLine, suggestionLine } from '../toa/js/mark-dialog.js';
test('link dialog lines', () => {
  assert.equal(linkingLine('prevent'), 'Linking: “prevent”');
  assert.match(suggestionLine('Test Case 3'), /^Suggested citation: Test Case 3 — matches an existing mark/);
});
