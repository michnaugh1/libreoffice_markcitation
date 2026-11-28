// Persistent TOA panel: state, refresh cycle, wiring. Later tasks add command handlers here.
import { readState, jumpToMark, markSelection, removeMarkBookmark, renameBookmark, markRange, clearRangeStyle, writeData, removeDataProperty, setHighlight, insertTable, undoLast, undoDepth, readCursorMark } from './uno-ops.js';
import { buildTableParagraphs } from './toa-layout.js';
import { parseToaData, serializeToaData, DEFAULT_PASSIM_THRESHOLD, newId, bookmarkName, newDef, editDef, addMark, removeMark, allCategories } from './model.js';
import { openDialog } from './dialog-io.js';
import { classifyBookmarks, driftCount, panelGroups, matchDefForText } from './drift.js';
import { debounce, parseErrorStatus, truncate, unwrapDialogResult, validateMarkResult, otherMarksCount, removeMessage, hintVisible, toggleLabel, createReadGate, viewSignature, WORD_SAVE_HINT, parseThreshold, pagesByMarkId, driftWarning, builtMessage, DUPLICATE_TABLE_MESSAGE, NO_MARKS_STATUS, NO_PAGES_STATUS, createUndoStack, undoButtonState, undoRefusedMessage, undidMessage, undoDataFailedMessage, canUndo, shouldPoll, pollAction } from './panel-util.js';
import { renderList, renderAttention, renderCursor as renderCursorRaw } from './panel-view.js';

// Skip DOM replacement when the view-model signature is unchanged.
const lastSig = { list: null, attention: null, cursor: null };
function renderCursor(row, label, text) {
  const sig = viewSignature(text);
  if (sig === lastSig.cursor) return;
  lastSig.cursor = sig;
  renderCursorRaw(row, label, text);
}
import { normalizeCategories, usageCounts, driftItems } from './categories.js';
import { DEFAULT_CATEGORIES, emptyData } from './model.js';

export const state = { data: null, parseError: null, classified: null, readState: null, cursorMarkName: null };
const readGate = createReadGate(); // orders every read that may set the cursor mark name
const ui = { filter: '', openCats: new Set(), seenCats: new Set(), openDefs: new Set(), attOpen: false };
const $ = (id) => document.getElementById(id);

export const canWrite = () => state.data !== null && !state.parseError;

export function setStatus(text, kind = 'info') {
  const s = $('status');
  s.textContent = text;
  s.className = kind === 'error' ? 'error' : '';
}

// Buttons whose handlers arrive in later tasks; all are mutating, so gate on canWrite().
const MUTATING = ['btn-mark', 'btn-build', 'btn-hl', 'btn-cats', 'btn-edit', 'btn-remove'];
const WIRED = ['btn-mark', 'btn-build', 'btn-edit', 'btn-hl', 'btn-remove', 'btn-cats'];
const undoStack = createUndoStack();
function renderUndo() {
  const st = undoButtonState(undoStack.peek(), canWrite());
  $('btn-undo').textContent = st.label;
  $('btn-undo').disabled = st.disabled;
}
// Push only after an action fully succeeded. dataBefore is the raw TOA_DATA read just before it.
// Also records the raw data now in the document (dataAfter) and the UNO undo depth, so undo can
// refuse if either changed since (e.g. toolbar undo, user edits). If they can't be read, the stack
// is cleared rather than trusted.
async function pushUndo(label, unoTitle, dataBefore) {
  try {
    const dataAfter = await rawNow();
    const depth = unoTitle ? await undoDepth() : null;
    undoStack.push({ label, unoTitle, dataBefore: dataBefore === undefined ? null : dataBefore, dataAfter, depth });
  } catch (e) { undoStack.clear(); }
  renderUndo();
}
const rawNow = async () => (await readState({ withPages: false })).toaDataRaw;

function syncButtons() {
  renderUndo();
  for (const id of MUTATING) $(id).disabled = !(WIRED.includes(id) && canWrite());
  $('hint').disabled = !canWrite();
}

function renderHighlights() {
  $('btn-hl').textContent = toggleLabel(state.readState ? state.readState.highlightOn : null);
  const show = !state.parseError && hintVisible(state.data, state.readState && state.readState.highlightOn);
  $('hint').hidden = !show;
  $('hint').textContent = show ? WORD_SAVE_HINT : '';
}

