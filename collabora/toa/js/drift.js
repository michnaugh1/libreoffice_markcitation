// Drift classification and panel grouping. Pure logic, no dependencies.
import { markIdFromBookmark, TABLE_BOOKMARK, BOOKMARK_PREFIX } from './model.js';
import { orderCategories } from './toa-layout.js';

const COPY_RE = /^TOA_([0-9a-f]{32})(.+)$/s;

export function classifyBookmarks(data, bookmarks, unmarked = []) {
  const linked = [];
  const copies = [];
  const orphans = [];
  const marks = data.citation_marks;
  const defs = data.citation_defs;
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  for (const { name, text, page } of bookmarks) {
    if (!name.startsWith(BOOKMARK_PREFIX) || /^TOA_TABLE\b/.test(name)) continue;
    const markId = markIdFromBookmark(name);
    if (markId !== null) {
      if (has(marks, markId) && has(defs, marks[markId]) && String(text ?? '').trim() !== '') {
        linked.push({ name, markId, defId: marks[markId], text, page });
      } else {
        orphans.push({ name, text, page, markId });
      }
      continue;
    }
    const m = COPY_RE.exec(name);
    if (m) {
      const src = m[1];
      const defId = has(marks, src) && has(defs, marks[src]) ? marks[src] : null;
      copies.push({ name, text, page, sourceMarkId: src, sourceDefId: defId });
    } else {
      orphans.push({ name, text, page, markId: null });
    }
  }

  // A mark whose bookmark still exists (even if emptied, so listed as an orphan) is not stale:
  // the orphan entry represents it, and its Unmark repair also clears the data entry.
  const live = new Set([...linked, ...orphans].map((l) => l.markId).filter((id) => id !== null));
  const stale = Object.entries(marks)
    .filter(([markId]) => !live.has(markId))
    .map(([markId, defId]) => ({ markId, defId }));
  return { linked, copies, orphans, stale, unmarked: Array.isArray(unmarked) ? unmarked : [] };
}

export function driftCount(c) {
  return c.copies.length + c.orphans.length + c.stale.length + (c.unmarked ? c.unmarked.length : 0);
}

const byPage = (a, b) => {
  if (a.page === null && b.page === null) return 0;
  if (a.page === null) return 1;
  if (b.page === null) return -1;
  return a.page - b.page;
};

export function panelGroups(data, linked, filterText) {
  const needle = (filterText || '').trim().toLowerCase();
  const byCat = new Map();
  for (const [defId, def] of Object.entries(data.citation_defs)) {
    const marks = linked
      .filter((l) => l.defId === defId)
      .map(({ name, text, page }) => ({ name, text, page }))
      .sort(byPage);
    if (marks.length === 0) continue;
    if (needle &&
        !def.short_form.toLowerCase().includes(needle) &&
        !def.long_form.toLowerCase().includes(needle)) continue;
    if (!byCat.has(def.category)) byCat.set(def.category, []);
    byCat.get(def.category).push(
      { defId, short_form: def.short_form, long_form: def.long_form, marks });
  }
  return orderCategories(data, byCat.keys()).map((category) => ({
    category,
    defs: byCat.get(category).sort((a, b) => {
      const x = a.short_form.toLowerCase();
      const y = b.short_form.toLowerCase();
      return x < y ? -1 : x > y ? 1 : 0;
    }),
  }));
}

// The one definition whose linked marks' text equals `text` exactly (case-sensitive), else null.
export function matchDefForText(linked, text) {
  const ids = new Set(linked.filter((l) => l.text === text).map((l) => l.defId));
  return ids.size === 1 ? [...ids][0] : null;
}
