import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeCategories, addCategory, removeCategory, moveCategory, usageCounts, usageNote, driftItems } from '../toa/js/categories.js';

const D = ['Cases', 'Statutes'];

test('addCategory trims and appends', () => {
  const r = addCategory(D, ['A'], '  Treatises ');
  assert.deepEqual(r, { ok: true, error: null, custom: ['A', 'Treatises'] });
});
test('addCategory rejects blank, default and duplicate (case-sensitive)', () => {
  assert.equal(addCategory(D, [], '   ').ok, false);
  assert.equal(addCategory(D, [], 'Cases').ok, false);
  assert.equal(addCategory(D, ['A'], 'A').ok, false);
  assert.equal(addCategory(D, ['A'], 'a').ok, true);
});
test('removeCategory', () => {
  assert.deepEqual(removeCategory(['A', 'B', 'C'], 1), ['A', 'C']);
  assert.deepEqual(removeCategory(['A'], 5), ['A']);
});
test('moveCategory swaps and clamps', () => {
  assert.deepEqual(moveCategory(['A', 'B', 'C'], 1, -1), ['B', 'A', 'C']);
  assert.deepEqual(moveCategory(['A', 'B', 'C'], 1, 1), ['A', 'C', 'B']);
  assert.deepEqual(moveCategory(['A', 'B'], 0, -1), ['A', 'B']);
  assert.deepEqual(moveCategory(['A', 'B'], 1, 1), ['A', 'B']);
});
test('usageCounts and note', () => {
  const data = { citation_defs: { a: { category: 'X' }, b: { category: 'X' }, c: { category: 'Y' } } };
  assert.deepEqual(usageCounts(data), { X: 2, Y: 1 });
  assert.equal(usageNote(0), '');
  assert.equal(usageNote(1), 'used by 1 citation');
  assert.equal(usageNote(2), 'used by 2 citations');
});
test('driftItems builds items with fixes', () => {
  const data = { citation_defs: { d1: { short_form: 'Brown' } } };
  const c = {
    copies: [{ name: 'TOA_x', text: 'copy text', sourceDefId: 'd1' }],
    orphans: [{ name: 'TOA_y', text: 'orph', markId: null }],
    stale: [{ markId: 'm', defId: 'd1' }, { markId: 'n', defId: 'zz' }],
  };
  const items = driftItems(c, data);
  assert.deepEqual(items.map((i) => i.kind), ['copy', 'orphan', 'stale', 'stale']);
  assert.deepEqual(items[0].fixes.map((f) => f.id), ['link', 'unmark']);
  assert.deepEqual(items[1].fixes.map((f) => f.id), ['markas', 'unmark']);
  assert.deepEqual(items[2].fixes.map((f) => f.id), ['clear']);
  assert.equal(items[2].text, 'Brown');
  assert.equal(items[3].text, '(unknown citation)');
  assert.equal(new Set(items.map((i) => i.key)).size, 4);
});

test('driftItems labels unmarked runs and offers Link/Unmark', () => {
  const c = { copies: [], orphans: [], stale: [], unmarked: [{ paraIndex: 3, start: 4, length: 5, text: 'Brown' }] };
  const [it] = driftItems(c, { citation_defs: {} });
  assert.equal(it.kind, 'unmarked');
  assert.equal(it.label, 'Highlighted but not in the TOA: “Brown”');
  assert.deepEqual(it.fixes.map((f) => f.id), ['link', 'unmark']);
  assert.equal(it.key, 'unmarked:3:4');
});

test('normalizeCategories dedupes, drops defaults and blanks, keeps first occurrence', () => {
  assert.deepEqual(normalizeCategories(D, ['A', 'Cases', 'B', 'A', ' ', 'a', ' B ']), ['A', 'B', 'a']);
  assert.deepEqual(normalizeCategories(D, null), []);
});
