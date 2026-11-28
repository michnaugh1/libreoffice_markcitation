import test from 'node:test';
import assert from 'node:assert/strict';
import { debounce, truncate, markLabel, groupCount, parseErrorStatus } from '../toa/js/panel-util.js';

test('truncate collapses whitespace and cuts at 40 with ellipsis', () => {
  assert.equal(truncate('a  b\n c'), 'a b c');
  assert.equal(truncate('x'.repeat(40)), 'x'.repeat(40));
  assert.equal(truncate('x'.repeat(41)), 'x'.repeat(40) + '…');
  assert.equal(truncate(null), '');
});

test('markLabel includes page when known', () => {
  assert.equal(markLabel({ text: 'Brown', page: 3 }), 'p. 3  “Brown”');
  assert.equal(markLabel({ text: 'Brown', page: null }), '“Brown”');
});

test('groupCount sums marks', () => {
  assert.equal(groupCount({ defs: [{ marks: [1, 2] }, { marks: [3] }] }), 3);
});

test('parseErrorStatus wording', () => {
  assert.equal(parseErrorStatus('bad'),
    "TOA data in this document can't be read — nothing will be changed. (bad)");
});

test('debounce coalesces calls', () => {
  const q = []; let id = 0;
  const timers = { set: (f) => { q.push([++id, f]); return id; }, clear: (i) => { const k = q.findIndex((x) => x[0] === i); if (k >= 0) q.splice(k, 1); } };
  let n = 0;
  const d = debounce(() => { n++; }, 100, timers);
  d(); d(); d();
  assert.equal(q.length, 1);
  q[0][1]();
  assert.equal(n, 1);
});

import { unwrapDialogResult, validateMarkResult } from '../toa/js/panel-util.js';

test('unwrapDialogResult', () => {
  assert.equal(unwrapDialogResult(null), null);
  assert.equal(unwrapDialogResult(undefined), null);
  assert.equal(unwrapDialogResult({ cancelled: true }), null);
  assert.equal(unwrapDialogResult({ cancelled: true, value: 1 }), null);
  assert.deepEqual(unwrapDialogResult({ cancelled: false, value: { a: 1 } }), { a: 1 });
  assert.equal(unwrapDialogResult({ cancelled: false }), null);
});

test('validateMarkResult', () => {
  const ok = { long_form: 'a', short_form: 'b', category: 'Cases', def_id: null };
  assert.equal(validateMarkResult(ok), true);
  assert.equal(validateMarkResult({ def_id: 'abc' }), true);
  assert.equal(validateMarkResult(null), false);
  assert.equal(validateMarkResult({ ...ok, long_form: '  ' }), false);
  assert.equal(validateMarkResult({ ...ok, short_form: undefined }), false);
  assert.equal(validateMarkResult({ ...ok, category: '' }), false);
  assert.equal(validateMarkResult({ ...ok, long_form: 5 }), false);
});

import { otherMarksCount, removeMessage, hintVisible, toggleLabel, WORD_SAVE_HINT } from '../toa/js/panel-util.js';

test('otherMarksCount counts linked marks of the def minus this one', () => {
  const linked = [{ name: 'TOA_a', defId: 'd1' }, { name: 'TOA_b', defId: 'd1' }, { name: 'TOA_c', defId: 'd2' }];
  assert.equal(otherMarksCount(linked, 'd1', 'TOA_a'), 1);
  assert.equal(otherMarksCount(linked, 'd2', 'TOA_c'), 0);
  assert.equal(otherMarksCount([], 'd1', 'TOA_a'), 0);
});

test('removeMessage wording and singular/plural', () => {
  const base = 'Remove the citation mark for:\n\nBrown v. Board\n\nThe text will remain in the document; only the mark will be removed.';
  assert.equal(removeMessage('Brown v. Board', 0), base);
  assert.equal(removeMessage('Brown v. Board', 1), base + '\n\n(1 other mark of this citation will remain.)');
  assert.equal(removeMessage('Brown v. Board', 3), base + '\n\n(3 other marks of this citation will remain.)');
});

test('hintVisible only when data says on but style is off', () => {
  assert.equal(hintVisible({ highlights_on: true }, false), true);
  assert.equal(hintVisible({ highlights_on: true }, true), false);
  assert.equal(hintVisible({ highlights_on: true }, null), false);
  assert.equal(hintVisible({ highlights_on: false }, false), false);
  assert.equal(hintVisible(null, false), false);
  assert.equal(WORD_SAVE_HINT, 'Highlights were cleared by a Word save. Tap to restore.');
});

test('toggleLabel', () => {
  assert.equal(toggleLabel(true), 'Highlights: On');
  assert.equal(toggleLabel(false), 'Highlights: Off');
  assert.equal(toggleLabel(null), 'Highlights');
});