function cursorText() {
  const name = state.cursorMarkName;
  if (!name || !state.classified) return '';
  const hit = state.classified.linked.find((l) => l.name === name);
  if (!hit) return '';
  const def = state.data.citation_defs[hit.defId];
  return def ? truncate(def.short_form, 40) : '';
}

function render() {
  if (state.parseError) {
    $('list').replaceChildren();
    lastSig.list = null;
    lastSig.attention = null;
    renderAttention($('attention'), [], false, handlers);
    renderCursor($('cursor-row'), $('cursor-label'), '');
    renderHighlights();
    setStatus(parseErrorStatus(state.parseError), 'error');
    syncButtons();
    return;
  }
  const groups = panelGroups(state.data, state.classified.linked, ui.filter);
  for (const g of groups) {
    if (!ui.seenCats.has(g.category)) {
      ui.seenCats.add(g.category);
      ui.openCats.add(g.category); // new categories start expanded
    }
  }
  const filtering = ui.filter.trim() !== '';
  const listUi = filtering ? { filtering, openCats: new Set(groups.map((g) => g.category)), openDefs: new Set(groups.flatMap((g) => g.defs.map((d) => d.defId))) } : { ...ui, filtering };
  const listSig = viewSignature({ filtering, groups, openCats: listUi.openCats, openDefs: listUi.openDefs });
  if (listSig !== lastSig.list) { lastSig.list = listSig; renderList($('list'), groups, listUi, handlers); }
  const att = driftItems(state.classified, state.data);
  const attSig = viewSignature({ att, open: ui.attOpen });
  if (attSig !== lastSig.attention) { lastSig.attention = attSig; renderAttention($('attention'), att, ui.attOpen, handlers); }
  renderCursor($('cursor-row'), $('cursor-label'), cursorText());
  renderHighlights();
  syncButtons();
}

// Pages are only computed on demand (it moves the view cursor); reuse the last known
// value for a bookmark when a cheap refresh returns none.
const pageCache = new Map();
function mergePages(rs, withPages) {
  const liveNames = new Set(rs.bookmarks.map((b) => b.name));
  for (const k of pageCache.keys()) {
    if (!liveNames.has(k)) pageCache.delete(k);
  }
  for (const b of rs.bookmarks) {
    if (withPages) pageCache.set(b.name, b.page);
    else if ((b.page === null || b.page === undefined) && pageCache.has(b.name)) b.page = pageCache.get(b.name);
  }
}

let seq = 0;
let onFirstRead = null; // run once after the first successful read, whenever that happens
let lastScanAt = 0;
let lastUnmarked = [];
let withPagesInFlight = 0;
const SCAN_EVERY_MS = 5000;
export async function refresh({ withPages = false, quiet = false } = {}) {
  const mine = ++seq;
  const ticket = readGate.start();
  if (!quiet) renderCursor($('cursor-row'), $('cursor-label'), ''); // never show a stale label while reading
  let rs;
  let scan = false;
  if (withPages) withPagesInFlight += 1;
  try {
    // Full refreshes always scan for unmarked styled text; quiet (selection-driven) ones at most every 5 s.
    scan = !quiet || Date.now() - lastScanAt > SCAN_EVERY_MS;
    rs = await readState({ withPages, scan });
  } catch (e) {
    if (mine !== seq) return;
    if (quiet) {
      if (readGate.accept(ticket)) { state.cursorMarkName = null; renderCursor($('cursor-row'), $('cursor-label'), ''); }
    } else setStatus(`Could not read the document: ${e && e.message ? e.message : e}`, 'error');
    return false;
  } finally {
    if (withPages) withPagesInFlight -= 1;
  }
  if (withPages) mergePages(rs, true); // preserve page lookup even if a non-withPages read superseded seq
  if (mine !== seq) return; // a newer refresh superseded this one
  if (!withPages) mergePages(rs, false);
  try {
    if (Array.isArray(rs.unmarked)) { lastUnmarked = rs.unmarked; lastScanAt = Date.now(); } else rs.unmarked = lastUnmarked;
    const { data, error } = parseToaData(rs.toaDataRaw);
    state.readState = rs;
    if (readGate.accept(ticket)) state.cursorMarkName = rs.cursorMarkName || null;
    state.parseError = error;
    state.data = error ? null : data;
    state.classified = error ? null : classifyBookmarks(data, rs.bookmarks, rs.unmarked);
    if (!quiet && !error && $('status').className === 'error') setStatus('');
    render();
    if (onFirstRead) { const f = onFirstRead; onFirstRead = null; f(); }
    return true;
  } catch (e) {
    if (!quiet) setStatus(`Could not process document state: ${errText(e)}`, 'error');
    return false;
  }
}

