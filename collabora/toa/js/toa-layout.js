// Pure table layout: port of the non-UNO half of pythonpath/toa/table.py.
// Produces paragraph specs {kind, text}; formatting is applied elsewhere.
import { allCategories } from './model.js';

export const TITLE = 'TABLE OF AUTHORITIES';
export const PASSIM = 'passim';

export function formatPages(pages, threshold) {
  const uniq = [...new Set(pages)].sort((a, b) => a - b);
  return uniq.length > threshold ? PASSIM : uniq.join(', ');
}

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
// Known categories (in allCategories order) first, then unknown ones in
// code-point order; only categories in `present` (an iterable) are returned.
export function orderCategories(data, present) {
  const set = new Set(present);
  const known = allCategories(data);
  const unknown = [...set].filter((c) => !known.includes(c)).sort(cmp);
  return [...known, ...unknown].filter((c) => set.has(c));
}

const cmpEntry = (a, b) => cmp(a[0], b[0]) || cmp(a[1], b[1]) || cmp(a[2], b[2]);

// linkedIds (optional Set of mark ids present as bookmarks): only those count as `unresolved`;
// stale marks (data without a bookmark) are reported by the drift warning instead.
export function buildTableParagraphs(data, pagesByMarkId, threshold, linkedIds) {
  const groups = new Map(); // category -> Map(short_form -> group)
  const unresolved = [];
  for (const [markId, defId] of Object.entries(data.citation_marks)) {
    const def = data.citation_defs[defId];
    if (!def) continue;
    const page = pagesByMarkId[markId];
    if (page === undefined || page === null) {
      if (!linkedIds || linkedIds.has(markId)) unresolved.push(markId);
      continue;
    }
    if (!groups.has(def.category)) groups.set(def.category, new Map());
    const cat = groups.get(def.category);
    let g = cat.get(def.short_form);
    if (!g) {
      g = { long_form: def.long_form, pages: new Set(), first_page: page };
      cat.set(def.short_form, g);
    }
    g.pages.add(page);
    if (page < g.first_page) {
      g.first_page = page;
      g.long_form = def.long_form;
    }
  }

  if (groups.size === 0) return { paragraphs: [], unresolved };

  const order = orderCategories(data, groups.keys());

  const paragraphs = [
    { kind: 'title', text: TITLE },
    { kind: 'blank', text: '' },
  ];
  order.forEach((category, i) => {
    if (i > 0) paragraphs.push({ kind: 'blank', text: '' });
    paragraphs.push({ kind: 'heading', text: category });
    const rows = [...groups.get(category)].map(([short, g]) =>
      [short.toLowerCase(), g.long_form, formatPages([...g.pages], threshold)]);
    rows.sort(cmpEntry);
    for (const [, longForm, pagesText] of rows) {
      paragraphs.push({ kind: 'entry', text: `${longForm}\t${pagesText}` });
    }
  });
  return { paragraphs, unresolved };
}
