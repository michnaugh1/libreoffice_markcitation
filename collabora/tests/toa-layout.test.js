import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData, newDef, addMark } from '../toa/js/model.js';
import { formatPages, buildTableParagraphs } from '../toa/js/toa-layout.js';

const BROWN = 'Brown v. Board of Education, 347 U.S. 483 (1954)';
const mk = (n) => String(n).padStart(32, '0');
const m1 = mk(1), m2 = mk(2), m3 = mk(3);

function add(data, markId, long_form, short_form, category) {
  const defId = newDef(data, { long_form, short_form, category });
  addMark(data, markId, defId);
  return defId;
}
function sampleData() {
  const d = emptyData();
  add(d, m1, BROWN, 'Brown v. Board of Education', 'Cases');
  add(d, m2, '42 U.S.C. § 1983', '42 U.S.C. § 1983', 'Statutes');
  return d;
}
const samplePages = () => ({ [m1]: 3, [m2]: 5 });
function brownTwice() {
  const d = emptyData();
  const def = add(d, m1, BROWN, 'Brown v. Board of Education', 'Cases');
  addMark(d, m2, def);
  return d;
}
const entries = (r) => r.paragraphs.filter((p) => p.kind === 'entry').map((p) => p.text);

test('passim threshold: exactly N pages listed, N+1 is passim', () => {
  assert.equal(formatPages([1, 2, 3, 4, 5], 5), '1, 2, 3, 4, 5');
  assert.equal(formatPages([1, 2, 3, 4, 5, 6], 5), 'passim');
});
test('pages are deduplicated and sorted', () => assert.equal(formatPages([7, 3, 7], 5), '3, 7'));
test('layout: title, blank, heading, entries with tab', () => {
  const { paragraphs } = buildTableParagraphs(sampleData(), samplePages(), 5);
  assert.deepEqual(paragraphs.slice(0, 3).map((p) => p.kind), ['title', 'blank', 'heading']);
  assert.equal(paragraphs[0].text, 'TABLE OF AUTHORITIES');
  assert.equal(paragraphs[2].text, 'Cases');
  assert.ok(paragraphs.filter((p) => p.kind === 'entry').every((p) => p.text.includes('\t')));
});
test('same citation on several pages becomes one entry', () => {
  const e = entries(buildTableParagraphs(brownTwice(), { [m1]: 7, [m2]: 3 }, 5));
  assert.deepEqual(e, [BROWN + '\t3, 7']);
});
test('long form comes from the earliest page', () => {
  const d = emptyData();
  add(d, m1, 'Brown (late form)', 'Brown', 'Cases');
  add(d, m2, 'Brown (early form)', 'Brown', 'Cases');
  const e = entries(buildTableParagraphs(d, { [m1]: 9, [m2]: 2 }, 5));
  assert.deepEqual(e, ['Brown (early form)\t2, 9']);
});
test('long form tie: first seen keeps it', () => {
  const d = emptyData();
  add(d, m1, 'First form', 'Brown', 'Cases');
  add(d, m2, 'Second form', 'Brown', 'Cases');
  const e = entries(buildTableParagraphs(d, { [m1]: 4, [m2]: 4 }, 5));
  assert.deepEqual(e, ['First form\t4']);
});
test('categories follow default order, blank line between', () => {
  const d = emptyData();
  add(d, m1, '42 U.S.C. § 1983', '§ 1983', 'Statutes');
  add(d, m2, BROWN, 'Brown', 'Cases');
  const { paragraphs } = buildTableParagraphs(d, { [m1]: 1, [m2]: 2 }, 5);
  assert.deepEqual(paragraphs.map((p) => p.kind), [
    'title', 'blank', 'heading', 'entry', 'blank', 'heading', 'entry',
  ]);
  assert.deepEqual(paragraphs.filter((p) => p.kind === 'heading').map((p) => p.text),
    ['Cases', 'Statutes']);
});
test('unknown category is appended, not dropped', () => {
  const d = emptyData();
  add(d, m1, 'A Treatise', 'Treatise', 'Treatises');
  add(d, m2, 'Zed', 'Zed', 'Other Authorities');
  add(d, m3, 'Another', 'Another', 'Memos');
  const { paragraphs } = buildTableParagraphs(d, { [m1]: 1, [m2]: 2, [m3]: 3 }, 5);
  assert.deepEqual(paragraphs.filter((p) => p.kind === 'heading').map((p) => p.text),
    ['Other Authorities', 'Memos', 'Treatises']);
});
test('entries sort by lowercased short form, § included', () => {
  const d = emptyData();
  add(d, m1, 'Brown LF', 'brown', 'Cases');
  add(d, m2, 'Anders LF', 'Anders', 'Cases');
  add(d, m3, 'Sec LF', '§ 1983', 'Cases');
  const e = entries(buildTableParagraphs(d, { [m1]: 1, [m2]: 2, [m3]: 3 }, 5));
  assert.deepEqual(e, ['Anders LF\t2', 'Brown LF\t1', 'Sec LF\t3']);
});
test('marks without a page are reported, not printed', () => {
  const r = buildTableParagraphs(brownTwice(), { [m1]: 4 }, 5);
  assert.deepEqual(r.unresolved, [m2]);
  assert.deepEqual(entries(r), [BROWN + '\t4']);
});
test('marks with a missing def are skipped and not reported', () => {
  const d = sampleData();
  d.citation_marks[m3] = 'nodef';
  const r = buildTableParagraphs(d, { ...samplePages(), [m3]: 8 }, 5);
  assert.deepEqual(r.unresolved, []);
  assert.equal(entries(r).length, 2);
});
test('no entries gives empty paragraphs but still unresolved', () => {
  const r = buildTableParagraphs(brownTwice(), {}, 5);
  assert.deepEqual(r.paragraphs, []);
  assert.deepEqual(r.unresolved, [m1, m2]);
});
test('passim used in entries', () => {
  const d = emptyData();
  const def = add(d, m1, BROWN, 'Brown', 'Cases');
  const pages = {};
  pages[m1] = 1;
  for (let i = 2; i <= 7; i++) { addMark(d, mk(100 + i), def); pages[mk(100 + i)] = i; }
  assert.deepEqual(entries(buildTableParagraphs(d, pages, 5)), [BROWN + '\tpassim']);
});
test('unresolved counts only linked marks when linkedIds is given', () => {
  const r = buildTableParagraphs(brownTwice(), {}, 5, new Set([m1]));
  assert.deepEqual(r.unresolved, [m1]);
});