const errText = (e) => (e && e.message ? e.message : String(e));

// Fresh, parsed state straight from the document (never the cached panel state).
async function freshData(scan = false) {
  const rs = await readState({ withPages: false, scan });
  const { data, error } = parseToaData(rs.toaDataRaw);
  return { rs, data, error };
}

let busy = false;
async function guarded(fn) {
  if (busy) return;
  if (!canWrite()) {
    if (state.data === null && !state.parseError) { // never read the document yet: not damage
      setStatus("Couldn't read the document yet — retrying…", 'error');
      refresh().then((ok) => { if (ok === true && canWrite()) setStatus(''); });
    } else setStatus('Citation data is damaged; fix TOA_DATA before editing.', 'error');
    return;
  }
  busy = true;
  try { await fn(); } catch (e) { setStatus(`Failed: ${errText(e)}`, 'error'); } finally { busy = false; }
}

async function undoTop() {
  const top = undoStack.peek();
  if (!top) return;
  const refuse = (reason) => { undoStack.clear(); renderUndo(); setStatus(undoRefusedMessage(top.label, reason), 'error'); };
  // Data check first, before touching the document.
  const chk = canUndo({ entry: top, currentRaw: await rawNow() });
  if (!chk.ok) { refuse(chk.reason); return; }
  if (top.unoTitle) {
    const r = await undoLast(top.unoTitle, top.depth);
    if (!r || !r.ok) { refuse('document'); return; }
  }
  try {
    if (top.dataBefore === null) await removeDataProperty();
    else await writeData(top.dataBefore);
  } catch (e) {
    undoStack.clear();
    await refresh();
    setStatus(undoDataFailedMessage(errText(e), !!top.unoTitle), 'error');
    return;
  }
  undoStack.pop();
  await refresh();
  setStatus(undidMessage(top.label));
}

async function runDialog(input, size, name = 'mark') {
  try {
    return unwrapDialogResult(await openDialog(name, input, size));
  } catch (e) {
    setStatus(`Could not open the dialog: ${errText(e)}`, 'error');
    return null;
  }
}

async function markCitation() {
  const { rs, data, error } = await freshData();
  if (error) { setStatus(parseErrorStatus(error), 'error'); return; }
  if (rs.cursorMarkName) {
    setStatus('Selection is already inside a marked citation — use Edit Citation or Remove instead.', 'error');
    return;
  }
  const rawSelectedText = rs.selectionText || '';
  if (rawSelectedText.trim() === '') { setStatus('Select the full citation text first.', 'error'); return; }
  const selectedText = rawSelectedText.replace(/\s+/g, ' ').trim();
  const defs = Object.entries(data.citation_defs).map(([defId, d]) => ({ defId, ...d }));
  const res = await runDialog({ mode: 'mark', selectedText, categories: allCategories(data), defs },
    { title: 'Mark Citation', width: 420, height: 380 });
  if (!res) return; // cancelled: nothing was inserted
  if (!validateMarkResult(res)) { setStatus('Invalid citation fields; nothing was marked.', 'error'); return; }
  const cur = await readState({ withPages: false });
  if ((cur.selectionText || '') !== rawSelectedText) {
    setStatus('Selection changed while the dialog was open — nothing was marked.', 'error');
    return;
  }
  const name = bookmarkName(newId());
  const m = await markSelection(name);
  if (!m.ok) {
    if (m.reason === 'no-selection') setStatus('Select the full citation text first.', 'error');
    else if (m.reason === 'insert-failed') setStatus("Couldn't mark here — citations can't be marked inside headers, footers or text boxes.", 'error');
    else setStatus(`Could not mark: ${m.reason || 'unknown'}${m.detail ? ` (${m.detail})` : ''}`, 'error');
    return;
  }
  const rollback = async () => { try { await removeMarkBookmark(name); } catch (e) { /* best effort */ } };
  let label;
  let before;
  try {
    const f = await freshData();
    if (f.error) { await rollback(); setStatus(parseErrorStatus(f.error), 'error'); return; }
    before = f.rs.toaDataRaw;
    let defId = res.def_id;
    if (defId) {
      if (!f.data.citation_defs[defId]) { await rollback(); setStatus('That citation no longer exists; nothing was marked.', 'error'); return; }
    } else {
      defId = newDef(f.data, res);
    }
    addMark(f.data, name.slice('TOA_'.length), defId);
    label = f.data.citation_defs[defId].short_form;
    await writeData(serializeToaData(f.data));
  } catch (e) {
    await rollback();
    setStatus(`Could not save the citation: ${errText(e)}`, 'error');
    return;
  }
  await pushUndo(`Mark “${truncate(label, 30)}”`, 'Mark Citation', before);
  await refresh();
  setStatus(`Marked "${label}"`);
}

