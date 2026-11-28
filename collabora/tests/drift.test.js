import test from 'node:test';
import assert from 'node:assert/strict';
import { emptyData } from '../toa/js/model.js';
import { classifyBookmarks, driftCount, panelGroups, matchDefForText } from '../toa/js/drift.js';

const A = 'a'.repeat(32);
const B = 'b'.repeat(32);
const D1 = 'd1'.repeat(16);
const D2 = 'd2'.repeat(16);

function sample() {
  const d = emptyData();
  d.citation_defs[D1] = { long_form: 'Brown v. Board of Education, 347 U.S. 483 (1954)', short_form: 'Brown', category: 'Cases' };
  d.citation_marks[A] = D1;
  return d;
}

test('linked mark is classified', () => {
  const r = classifyBookmarks(sample(), [{ name: `TOA_${A}`, text: 'Brown', page: 3 }]);
  assert.deepEqual(r.linked, [{ name: `TOA_${A}`, markId: A, defId: D1, text: 'Brown', page: 3 }]);
  assert.deepEqual(r.copies, []);
  assert.deepEqual(r.orphans, []);
  assert.deepEqual(r.stale, []);
});

test('TOA_TABLE is ignored', () => {
  const r = classifyBookmarks(sample(), [
    { name: 'TOA_TABLE', text: 'x', page: 1 },
    { name: 'Other', text: 'y', page: 1 },
    { name: `TOA_${A}`, text: 'Brown', page: 2 },
  ]);
  assert.equal(r.linked.length, 1);
  assert.deepEqual(r.orphans, []);
  assert.deepEqual(r.copies, []);
});

test('space copy is flagged with source def', () => {
  const r = classifyBookmarks(sample(), [
    { name: `TOA_${A}`, text: 'Brown', page: 2 },
    { name: `TOA_${A} Copy 1`, text: 'Brown', page: null },
  ]);
  assert.deepEqual(r.copies, [
    { name: `TOA_${A} Copy 1`, text: 'Brown', page: null, sourceMarkId: A, sourceDefId: D1 },
  ]);
  assert.deepEqual(r.stale, []);
});

test('underscore copy from docx is flagged', () => {
  const r = classifyBookmarks(sample(), [{ name: `TOA_${B}_Copy_1`, text: 'z', page: 4 }]);
  assert.deepEqual(r.copies, [
    { name: `TOA_${B}_Copy_1`, text: 'z', page: 4, sourceMarkId: B, sourceDefId: null },
  ]);
});

test('exact name not in data is orphan', () => {
  const r = classifyBookmarks(sample(), [
    { name: `TOA_${B}`, text: 'q', page: 5 },
    { name: 'TOA_junk', text: 'w', page: 6 },
  ]);
  assert.deepEqual(r.orphans, [
    { name: `TOA_${B}`, text: 'q', page: 5, markId: B },
    { name: 'TOA_junk', text: 'w', page: 6, markId: null },
  ]);
});

test('mark whose def is missing is orphan with markId', () => {
  const d = sample();
  d.citation_marks[B] = D2;
  const r = classifyBookmarks(d, [{ name: `TOA_${B}`, text: 'q', page: 1 }]);
  assert.deepEqual(r.orphans, [{ name: `TOA_${B}`, text: 'q', page: 1, markId: B }]);
  assert.deepEqual(r.linked, []);
});

test('deleted text leaves stale entry', () => {
  const r = classifyBookmarks(sample(), []);
  assert.deepEqual(r.stale, [{ markId: A, defId: D1 }]);
});

test('TOA_TABLE Copy 1 is ignored and collapsed bookmark is flagged as orphan', () => {
  const r = classifyBookmarks(sample(), [
    { name: 'TOA_TABLE Copy 1', text: 'TABLE OF AUTHORITIES', page: 1 },
    { name: `TOA_${A}`, text: '   ', page: 2 },
  ]);
  assert.deepEqual(r.linked, []);
  assert.equal(r.orphans.length, 1);
  assert.equal(r.orphans[0].markId, A);
  assert.equal(r.stale.some((s) => s.markId === A), false); // not double-counted as stale
});

