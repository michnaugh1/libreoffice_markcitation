// Pure helpers for the panel; no DOM, runnable under Node.

export function debounce(fn, ms, timers = { set: setTimeout, clear: clearTimeout }) {
  let t = null;
  const wrapped = (...args) => {
    if (t !== null) timers.clear(t);
    t = timers.set(() => { t = null; fn(...args); }, ms);
  };
  wrapped.cancel = () => { if (t !== null) { timers.clear(t); t = null; } };
  return wrapped;
}

// First `max` characters of text with whitespace collapsed; ellipsis when cut.
export function truncate(text, max = 40) {
  const s = String(text ?? '').replace(/\s+/g, ' ').trim();
  const chars = Array.from(s);
  return chars.length > max ? chars.slice(0, max).join('') + '…' : s;
}

export function markLabel(mark) {
  const page = mark.page === null || mark.page === undefined ? '' : `p. ${mark.page}  `;
  return `${page}“${truncate(mark.text, 40)}”`;
}

export function groupCount(group) {
  return group.defs.reduce((n, d) => n + d.marks.length, 0);
}

export function parseErrorStatus(detail) {
  return `TOA data in this document can't be read — nothing will be changed. (${detail})`;
}

// cool.dialog.open resolves {cancelled, value}; return the payload or null when cancelled.
export function unwrapDialogResult(r) {
  if (!r || r.cancelled) return null;
  return r.value === undefined ? null : r.value;
}

// A reuse result {def_id} or a new/edited citation with non-blank fields.
export function validateMarkResult(r) {
  if (!r || typeof r !== 'object') return false;
  if (typeof r.def_id === 'string' && r.def_id) return true;
  const nz = (v) => typeof v === 'string' && v.trim() !== '';
  return nz(r.long_form) && nz(r.short_form) && nz(r.category);
}

// Marks of the same citation that remain linked in the document, excluding this one.
export function otherMarksCount(linked, defId, markName) {
  return linked.filter((l) => l.defId === defId && l.name !== markName).length;
}

export function removeMessage(longForm, others) {
  const note = others > 0
    ? `\n\n(${others} other mark${others === 1 ? '' : 's'} of this citation will remain.)`
    : '';
  return `Remove the citation mark for:\n\n${longForm}\n\nThe text will remain in the document; only the mark will be removed.${note}`;
}

export const WORD_SAVE_HINT = 'Highlights were cleared by a Word save. Tap to restore.';

export function hintVisible(data, highlightOn) {
  return !!data && data.highlights_on === true && highlightOn === false;
}

export function toggleLabel(highlightOn) {
  if (highlightOn === true) return 'Highlights: On';
  if (highlightOn === false) return 'Highlights: Off';
  return 'Highlights';
}

// ---- Build Table helpers ----
export const NO_MARKS_STATUS = 'No citations are marked in this document yet.';
export const NO_PAGES_STATUS = "Couldn't determine page numbers for any citations.";
export const DUPLICATE_TABLE_MESSAGE = 'A Table of Authorities has already been inserted in this document.\n\nBuilding again will insert a SECOND table at the current cursor position.\n\nTo update, delete the old table manually first, then run Build Table again.\n\nContinue anyway and insert a new table?';

export const validThreshold = (n) => Number.isInteger(n) && n >= 1 && n <= 99;

// Strict integer 1-99 from text, else null.
export function parseThreshold(text) {
  const s = String(text ?? '').trim();
  if (!/^\d{1,3}$/.test(s)) return null;
  const n = Number(s);
  return validThreshold(n) ? n : null;
}

export function pagesByMarkId(linked) {
  const out = {};
  for (const l of linked) out[l.markId] = l.page;
  return out;
}