async function editCitation(defId) {
  const { data, error } = await freshData();
  if (error) { setStatus(parseErrorStatus(error), 'error'); return; }
  const def = data.citation_defs[defId];
  if (!def) { setStatus('That citation no longer exists.', 'error'); return; }
  const res = await runDialog({ mode: 'edit', selectedText: def.long_form, categories: allCategories(data),
    initial: { long_form: def.long_form, short_form: def.short_form, category: def.category } },
    { title: 'Edit Citation', width: 420, height: 380 });
  if (!res || res.def_id) return;
  if (!validateMarkResult(res)) { setStatus('Invalid citation fields; nothing was changed.', 'error'); return; }
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  if (!f.data.citation_defs[defId]) { setStatus('That citation no longer exists.', 'error'); return; }
  editDef(f.data, defId, res);
  await writeData(serializeToaData(f.data));
  await pushUndo(`Edit “${truncate(res.short_form, 30)}”`, null, f.rs.toaDataRaw);
  await refresh();
  setStatus(`Updated "${res.short_form}"`);
}

async function removeCitation(markName) {
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  const linked = classifyBookmarks(f.data, f.rs.bookmarks).linked;
  const hit = linked.find((l) => l.name === markName);
  if (!hit) { setStatus('That mark is no longer a linked citation mark.', 'error'); return; }
  const longForm = f.data.citation_defs[hit.defId].long_form;
  const ok = await runDialog({ title: 'Remove Citation', okLabel: 'Remove',
    message: removeMessage(longForm, otherMarksCount(linked, hit.defId, markName)) },
    { title: 'Remove Citation', width: 380, height: 300 }, 'confirm');
  if (ok !== true) return;
  const g = await freshData(); // the document may have changed while the dialog was open
  if (g.error) { setStatus(parseErrorStatus(g.error), 'error'); return; }
  const markId = hit.markId;
  if (!Object.prototype.hasOwnProperty.call(g.data.citation_marks, markId)) {
    await refresh(); setStatus('That mark no longer exists.', 'error'); return;
  }
  const removed = await removeMarkBookmark(markName);
  if (!removed) { await refresh(); setStatus('That mark is no longer in the document.', 'error'); return; }
  try {
    removeMark(g.data, markId);
    await writeData(serializeToaData(g.data));
  } catch (e) {
    await refresh();
    setStatus(`The citation mark was removed, but the citation data couldn't be updated (${errText(e)}). Check "Needs attention".`, 'error');
    return;
  }
  await pushUndo('Remove citation mark', 'Remove Citation Mark', g.rs.toaDataRaw);
  await refresh();
  setStatus('Removed the citation mark.');
}

async function toggleHighlights() {
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  const target = f.rs.highlightOn !== true;
  const r = await setHighlight(target);
  if (r === null || r === undefined) { setStatus('No citation marks in this document yet.'); return; }
  const g = await freshData();
  if (g.error) { setStatus(parseErrorStatus(g.error), 'error'); return; }
  g.data.highlights_on = target;
  await writeData(serializeToaData(g.data));
  await pushUndo(target ? 'Highlights on' : 'Highlights off', 'Toggle Citation Highlight', f.rs.toaDataRaw);
  await refresh();
  setStatus(target ? 'Highlights on.' : 'Highlights off.');
}

