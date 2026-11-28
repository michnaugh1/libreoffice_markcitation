// TOA data model: port of pythonpath/toa/data.py (schema v2).
// Pure ES module, no dependencies, no Node-only APIs.

export const PROP_KEY = 'TOA_DATA';
export const PROP_REMOVEABLE = 128;
export const BOOKMARK_PREFIX = 'TOA_';
export const TABLE_BOOKMARK = 'TOA_TABLE';
export const DEFAULT_PASSIM_THRESHOLD = 5;
export const DEFAULT_CATEGORIES = [
  'Cases',
  'Constitutional Provisions',
  'Statutes',
  'Regulations',
  'Rules',
  'Other Authorities',
];

export function emptyData() {
  return {
    citation_defs: {},
    citation_marks: {},
    custom_categories: [],
    highlights_on: true,
    passim_threshold: DEFAULT_PASSIM_THRESHOLD,
  };
}

// randomUUID exists only in secure contexts; fall back to getRandomValues.
export function newIdWith(c) {
  if (typeof c.randomUUID === 'function') return c.randomUUID().replace(/-/g, '');
  const bytes = c.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function newId() {
  return newIdWith(globalThis.crypto);
}

function migrateV1(data) {
  const old = data.citations;
  delete data.citations;
  const defs = {};
  const marks = {};
  const sigToDef = new Map();
  // Sorted by markId so the first id of each group (the def id) matches desktop data.py.
  const entries = Object.entries(old && typeof old === 'object' ? old : {})
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  for (const [markId, info] of entries) {
    const i = info || {};
    const sig = [i.long_form ?? '', i.short_form ?? '', i.category ?? ''];
    const key = JSON.stringify(sig);
    if (!sigToDef.has(key)) {
      // Deterministic: the group's first markId (32-hex, unique) so repeated parses agree.
      const defId = markId;
      sigToDef.set(key, defId);
      defs[defId] = { long_form: sig[0], short_form: sig[1], category: sig[2] };
    }
    marks[markId] = sigToDef.get(key);
  }
  data.citation_defs = defs;
  data.citation_marks = marks;
}

// Unlike desktop load(), parse failures are reported via `error` so callers
// can refuse to overwrite a damaged TOA_DATA. Data is still a usable empty set.
export function parseToaData(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return { data: emptyData(), error: null };
  }
  let data;
  try {
    data = JSON.parse(raw);
  } catch (e) {
    return { data: emptyData(), error: `TOA_DATA is not valid JSON: ${e.message}` };
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    return { data: emptyData(), error: 'TOA_DATA is not a JSON object' };
  }
  const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  if ('citations' in data) {
    if (!isPlain(data.citations)) {
      return { data: emptyData(), error: 'TOA_DATA v1 citations is not an object' };
    }
    migrateV1(data);
  }
  const defaults = emptyData();
  for (const key of Object.keys(defaults)) {
    if (!(key in data)) data[key] = defaults[key];
  }
  if (!isPlain(data.citation_defs)) {
    return { data: emptyData(), error: 'TOA_DATA citation_defs is not an object' };
  }
  for (const [defId, def] of Object.entries(data.citation_defs)) {
    if (!isPlain(def) || typeof def.long_form !== 'string' ||
        typeof def.short_form !== 'string' || typeof def.category !== 'string') {
      return { data: emptyData(), error: `TOA_DATA citation_defs[${defId}] is invalid` };
    }
  }
  if (!isPlain(data.citation_marks)) {
    return { data: emptyData(), error: 'TOA_DATA citation_marks is not an object' };
  }
  for (const [markId, defId] of Object.entries(data.citation_marks)) {
    if (typeof defId !== 'string') {
      return { data: emptyData(), error: `TOA_DATA citation_marks[${markId}] is not a string` };
    }
  }
  if (!Array.isArray(data.custom_categories) || !data.custom_categories.every((c) => typeof c === 'string')) {
    return { data: emptyData(), error: 'TOA_DATA custom_categories is not a list of strings' };
  }
  return { data, error: null };
}

export function serializeToaData(data) {
  return JSON.stringify(data);
}

export function bookmarkName(markId) {
  return BOOKMARK_PREFIX + markId;
}

export function markIdFromBookmark(name) {
  const m = /^TOA_([0-9a-f]{32})$/.exec(name);
  return m ? m[1] : null;
}

export function allCategories(data) {
  return [...DEFAULT_CATEGORIES, ...(data.custom_categories || [])];
}

export function newDef(data, { long_form, short_form, category }) {
  const defId = newId();
  data.citation_defs[defId] = { long_form, short_form, category };
  return defId;
}

export function editDef(data, defId, fields) {
  const d = data.citation_defs[defId];
  if (!d) return;
  for (const k of ['long_form', 'short_form', 'category']) {
    if (k in fields) d[k] = fields[k];
  }
}

export function addMark(data, markId, defId) {
  data.citation_marks[markId] = defId;
}

export function removeMark(data, markId) {
  const defId = data.citation_marks[markId];
  if (defId === undefined) return;
  delete data.citation_marks[markId];
  if (!Object.values(data.citation_marks).includes(defId)) {
    delete data.citation_defs[defId];
  }
}

export function marksForDef(data, defId) {
  return Object.entries(data.citation_marks)
    .filter(([, d]) => d === defId)
    .map(([m]) => m);
}