export const driftWarning = (n) => `${n} marked citation${n === 1 ? '' : 's'} won't appear in the table. Fix them under ⚠ Needs attention first, or build anyway?`;
export function builtMessage(n, skipped = 0) {
  const base = `Table inserted (${n} ${n === 1 ? 'entry' : 'entries'})`;
  return skipped > 0 ? `${base} — ${skipped} citation${skipped === 1 ? '' : 's'} skipped (no page number).` : base;
}

// "Most recently STARTED read that completes wins": start() issues a ticket; accept(ticket)
// is true only if no read with a higher ticket has already been applied.
export function createReadGate() {
  let issued = 0;
  let applied = 0;
  return {
    start() { return ++issued; },
    accept(ticket) {
      if (ticket <= applied) return false;
      applied = ticket;
      return true;
    },
  };
}

// Version folder (e.g. "v1a2b3c4") of a page served from /extensions/toa/v<ver>/..., or ''.
export function versionDir(pathname) {
  const m = /\/extensions\/[^/]+\/(v[^/]+)\//.exec(String(pathname || ''));
  return m ? m[1] : '';
}

// Dialog URL as the HOST resolves it (relative to the extension base, /extensions/toa/).
export function dialogUrl(pathname, name) {
  const v = versionDir(pathname);
  return `${v ? v + '/' : ''}dialogs/${name}.html`;
}

// ---- Undo (session-only) ----
export const UNDO_MAX = 20;

// Entries: { label, unoTitle | null, dataBefore (raw TOA_DATA string | null) }.
export function createUndoStack(max = UNDO_MAX) {
  let items = [];
  return {
    push(entry) { items.push(entry); if (items.length > max) items = items.slice(items.length - max); },
    peek() { return items.length ? items[items.length - 1] : null; },
    pop() { return items.pop() || null; },
    clear() { items = []; },
    size() { return items.length; },
  };
}

export function undoButtonState(top, canWrite) {
  return {
    label: top ? `Undo: ${truncate(top.label)}` : 'Undo',
    disabled: !top || !canWrite,
  };
}

export const undoRefusedMessage = (label, reason = 'document') =>
  `Can't undo “${label}”: the ${reason === 'data' ? 'citation data' : 'document'} has changed since then.`;
export const undidMessage = (label) => `Undid “${label}”.`;
export const undoDataFailedMessage = (err, docUndone = true) => docUndone
  ? `The document change was undone, but the citation data couldn't be restored (${err}). Check "Needs attention".`
  : `Couldn't restore the citation data (${err}). Check "Needs attention".`;

// Entry: { label, unoTitle|null, dataBefore, dataAfter, depth|null }. currentDepth/currentTitle may be
// undefined when only the data check is wanted (the remote undoLast re-checks depth+title atomically).
export function canUndo({ entry, currentDepth, currentTitle, currentRaw }) {
  if (!entry) return { ok: false, reason: 'document' };
  if (currentRaw !== entry.dataAfter) return { ok: false, reason: 'data' };
  if (entry.unoTitle && currentDepth !== undefined) {
    if (entry.depth === null || entry.depth === undefined || currentDepth !== entry.depth || currentTitle !== entry.unoTitle) {
      return { ok: false, reason: 'document' };
    }
  }
  return { ok: true };
}

// ---- Cursor poll ----
export const shouldPoll = ({ visible, busy, inFlight }) => !!visible && !busy && !inFlight;

// What to do when a poll read `next` while the panel shows `current`:
// 'none' (same), 'render' (just redraw the row from cached data), 'refresh' (unknown mark: quiet refresh).
export function pollAction({ current, next, linkedNames }) {
  const a = current || null;
  const b = next || null;
  if (a === b) return 'none';
  if (b === null) return 'render';
  return (linkedNames || []).includes(b) ? 'render' : 'refresh';
}

// Cheap content signature of a view-model; renders are skipped while it is unchanged so rows
// never get replaced under the user's finger. Sets are serialized as sorted arrays.
export function viewSignature(model) {
  return JSON.stringify(model, (k, v) => (v instanceof Set ? [...v].sort() : v));
}