async function buildTable() {
  const f = await freshData(true);
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  const c = classifyBookmarks(f.data, f.rs.bookmarks, f.rs.unmarked);
  if (c.linked.length === 0) { setStatus(NO_MARKS_STATUS, 'error'); return; }
  const confirmDlg = (title, message, okLabel) => runDialog({ title, message, okLabel },
    { title, width: 380, height: 340 }, 'confirm');
  const drift = driftCount(c);
  if (drift > 0 && (await confirmDlg('Build Table', driftWarning(drift), 'Build anyway')) !== true) return;
  if (f.rs.hasTableSection) {
    if ((await confirmDlg('Update Table of Authorities',
      'A Table of Authorities already exists in this document.\n\nDo you want to update it in-place?', 'Update')) !== true) return;
  } else if (f.rs.hasTableBookmark) {
    if ((await confirmDlg('Table Already Exists', DUPLICATE_TABLE_MESSAGE, 'Insert anyway')) !== true) return;
  }
  const stored = parseThreshold(String(f.data.passim_threshold));
  const opt = await runDialog({ passimThreshold: stored ?? DEFAULT_PASSIM_THRESHOLD },
    { title: 'Build Table of Authorities', width: 380, height: 240 }, 'build');
  if (!opt) return;
  const threshold = parseThreshold(String(opt.passimThreshold));
  if (threshold === null) { setStatus('Invalid passim threshold; nothing was inserted.', 'error'); return; }

  // Re-read everything (with pages) right before writing; this restores the cursor,
  // which is the insertion point.
  const rs = await readState({ withPages: true });
  const { data, error } = parseToaData(rs.toaDataRaw);
  if (error) { setStatus(parseErrorStatus(error), 'error'); return; }
  const linked = classifyBookmarks(data, rs.bookmarks).linked;
  const { paragraphs, unresolved } = buildTableParagraphs(data, pagesByMarkId(linked), threshold, new Set(linked.map((l) => l.markId)));
  if (paragraphs.length === 0) {
    setStatus(unresolved.length ? NO_PAGES_STATUS : NO_MARKS_STATUS, 'error');
    return;
  }
  const beforeRaw = rs.toaDataRaw;
  const r = await insertTable(paragraphs);
  if (!r || !r.ok) {
    await refresh();
    setStatus(`Could not insert the table: ${(r && r.error) || 'unknown error'}`, 'error');
    return;
  }
  const entries = paragraphs.filter((p) => p.kind === 'entry').length;
  if (data.passim_threshold !== threshold) { // same post-insert write/undo entry as the table
    data.passim_threshold = threshold;
    try { await writeData(serializeToaData(data)); } catch (e) {
      await pushUndo('Build table', 'Insert Table of Authorities', beforeRaw);
      await refresh();
      setStatus(`Table inserted, but the passim threshold couldn't be saved (${errText(e)}).`, 'error');
      return;
    }
  }
  await pushUndo('Build table', 'Insert Table of Authorities', beforeRaw);
  await refresh({ withPages: true });
  setStatus(builtMessage(entries, unresolved.length), unresolved.length ? 'error' : 'info');
}

// ---- Manage Categories ----
async function manageCategories() {
  const { data, error } = await freshData();
  if (error) { setStatus(parseErrorStatus(error), 'error'); return; }
  const res = await runDialog({ defaults: DEFAULT_CATEGORIES, custom: data.custom_categories || [], usage: usageCounts(data) },
    { title: 'Manage Categories', width: 420, height: 540 }, 'categories');
  if (!res) return;
  if (!Array.isArray(res)) { setStatus('Invalid category list; nothing was changed.', 'error'); return; }
  const custom = normalizeCategories(DEFAULT_CATEGORIES, res);
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return; }
  f.data.custom_categories = custom;
  await writeData(serializeToaData(f.data));
  await pushUndo('Categories', null, f.rs.toaDataRaw);
  await refresh();
  setStatus('Categories saved.');
}

// ---- Drift repair ----
const NO_LONGER = 'That item no longer needs attention.';
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

async function findDrift(kind, key) {
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return null; }
  const c = classifyBookmarks(f.data, f.rs.bookmarks);
  const item = kind === 'stale' ? c.stale.find((s) => s.markId === key)
    : (kind === 'copy' ? c.copies : c.orphans).find((x) => x.name === key);
  if (!item) { await refresh(); setStatus(NO_LONGER); return null; }
  return { data: f.data, item, raw: f.rs.toaDataRaw };
}

const pickDef = (data, text, title) => runDialog(
  { mode: 'mark', selectedText: text, purpose: 'link', linkText: text, categories: allCategories(data),
    defs: Object.entries(data.citation_defs).map(([defId, d]) => ({ defId, ...d })) },
  { title, width: 420, height: 380 });