import { parseThreshold, validThreshold, pagesByMarkId, driftWarning, builtMessage, DUPLICATE_TABLE_MESSAGE, NO_MARKS_STATUS, NO_PAGES_STATUS } from '../toa/js/panel-util.js';

test('parseThreshold accepts integers 1-99 only', () => {
  assert.equal(parseThreshold('5'), 5);
  assert.equal(parseThreshold(' 12 '), 12);
  assert.equal(parseThreshold('1'), 1);
  assert.equal(parseThreshold('99'), 99);
  for (const bad of ['0', '100', '-1', '2.5', '', 'abc', '5x', null, undefined, '1e1']) assert.equal(parseThreshold(bad), null, String(bad));
});

test('validThreshold', () => {
  assert.equal(validThreshold(5), true);
  assert.equal(validThreshold(0), false);
  assert.equal(validThreshold(100), false);
  assert.equal(validThreshold(2.5), false);
  assert.equal(validThreshold('5'), false);
});

test('pagesByMarkId maps linked marks to pages', () => {
  assert.deepEqual(pagesByMarkId([{ markId: 'a', page: 3 }, { markId: 'b', page: null }, { markId: 'c', page: 7 }]), { a: 3, b: null, c: 7 });
});

test('build messages', () => {
  assert.equal(driftWarning(1), "1 marked citation won't appear in the table. Fix them under ⚠ Needs attention first, or build anyway?");
  assert.equal(driftWarning(3), "3 marked citations won't appear in the table. Fix them under ⚠ Needs attention first, or build anyway?");
  assert.equal(builtMessage(1), 'Table inserted (1 entry)');
  assert.equal(builtMessage(12), 'Table inserted (12 entries)');
  assert.equal(builtMessage(12, 1), 'Table inserted (12 entries) — 1 citation skipped (no page number).');
  assert.equal(builtMessage(12, 2), 'Table inserted (12 entries) — 2 citations skipped (no page number).');
  assert.ok(DUPLICATE_TABLE_MESSAGE.startsWith('A Table of Authorities has already been inserted'));
  assert.ok(DUPLICATE_TABLE_MESSAGE.endsWith('insert a new table?'));
  assert.equal(NO_MARKS_STATUS, 'No citations are marked in this document yet.');
  assert.equal(NO_PAGES_STATUS, "Couldn't determine page numbers for any citations.");
});

import { createReadGate } from '../toa/js/panel-util.js';

test('read gate: out-of-order completion discards the older read', () => {
  const g = createReadGate();
  const r1 = g.start();
  const r2 = g.start();
  assert.equal(g.accept(r2), true);
  assert.equal(g.accept(r1), false);
});

test('read gate: in-order completions are both applied', () => {
  const g = createReadGate();
  const r1 = g.start();
  assert.equal(g.accept(r1), true);
  const r2 = g.start();
  assert.equal(g.accept(r2), true);
  assert.equal(g.accept(r2), false);
});

import { versionDir, dialogUrl } from '../toa/js/panel-util.js';

test('versionDir finds the v<ver> segment after /extensions/<id>/', () => {
  assert.equal(versionDir('/browser/201368fc8d/extensions/toa/va1b2c3-17000/panel.html'), 'va1b2c3-17000');
  assert.equal(versionDir('/browser/x/extensions/toa/v1/dialogs/mark.html'), 'v1');
  assert.equal(versionDir('/extensions/toa/index.html'), '');
  assert.equal(versionDir(undefined), '');
});

test('dialogUrl prefixes the version dir, or not when unversioned', () => {
  assert.equal(dialogUrl('/b/extensions/toa/vabc/panel.html', 'mark'), 'vabc/dialogs/mark.html');
  assert.equal(dialogUrl('/b/extensions/toa/panel.html', 'mark'), 'dialogs/mark.html');
});

import { createUndoStack, undoButtonState, undoRefusedMessage, undidMessage, undoDataFailedMessage, UNDO_MAX } from '../toa/js/panel-util.js';

test('undo stack: push/peek/pop/clear', () => {
  const st = createUndoStack();
  assert.equal(st.peek(), null);
  assert.equal(st.pop(), null);
  st.push({ label: 'a', unoTitle: null, dataBefore: null });
  st.push({ label: 'b', unoTitle: 'Mark Citation', dataBefore: '{}' });
  assert.equal(st.peek().label, 'b');
  assert.equal(st.pop().label, 'b');
  assert.equal(st.size(), 1);
  st.clear();
  assert.equal(st.size(), 0);
  assert.equal(st.peek(), null);
});

test('undo stack caps at 20, dropping the oldest', () => {
  assert.equal(UNDO_MAX, 20);
  const st = createUndoStack();
  for (let i = 0; i < 25; i++) st.push({ label: String(i), unoTitle: null, dataBefore: null });
  assert.equal(st.size(), 20);
  assert.equal(st.peek().label, '24');
  let last;
  while (st.size()) last = st.pop();
  assert.equal(last.label, '5');
});

