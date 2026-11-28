// Pure helpers for Manage Categories and the drift item list. No DOM; runnable under Node.
import { truncate } from './panel-util.js';

// Add a custom category: trimmed, non-empty, not in defaults or custom (case-sensitive, like desktop).
export function addCategory(defaults, custom, name) {
  const n = String(name ?? '').trim();
  if (n === '') return { ok: false, error: 'Enter a category name.', custom };
  if (defaults.includes(n) || custom.includes(n)) return { ok: false, error: `"${n}" already exists.`, custom };
  return { ok: true, error: null, custom: [...custom, n] };
}

// Normalize a saved list: trim, drop blanks, drop entries equal to a default name, keep the first
// occurrence of duplicates (case-sensitive). Never rejects, so pre-existing duplicates can't block a save.
export function normalizeCategories(defaults, list) {
  const out = [];
  for (const c of Array.isArray(list) ? list : []) {
    const n = String(c ?? '').trim();
    if (n === '' || defaults.includes(n) || out.includes(n)) continue;
    out.push(n);
  }
  return out;
}

export function removeCategory(custom, index) {
  if (!Number.isInteger(index) || index < 0 || index >= custom.length) return custom;
  return custom.filter((_, i) => i !== index);
}

// dir: -1 up, +1 down. Out-of-range moves return the list unchanged (as a copy).
export function moveCategory(custom, index, dir) {
  const j = index + dir;
  if (!Number.isInteger(index) || index < 0 || index >= custom.length || j < 0 || j >= custom.length) return [...custom];
  const out = [...custom];
  [out[index], out[j]] = [out[j], out[index]];
  return out;
}

// {category: number of citation definitions using it}
export function usageCounts(data) {
  const out = {};
  for (const d of Object.values(data.citation_defs || {})) out[d.category] = (out[d.category] || 0) + 1;
  return out;
}

export function usageNote(n) {
  return n > 0 ? `used by ${n} citation${n === 1 ? '' : 's'}` : '';
}

// Drift item view-models. Each: {key, kind, title, text, fixes:[{id,label,danger}], ref}.
export function driftItems(classified, data) {
  const items = [];
  const show = (t) => `“${truncate(t, 50)}”`;
  for (const c of classified.copies) {
    items.push({ key: `copy:${c.name}`, kind: 'copy', title: 'Copied citation', text: show(c.text), ref: c,
      fixes: [{ id: 'link', label: 'Link' }, { id: 'unmark', label: 'Unmark', danger: true }] });
  }
  for (const o of classified.orphans) {
    items.push({ key: `orphan:${o.name}`, kind: 'orphan', title: 'Unlinked mark', text: show(o.text), ref: o,
      fixes: [{ id: 'markas', label: 'Mark as…' }, { id: 'unmark', label: 'Unmark', danger: true }] });
  }
  for (const s of classified.stale) {
    const def = data.citation_defs[s.defId];
    items.push({ key: `stale:${s.markId}`, kind: 'stale', title: 'Mark missing from document',
      text: def ? truncate(def.short_form, 50) : '(unknown citation)', ref: s,
      fixes: [{ id: 'clear', label: 'Clear', danger: true }] });
  }
  for (const u of classified.unmarked || []) {
    const title = 'Highlighted but not in the TOA:';
    const text = `“${truncate(u.text, 50)}”`;
    items.push({ key: `unmarked:${u.paraIndex}:${u.start}`, kind: 'unmarked', title, text, label: `${title} ${text}`, ref: u,
      fixes: [{ id: 'link', label: 'Link' }, { id: 'unmark', label: 'Unmark', danger: true }] });
  }
  return items;
}