// Rename (when needed) then attach markId to the chosen/new definition in freshly read data.
async function attachMark({ name, markId, renameFirst, res }) {
  let id = markId;
  if (renameFirst) {
    id = newId();
    const r = await renameBookmark(name, bookmarkName(id));
    if (!r || !r.ok) { setStatus('Could not relink the mark in the document.', 'error'); return false; }
  }
  try {
    const g = await freshData();
    if (g.error) throw new Error(g.error);
    let defId = res.def_id;
    if (defId) {
      if (!has(g.data.citation_defs, defId)) throw new Error('that citation no longer exists');
    } else {
      defId = newDef(g.data, res);
    }
    addMark(g.data, id, defId);
    await writeData(serializeToaData(g.data));
    await pushUndo(`Link “${truncate(g.data.citation_defs[defId].short_form, 30)}”`, renameFirst ? 'Rename Citation Mark' : null, g.rs.toaDataRaw);
    await refresh();
    setStatus(`Linked to "${g.data.citation_defs[defId].short_form}".`);
    return true;
  } catch (e) {
    await refresh();
    setStatus(`The mark ${renameFirst ? 'was relinked but ' : 'is unchanged, but '}the citation data couldn't be saved (${errText(e)}). It will show as an unlinked mark.`, 'error');
    return false;
  }
}

async function fixDrift(item, fixId) {
  if (item.kind === 'unmarked') { await fixUnmarked(item, fixId); return; }
  const found = await findDrift(item.kind, item.kind === 'stale' ? item.ref.markId : item.ref.name);
  if (!found) return;
  const { data, item: cur } = found;
  const confirmDlg = (title, message, okLabel) => runDialog({ title, message, okLabel },
    { title, width: 380, height: 300 }, 'confirm');

  if (item.kind === 'copy' && fixId === 'link') {
    if (cur.sourceDefId) {
      await attachMark({ name: cur.name, renameFirst: true, res: { def_id: cur.sourceDefId } });
      return;
    }
    const res = await pickDef(data, cur.text, 'Link Copied Citation');
    if (!res) return;
    if (!validateMarkResult(res)) { setStatus('Invalid citation fields; nothing was changed.', 'error'); return; }
    if (!(await findDrift('copy', cur.name))) return;
    await attachMark({ name: cur.name, renameFirst: true, res });
  } else if (item.kind === 'orphan' && fixId === 'markas') {
    const res = await pickDef(data, cur.text, 'Mark as…');
    if (!res) return;
    if (!validateMarkResult(res)) { setStatus('Invalid citation fields; nothing was changed.', 'error'); return; }
    if (!(await findDrift('orphan', cur.name))) return;
    await attachMark({ name: cur.name, markId: cur.markId, renameFirst: cur.markId === null, res });
  } else if (fixId === 'unmark') {
    if ((await confirmDlg('Unmark', `Remove this citation mark?\n\n“${truncate(cur.text, 80)}”\n\nThe text stays in the document; only the mark is removed.`, 'Unmark')) !== true) return;
    const again = await findDrift(item.kind, cur.name);
    if (!again) return;
    const removed = await removeMarkBookmark(cur.name);
    if (!removed) { await refresh(); setStatus('That mark is no longer in the document.', 'error'); return; }
    if (cur.markId && has(again.data.citation_marks, cur.markId)) { // dangling data entry for this id
      try { removeMark(again.data, cur.markId); await writeData(serializeToaData(again.data)); } catch (e) {
        await refresh(); setStatus(`Mark removed, but the data couldn't be updated (${errText(e)}).`, 'error'); return;
      }
    }
    await pushUndo('Unmark', 'Remove Citation Mark', again.raw);
    await refresh();
    setStatus('Removed the mark.');
  } else if (item.kind === 'stale' && fixId === 'clear') {
    const def = data.citation_defs[cur.defId];
    if ((await confirmDlg('Clear', `Clear the record of a mark that is no longer in the document?\n\n${def ? def.short_form : '(unknown citation)'}`, 'Clear')) !== true) return;
    const again = await findDrift('stale', cur.markId);
    if (!again) return;
    removeMark(again.data, cur.markId);
    await writeData(serializeToaData(again.data));
    await pushUndo('Clear record', null, again.raw);
    await refresh();
    setStatus('Cleared.');
  }
}