test('driftCount sums all three', () => {
  const r = classifyBookmarks(sample(), [
    { name: `TOA_${A} Copy 1`, text: 'a', page: 1 },
    { name: `TOA_${B}`, text: 'b', page: 1 },
  ]);
  assert.equal(r.copies.length, 1);
  assert.equal(r.orphans.length, 1);
  assert.equal(r.stale.length, 1);
  assert.equal(driftCount(r), 3);
});

test('panelGroups orders categories and filters case-insensitively', () => {
  const d = emptyData();
  d.custom_categories = ['Zeta'];
  d.citation_defs.s1 = { long_form: 'Title VII', short_form: 'Title VII', category: 'Statutes' };
  d.citation_defs.c1 = { long_form: 'Smith v. Jones', short_form: 'smith', category: 'Cases' };
  d.citation_defs.c2 = { long_form: 'Adams v. Baker', short_form: 'Adams', category: 'Cases' };
  d.citation_defs.u1 = { long_form: 'Weird', short_form: 'Weird', category: 'Mystery' };
  d.citation_defs.z1 = { long_form: 'Zed', short_form: 'Zed', category: 'Zeta' };
  d.citation_defs.e1 = { long_form: 'Empty', short_form: 'Empty', category: 'Rules' };
  const linked = [
    { name: 'n1', markId: 'm1', defId: 's1', text: 't', page: 1 },
    { name: 'n2', markId: 'm2', defId: 'c1', text: 't', page: null },
    { name: 'n3', markId: 'm3', defId: 'c1', text: 't', page: 2 },
    { name: 'n4', markId: 'm4', defId: 'c2', text: 't', page: 9 },
    { name: 'n5', markId: 'm5', defId: 'u1', text: 't', page: 1 },
    { name: 'n6', markId: 'm6', defId: 'z1', text: 't', page: 1 },
  ];
  const all = panelGroups(d, linked, '');
  assert.deepEqual(all, [
    { category: 'Cases', defs: [
      { defId: 'c2', short_form: 'Adams', long_form: 'Adams v. Baker', marks: [{ name: 'n4', text: 't', page: 9 }] },
      { defId: 'c1', short_form: 'smith', long_form: 'Smith v. Jones', marks: [
        { name: 'n3', text: 't', page: 2 }, { name: 'n2', text: 't', page: null }] },
    ] },
    { category: 'Statutes', defs: [
      { defId: 's1', short_form: 'Title VII', long_form: 'Title VII', marks: [{ name: 'n1', text: 't', page: 1 }] },
    ] },
    { category: 'Zeta', defs: [
      { defId: 'z1', short_form: 'Zed', long_form: 'Zed', marks: [{ name: 'n6', text: 't', page: 1 }] },
    ] },
    { category: 'Mystery', defs: [
      { defId: 'u1', short_form: 'Weird', long_form: 'Weird', marks: [{ name: 'n5', text: 't', page: 1 }] },
    ] },
  ]);
  assert.deepEqual(panelGroups(d, linked, '   '), all);
  const f = panelGroups(d, linked, '  JONES ');
  assert.deepEqual(f.map((g) => [g.category, g.defs.map((x) => x.defId)]), [['Cases', ['c1']]]);
  const g = panelGroups(d, linked, 'ADAMS');
  assert.deepEqual(g.map((x) => x.defs.map((y) => y.defId)), [['c2']]);
});

test('unmarked runs are carried through and counted', () => {
  const um = [{ paraIndex: 2, start: 5, length: 7, text: 'Brown v' }];
  const r = classifyBookmarks(sample(), [], um);
  assert.deepEqual(r.unmarked, um);
  assert.equal(driftCount({ ...r, stale: [], copies: [], orphans: [] }), 1);
  assert.deepEqual(classifyBookmarks(sample(), []).unmarked, []);
});

test('matchDefForText needs exactly one def with exact-text marks', () => {
  const linked = [
    { defId: 'a', text: 'Brown' }, { defId: 'a', text: 'Brown' },
    { defId: 'b', text: 'brown' }, { defId: 'c', text: 'Brown' },
  ];
  assert.equal(matchDefForText(linked, 'brown'), 'b');
  assert.equal(matchDefForText(linked, 'Brown'), null); // a and c both match
  assert.equal(matchDefForText(linked, 'Nope'), null);
});