test('undoButtonState: label and disabled', () => {
  assert.deepEqual(undoButtonState(null, true), { label: 'Undo', disabled: true });
  assert.deepEqual(undoButtonState({ label: 'Mark “X”' }, true), { label: 'Undo: Mark “X”', disabled: false });
  assert.equal(undoButtonState({ label: 'x' }, false).disabled, true);
  assert.equal(undoButtonState({ label: 'x'.repeat(60) }, true).label, 'Undo: ' + 'x'.repeat(40) + '…');
});

test('undo status messages', () => {
  assert.equal(undoRefusedMessage('Mark “A”'), "Can't undo “Mark “A””: the document has changed since then.");
  assert.equal(undidMessage('Build table'), 'Undid “Build table”.');
  assert.match(undoDataFailedMessage('boom'), /undone, but the citation data couldn't be restored \(boom\).*Needs attention/);
});

import { canUndo } from '../toa/js/panel-util.js';

test('canUndo: data and depth/title guards', () => {
  const e = { label: 'x', unoTitle: 'Mark Citation', dataBefore: 'a', dataAfter: 'b', depth: 3 };
  assert.deepEqual(canUndo({ entry: e, currentDepth: 3, currentTitle: 'Mark Citation', currentRaw: 'b' }), { ok: true });
  assert.deepEqual(canUndo({ entry: e, currentRaw: 'b' }), { ok: true }); // data-only pre-check
  assert.deepEqual(canUndo({ entry: e, currentDepth: 3, currentTitle: 'Mark Citation', currentRaw: 'c' }), { ok: false, reason: 'data' });
  assert.deepEqual(canUndo({ entry: e, currentDepth: 2, currentTitle: 'Mark Citation', currentRaw: 'b' }), { ok: false, reason: 'document' });
  assert.deepEqual(canUndo({ entry: e, currentDepth: 3, currentTitle: 'Other', currentRaw: 'b' }), { ok: false, reason: 'document' });
  assert.equal(canUndo({ entry: { ...e, depth: null }, currentDepth: 3, currentTitle: 'Mark Citation', currentRaw: 'b' }).ok, false);
  const d = { label: 'y', unoTitle: null, dataBefore: null, dataAfter: 'b', depth: null };
  assert.equal(canUndo({ entry: d, currentDepth: 9, currentTitle: 'z', currentRaw: 'b' }).ok, true);
  assert.equal(canUndo({ entry: d, currentRaw: null }).reason, 'data');
  assert.equal(canUndo({ entry: null, currentRaw: 'b' }).ok, false);
});

test('undo messages by reason', () => {
  assert.match(undoRefusedMessage('A', 'data'), /citation data has changed/);
  assert.match(undoRefusedMessage('A'), /document has changed/);
  assert.doesNotMatch(undoDataFailedMessage('e', false), /undone/);
});

import { shouldPoll, pollAction } from '../toa/js/panel-util.js';

test('shouldPoll needs visible, not busy, not in flight', () => {
  assert.equal(shouldPoll({ visible: true, busy: false, inFlight: false }), true);
  assert.equal(shouldPoll({ visible: false, busy: false, inFlight: false }), false);
  assert.equal(shouldPoll({ visible: true, busy: true, inFlight: false }), false);
  assert.equal(shouldPoll({ visible: true, busy: false, inFlight: true }), false);
});

test('pollAction: none / render / refresh', () => {
  const linkedNames = ['TOA_a', 'TOA_b'];
  assert.equal(pollAction({ current: 'TOA_a', next: 'TOA_a', linkedNames }), 'none');
  assert.equal(pollAction({ current: null, next: undefined, linkedNames }), 'none');
  assert.equal(pollAction({ current: 'TOA_a', next: null, linkedNames }), 'render');
  assert.equal(pollAction({ current: 'TOA_a', next: 'TOA_b', linkedNames }), 'render');
  assert.equal(pollAction({ current: null, next: 'TOA_z', linkedNames }), 'refresh');
});

import { viewSignature } from '../toa/js/panel-util.js';
test('viewSignature is stable and sensitive to content', () => {
  const m = () => ({ groups: [{ category: 'Cases', defs: [{ marks: [{ page: 3, text: 'a' }] }] }], openCats: new Set(['b', 'a']) });
  assert.equal(viewSignature(m()), viewSignature(m()));
  const p = m(); p.groups[0].defs[0].marks[0].page = 4;
  assert.notEqual(viewSignature(p), viewSignature(m()));
  const t = m(); t.groups[0].defs[0].marks[0].text = 'b';
  assert.notEqual(viewSignature(t), viewSignature(m()));
  const o = m(); o.openCats.add('c');
  assert.notEqual(viewSignature(o), viewSignature(m()));
  assert.equal(viewSignature({ s: new Set(['b', 'a']) }), viewSignature({ s: new Set(['a', 'b']) }));
});