// Unmarked (styled but no bookmark) runs: re-scan right before acting and re-find by paragraph + text.
async function findUnmarked(ref) {
  const f = await freshData(true);
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return null; }
  const c = classifyBookmarks(f.data, f.rs.bookmarks, f.rs.unmarked);
  const same = c.unmarked.filter((u) => u.paraIndex === ref.paraIndex && u.text === ref.text);
  const run = same.find((u) => u.start === ref.start) || same[0];
  if (!run) { await refresh(); setStatus(NO_LONGER); return null; }
  return { data: f.data, run, raw: f.rs.toaDataRaw, linked: c.linked };
}

async function fixUnmarked(item, fixId) {
  const found = await findUnmarked(item.ref);
  if (!found) return;
  const { data, run, linked } = found;
  const movedMsg = 'The text moved while working; nothing was changed. Try again.';
  if (fixId === 'link') {
    const pre = matchDefForText(linked, run.text);
    const res = await runDialog({ mode: 'mark', selectedText: run.text, purpose: 'link', linkText: run.text, categories: allCategories(data), preselectDefId: pre,
      defs: Object.entries(data.citation_defs).map(([defId, d]) => ({ defId, ...d })) },
      { title: 'Link Highlighted Text', width: 420, height: 380 });
    if (!res) return;
    if (!validateMarkResult(res)) { setStatus('Invalid citation fields; nothing was changed.', 'error'); return; }
    const again = await findUnmarked(item.ref);
    if (!again) return;
    const r = again.run;
    const id = newId();
    const before = again.raw;
    const m = await markRange(r.paraIndex, r.start, r.length, r.text, bookmarkName(id));
    if (!m || !m.ok) {
      await refresh();
      setStatus(m && m.reason === 'moved' ? movedMsg : `Could not mark: ${(m && (m.detail || m.reason)) || 'unknown'}`, 'error');
      return;
    }
    try {
      const g = await freshData();
      if (g.error) throw new Error(g.error);
      let defId = res.def_id;
      if (defId) {
        if (!has(g.data.citation_defs, defId)) throw new Error('that citation no longer exists');
      } else defId = newDef(g.data, res);
      addMark(g.data, id, defId);
      await writeData(serializeToaData(g.data));
      await pushUndo(`Link “${truncate(g.data.citation_defs[defId].short_form, 30)}”`, 'Mark Citation', before);
      await refresh();
      setStatus(`Linked to "${g.data.citation_defs[defId].short_form}".`);
    } catch (e) {
      let rolled = false;
      try { rolled = !!(await removeMarkBookmark(bookmarkName(id))); } catch (_) { /* reported below */ }
      await refresh();
      setStatus(rolled
        ? `Couldn't save the citation data (${errText(e)}); the mark was rolled back. Try again.`
        : `The text was marked but the citation data couldn't be saved (${errText(e)}). It will show as an unlinked mark.`, 'error');
    }
  } else if (fixId === 'unmark') {
    const ok = await runDialog({ title: 'Unmark', okLabel: 'Unmark',
      message: `Remove the citation highlight from:\n\n“${truncate(run.text, 80)}”\n\nThe text stays in the document.` },
      { title: 'Unmark', width: 380, height: 300 }, 'confirm');
    if (ok !== true) return;
    const again = await findUnmarked(item.ref);
    if (!again) return;
    const r = again.run;
    const c = await clearRangeStyle(r.paraIndex, r.start, r.length, r.text);
    if (!c || !c.ok) {
      await refresh();
      setStatus(c && c.reason === 'moved' ? movedMsg : `Could not unmark: ${(c && (c.detail || c.reason)) || 'unknown'}`, 'error');
      return;
    }
    await pushUndo('Unmark', 'Remove Citation Mark', again.raw);
    await refresh();
    setStatus('Removed the highlight.');
  }
}

// Fresh read at click time: the linked mark under the cursor right now, or null.
async function cursorLinkedNow() {
  const f = await freshData();
  if (f.error) { setStatus(parseErrorStatus(f.error), 'error'); return undefined; }
  const name = f.rs.cursorMarkName;
  const hit = name && classifyBookmarks(f.data, f.rs.bookmarks).linked.find((l) => l.name === name);
  return hit || null;
}

const handlers = {
  toggleAttention() { ui.attOpen = !ui.attOpen; render(); },
  fix(item, fixId) { return guarded(() => fixDrift(item, fixId)); },
  editDef(defId) { return guarded(() => editCitation(defId)); },
  removeMark(name) { return guarded(() => removeCitation(name)); },
  toggleCat(cat) {
    if (ui.openCats.has(cat)) ui.openCats.delete(cat); else ui.openCats.add(cat);
    render();
  },
  toggleDef(defId) {
    if (ui.openDefs.has(defId)) { ui.openDefs.delete(defId); render(); return; }
    ui.openDefs.add(defId);
    render();
    refresh({ withPages: true }); // re-fetch on every expand so pages are fresh
  },
  async jump(name) {
    if (busy) return;
    try {
      const ok = await jumpToMark(name);
      if (!ok) setStatus('That mark is no longer in the document.', 'error');
    } catch (e) {
      setStatus(`Could not jump: ${e && e.message ? e.message : e}`, 'error');
    }
  },
};

// Fallback for a selection listener that never fires: cheap poll of just the cursor's mark name.
let pollInFlight = false;
async function pollCursor() {
  if (!shouldPoll({ visible: document.visibilityState === 'visible', busy, inFlight: pollInFlight })) return;
  if (state.data === null && !state.parseError) { // initial read never succeeded: keep trying
    pollInFlight = true;
    try { await refresh(); } finally { pollInFlight = false; }
    return;
  }
  if (!state.data || !state.classified) return;
  pollInFlight = true;
  const ticket = readGate.start();
  try {
    const name = await readCursorMark();
    if (!readGate.accept(ticket)) return;
    const act = pollAction({ current: state.cursorMarkName, next: name, linkedNames: state.classified.linked.map((l) => l.name) });
    if (act === 'render') {
      state.cursorMarkName = name || null;
      renderCursor($('cursor-row'), $('cursor-label'), cursorText());
    } else if (act === 'refresh') {
      await refresh({ withPages: false, quiet: true });
    }
  } catch (e) { /* best effort */ } finally {
    pollInFlight = false;
  }
}

function init() {
  try { sessionStorage.removeItem('toa-dialog-input'); } catch (e) { /* storage unavailable */ }
  $('btn-mark').onclick = () => guarded(markCitation);
  $('btn-edit').onclick = () => guarded(async () => {
    const hit = await cursorLinkedNow();
    if (hit === undefined) return;
    if (!hit) { setStatus('Put the cursor inside a marked citation first.', 'error'); return; }
    await editCitation(hit.defId);
  });
  $('btn-remove').onclick = () => guarded(async () => {
    const hit = await cursorLinkedNow();
    if (hit === undefined) return;
    if (!hit) { setStatus('Put the cursor inside a marked citation first.', 'error'); return; }
    await removeCitation(hit.name);
  });
  $('btn-cats').onclick = () => guarded(manageCategories);
  $('btn-build').onclick = () => guarded(buildTable);
  $('btn-undo').onclick = () => guarded(undoTop);
  $('btn-hl').onclick = () => guarded(toggleHighlights);
  $('hint').onclick = () => guarded(toggleHighlights);
  $('filter').addEventListener('input', (e) => { ui.filter = e.target.value; if (state.data) render(); });
  // onModified never fires on this Collabora build; onSelectionChanged does (also after edits),
  // so the debounced selection handler does a full list + cursor refresh from one read. The listener
  // is assigned only after the first refresh succeeds (assigning during init was lost on device),
  // and re-assigned once more after 2 s if no event has arrived. A poll covers a dead listener.
  let gotEvent = false;
  const onCursor = debounce(async () => {
    gotEvent = true;
    if (busy || withPagesInFlight > 0) return;
    await refresh({ withPages: false, quiet: true });
  }, 400);
  const attach = () => { try { window.cool.document.onSelectionChanged = onCursor; } catch (e) { /* best-effort */ } };
  setInterval(pollCursor, 1500);
  onFirstRead = () => {
    attach();
    setTimeout(() => { if (!gotEvent) attach(); }, 2000);
  };
  // Initial read with backoff (1 s, 2 s, 4 s, then every 10 s) until the document has been read once.
  (async () => {
    const waits = [1000, 2000, 4000];
    await refresh();
    for (let i = 0; state.data === null && !state.parseError; i++) {
      await new Promise((r) => setTimeout(r, i < waits.length ? waits[i] : 10000));
      if (state.data === null && !state.parseError) await refresh();
    }
  })();
}

init();
