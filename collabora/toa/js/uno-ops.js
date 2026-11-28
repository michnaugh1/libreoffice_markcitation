// The ONLY module that touches the document. Each exported function is a thin wrapper over
// cool.callRemote(fn, C, ...args); the fn runs server-side in the JS-UNO context, so every
// remote function below is self-contained (no imports, no closures; C is passed explicitly).
// Behaviour mirrors pythonpath/toa/document.py and table.py.

export const C = {
  STYLE: 'TOA Citation Mark',
  HL_ON: 11393254,
  HL_OFF: -1,
  PROP_KEY: 'TOA_DATA',
  PROP_REMOVEABLE: 128,
  PREFIX: 'TOA_',
  TABLE: 'TOA_TABLE',
  SECTION: 'TOA_SECTION',
};

const call = (fn, ...args) => globalThis.cool.callRemote(fn, C, ...args);

// ---- remote functions (each repeats its own small helpers) ------------------------------

function remoteReadState(C, withPages, scan) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const vc = ctrl.getViewCursor();
  const res = {
    toaDataRaw: null, bookmarks: [], cursorMarkName: null,
    highlightOn: null, hasTableBookmark: false, hasTableSection: false, selectionText: '', unmarked: null,
  };

  try {
    const props = model.getDocumentProperties().getUserDefinedProperties();
    const v = props.getPropertyValue(C.PROP_KEY);
    res.toaDataRaw = (v === undefined || v === null) ? null : String(v);
  } catch (e) { res.toaDataRaw = null; }

  try {
    const sel = ctrl.getSelection();
    if (sel && sel.getCount() > 0) res.selectionText = String(sel.getByIndex(0).getString());
  } catch (e) { res.selectionText = ''; }

  try {
    const styles = model.getStyleFamilies().getByName('CharacterStyles');
    if (styles.hasByName(C.STYLE)) {
      res.highlightOn = styles.getByName(C.STYLE).getPropertyValue('CharHighlight') !== C.HL_OFF;
    }
  } catch (e) { res.highlightOn = null; }

  const bms = model.getBookmarks();
  // Existing table: 'range' = TOA_TABLE spans the table (survives .docx); 'section' = TOA_SECTION
  // from 1.2.0/1.3.0 (.odt only); 'point' = pre-1.2.0 point marker (extent unknown).
  let tableKind = null;
  try {
    if (bms.hasByName(C.TABLE) && String(bms.getByName(C.TABLE).getAnchor().getString()).trim() !== '') tableKind = 'range';
  } catch (e) { /* ignore */ }
  if (!tableKind) {
    try {
      const secs = model.getTextSections();
      if (secs.hasByName(C.SECTION) && String(secs.getByName(C.SECTION).getAnchor().getString()).trim() !== '') tableKind = 'section';
    } catch (e) { /* unsupported */ }
  }
  if (!tableKind && bms.hasByName(C.TABLE)) tableKind = 'point';
  res.tableKind = tableKind;
  res.hasTableSection = tableKind === 'range' || tableKind === 'section'; // can update in place
  res.hasTableBookmark = tableKind !== null;
  const names = Array.from(bms.getElementNames())
    .filter((n) => n.indexOf(C.PREFIX) === 0 && !/^TOA_TABLE\b/.test(n));

  // Containment (sign convention verified on device, same as desktop document.py).
  const vcText = vc.getText();
  for (const name of names) {
    try {
      const anchor = bms.getByName(name).getAnchor();
      if (vcText.compareRegionStarts(anchor, vc) >= 0 && vcText.compareRegionEnds(anchor, vc) <= 0) {
        res.cursorMarkName = name;
        break;
      }
    } catch (e) { /* skip (e.g. different XText container) */ }
  }

  // Optional scan: maximal runs of citation-styled text in BODY paragraphs (top-level enumeration;
  // tables, frames, headers/footers and footnotes are NOT scanned) that no TOA_ bookmark contains.
  // Runs also break at bookmark portions, so a paste next to a marked citation is its own run.
  if (scan) {
    res.unmarked = [];
    try {
      const anchors = [];
      for (const name of names) { try { anchors.push(bms.getByName(name).getAnchor()); } catch (e) { /* skip */ } }
      const contained = (range) => {
        for (const a of anchors) {
          try {
            if (text.compareRegionStarts(a, range) >= 0 && text.compareRegionEnds(a, range) <= 0) return true;
          } catch (e) { /* different text object */ }
        }
        return false;
      };
      const penum = text.createEnumeration();
      let paraIndex = -1;
      while (penum.hasMoreElements() && res.unmarked.length < 200) {
        const para = penum.nextElement();
        paraIndex++;
        let isPara = false;
        try { isPara = para.supportsService('com.sun.star.text.Paragraph'); } catch (e) { isPara = false; }
        if (!isPara) continue;
        let offset = 0;
        let run = null;
        const flush = () => {
          if (!run) return;
          const r = run;
          run = null;
          try {
            const cur = text.createTextCursorByRange(r.first.getStart());
            cur.gotoRange(r.last.getEnd(), true);
            if (!contained(cur)) {
              const t = String(cur.getString());
              if (t.trim() !== '' && res.unmarked.length < 200) {
                res.unmarked.push({ paraIndex: paraIndex, start: r.start, length: r.length, text: t });
              }
            }
          } catch (e) { /* skip run */ }
        };
        const portions = para.createEnumeration();
        while (portions.hasMoreElements()) {
          const portion = portions.nextElement();
          let ptype = 'Text';
          try { ptype = String(portion.getPropertyValue('PortionType')); } catch (e) { ptype = 'Text'; }
          const str = String(portion.getString());
          if (ptype === 'Text') {
            let styled = false;
            try { styled = portion.getPropertyValue('CharStyleName') === C.STYLE; } catch (e) { styled = false; }
            if (styled && str.length > 0) {
              if (!run) run = { first: portion, last: portion, start: offset, length: 0 };
              run.last = portion;
              run.length += str.length;
            } else if (str.length > 0) flush();
            offset += str.length;
          } else if (ptype === 'SoftPageBreak') {
            // zero-width soft break inside a paragraph: keep the styled run intact
          } else if (ptype === 'Bookmark' || ptype === 'ReferenceMark' || ptype === 'DocumentIndexMark') {
            flush(); // zero-width boundary
          } else if (ptype === 'Redline' || ptype === 'Annotation') {
            flush(); // zero-width boundary
          } else {
            flush();
            offset += 1; // field / footnote anchor / etc.: one character position
          }
        }
        flush();
      }
    } catch (e) { /* leave whatever was found */ }
  }

  // Save the cursor (start and end) before pages move it. Ranges come from the view cursor's
  // own text (it may be in a table cell, header, footnote or frame). If saving fails, skip
  // pages (null) rather than move the cursor without being able to restore it.
  let savedStart = null;
  let savedEnd = null;
  let doPages = !!withPages;
  if (doPages) {
    try {
      const vcText = vc.getText();
      savedStart = vcText.createTextCursorByRange(vc.getStart());
      savedEnd = vcText.createTextCursorByRange(vc.getEnd());
    } catch (e) {
      try { savedStart = vc.getStart(); savedEnd = vc.getEnd(); } catch (e2) { doPages = false; }
    }
  }
  try {
    for (const name of names) {
      let page = null;
      let anchorText = '';
      try {
        const anchor = bms.getByName(name).getAnchor();
        anchorText = String(anchor.getString());
        if (doPages) {
          vc.gotoRange(anchor.getStart(), false);
          let p = vc.getPage();
          let after = p;
          try { if (vc.goRight(1, false)) after = vc.getPage(); } catch (e) { /* end of document */ }
          if (after > p) p = after; // anchor start sat on a page boundary
          page = Number.isInteger(p) ? p : null;
        }
      } catch (e) { page = null; }
      res.bookmarks.push({ name: name, text: anchorText, page: page });
    }
  } finally {
    if (doPages) {
      try {
        vc.gotoRange(savedStart, false);
        vc.gotoRange(savedEnd, true);
      } catch (e) { /* best effort */ }
    }
  }
  return res;
}

function remoteMarkSelection(C, name) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  // Returns the method that worked; throws naming each attempt's failure.
  const clearCharStyle = (cur) => {
    const errs = [];
    try { cur.setPropertyToDefault('CharStyleName'); return 'setPropertyToDefault'; } catch (e) { errs.push('setPropertyToDefault: ' + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', 'Standard'); return "'Standard'"; } catch (e) { errs.push("'Standard': " + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', ''); return "''"; } catch (e) { errs.push("'': " + errInfo(e)); }
    throw new Error('clear style failed (' + errs.join('; ') + ')');
  };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const msg = (e) => (e && e.message && !e.Message) ? e.message : errInfo(e);

  let range = null;
  let selText = '';
  try {
    const sel = ctrl.getSelection();
    if (sel && sel.getCount() > 0) {
      range = sel.getByIndex(0);
      selText = String(range.getString());
    }
  } catch (e) { range = null; }
  if (!range || selText.trim() === '') return { ok: false, reason: 'no-selection' };

  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Mark Citation'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    let styleApplied = false;
    try {
      step('ensure style', () => {
        const styles = model.getStyleFamilies().getByName('CharacterStyles');
        if (!styles.hasByName(C.STYLE)) {
          styles.insertByName(C.STYLE, model.createInstance('com.sun.star.style.CharacterStyle'));
          styles.getByName(C.STYLE).setPropertyValue('CharHighlight', C.HL_ON);
        }
      });
      step('apply style', () => range.setPropertyValue('CharStyleName', C.STYLE));
      styleApplied = true;
      step('insert bookmark', () => {
        const bm = model.createInstance('com.sun.star.text.Bookmark');
        bm.setName(name);
        range.getText().insertTextContent(range, bm, true);
      });
    } catch (e) {
      if (styleApplied) { try { clearCharStyle(range); } catch (x) { /* best effort rollback */ } }
      return { ok: false, reason: 'insert-failed', detail: msg(e) };
    }
    return { ok: true, text: selText };
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteMarkRange(C, paraIndex, start, length, expectedText, name) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const msg = (e) => String((e && (e.Message || e.message)) || e);
  const loc = (function () {
    const text = model.getText();
    const penum = text.createEnumeration();
    let para = null;
    let i = -1;
    while (penum.hasMoreElements()) {
      const el = penum.nextElement();
      i++;
      if (i === paraIndex) { para = el; break; }
    }
    if (!para) return { reason: 'moved' };
    try { if (!para.supportsService('com.sun.star.text.Paragraph')) return { reason: 'moved' }; } catch (e) { return { reason: 'moved' }; }
    // Same portion walk (and offset rule) as the scan; the cursor spans the run's own portions,
    // so zero-width portions (soft page breaks, redlines, ruby...) can't shift it.
    let cur = null;
    try {
      const portions = para.createEnumeration();
      let offset = 0;
      let first = null;
      let last = null;
      while (portions.hasMoreElements()) {
        const portion = portions.nextElement();
        let ptype = 'Text';
        try { ptype = String(portion.getPropertyValue('PortionType')); } catch (e) { ptype = 'Text'; }
        if (ptype === 'Text') {
          const len = String(portion.getString()).length;
          if (len > 0) {
            if (offset === start) first = portion;
            if (offset + len === start + length) last = portion;
            offset += len;
          }
        } else if (ptype !== 'Bookmark' && ptype !== 'ReferenceMark' && ptype !== 'DocumentIndexMark' &&
                   ptype !== 'SoftPageBreak' && ptype !== 'Redline' && ptype !== 'Annotation') {
          offset += 1;
        }
        if (last) break;
      }
      if (!first || !last) return { reason: 'moved' };
      cur = text.createTextCursorByRange(first.getStart());
      cur.gotoRange(last.getEnd(), true);
    } catch (e) { return { reason: 'moved' }; }
    if (String(cur.getString()) !== expectedText) return { reason: 'moved' };
    return { cursor: cur, text: text };
  })();
  if (!loc.cursor) return { ok: false, reason: loc.reason };
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Mark Citation'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    const bm = model.createInstance('com.sun.star.text.Bookmark');
    bm.setName(name);
    loc.text.insertTextContent(loc.cursor, bm, true);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'insert-failed', detail: msg(e) };
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteClearRangeStyle(C, paraIndex, start, length, expectedText) {
  const errInfo = (e) => String((e && (e.Message || e.message)) || e);
  const clearCharStyle = (cur) => {
    const errs = [];
    try { cur.setPropertyToDefault('CharStyleName'); return; } catch (e) { errs.push(errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', 'Standard'); return; } catch (e) { errs.push(errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', ''); return; } catch (e) { errs.push(errInfo(e)); }
    throw new Error('clear style failed (' + errs.join('; ') + ')');
  };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const text = model.getText();
  const penum = text.createEnumeration();
  let para = null;
  let i = -1;
  while (penum.hasMoreElements()) {
    const el = penum.nextElement();
    i++;
    if (i === paraIndex) { para = el; break; }
  }
  if (!para) return { ok: false, reason: 'moved' };
  try { if (!para.supportsService('com.sun.star.text.Paragraph')) return { ok: false, reason: 'moved' }; } catch (e) { return { ok: false, reason: 'moved' }; }
  // Same portion walk (and offset rule) as the scan; see remoteMarkRange.
  let cur = null;
  try {
    const portions = para.createEnumeration();
    let offset = 0;
    let first = null;
    let last = null;
    while (portions.hasMoreElements()) {
      const portion = portions.nextElement();
      let ptype = 'Text';
      try { ptype = String(portion.getPropertyValue('PortionType')); } catch (e) { ptype = 'Text'; }
      if (ptype === 'Text') {
        const len = String(portion.getString()).length;
        if (len > 0) {
          if (offset === start) first = portion;
          if (offset + len === start + length) last = portion;
          offset += len;
        }
      } else if (ptype !== 'Bookmark' && ptype !== 'ReferenceMark' && ptype !== 'DocumentIndexMark' &&
                 ptype !== 'SoftPageBreak' && ptype !== 'Redline' && ptype !== 'Annotation') {
        offset += 1;
      }
      if (last) break;
    }
    if (!first || !last) return { ok: false, reason: 'moved' };
    cur = text.createTextCursorByRange(first.getStart());
    cur.gotoRange(last.getEnd(), true);
  } catch (e) { return { ok: false, reason: 'moved' }; }
  if (String(cur.getString()) !== expectedText) return { ok: false, reason: 'moved' };
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Remove Citation Mark'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    clearCharStyle(cur);
    return { ok: true };
  } catch (e) {
    return { ok: false, reason: 'clear-failed', detail: errInfo(e) };
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteWriteData(C, json) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const props = model.getDocumentProperties().getUserDefinedProperties();
  let exists = false;
  try { props.getPropertyValue(C.PROP_KEY); exists = true; } catch (e) { exists = false; }
  if (exists) step('write data', () => props.setPropertyValue(C.PROP_KEY, json));
  else step('add data property', () => props.addProperty(C.PROP_KEY, C.PROP_REMOVEABLE, json));
}

function remoteRemoveDataProperty(C) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const props = model.getDocumentProperties().getUserDefinedProperties();
  try {
    if (props.getPropertySetInfo().hasPropertyByName(C.PROP_KEY)) {
      props.removeProperty(C.PROP_KEY);
    }
  } catch (e) {
    // Fallback if property is not removable: write empty string or ignore
    try { props.setPropertyValue(C.PROP_KEY, ''); } catch (x) { /* ignore */ }
  }
}

function remoteRemoveMarkBookmark(C, name) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  // Returns the method that worked; throws naming each attempt's failure.
  const clearCharStyle = (cur) => {
    const errs = [];
    try { cur.setPropertyToDefault('CharStyleName'); return 'setPropertyToDefault'; } catch (e) { errs.push('setPropertyToDefault: ' + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', 'Standard'); return "'Standard'"; } catch (e) { errs.push("'Standard': " + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', ''); return "''"; } catch (e) { errs.push("'': " + errInfo(e)); }
    throw new Error('clear style failed (' + errs.join('; ') + ')');
  };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const text = model.getText();
  const bms = model.getBookmarks();
  if (!bms.hasByName(name)) return false;
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Remove Citation Mark'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    const bm = step('find bookmark', () => bms.getByName(name));
    const anchor = step('bookmark anchor', () => bm.getAnchor());
    const anchorText = step('anchor text', () => anchor.getText());
    const cur = step('anchor cursor', () => anchorText.createTextCursorByRange(anchor));
    try { clearCharStyle(cur); } catch (e) { throw new Error('clear style: ' + e.message); }
    step('remove bookmark', () => anchorText.removeTextContent(bm));
    return true;
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteRenameBookmark(C, oldName, newName) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const text = model.getText();
  const bms = model.getBookmarks();
  if (!bms.hasByName(oldName) || bms.hasByName(newName)) return { ok: false, method: 'setName' };
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Rename Citation Mark'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    const bm = step('find bookmark', () => bms.getByName(oldName));
    try {
      bm.setName(newName);
      return { ok: bms.hasByName(newName) && !bms.hasByName(oldName), method: 'setName' };
    } catch (e) {
      // Fallback: remove and re-insert over the same anchor.
      const anchor = step('rename anchor', () => bm.getAnchor());
      const anchorText = step('rename text', () => anchor.getText());
      const cur = step('rename cursor', () => anchorText.createTextCursorByRange(anchor));
      step('rename remove old', () => anchorText.removeTextContent(bm));
      step('rename insert new', () => {
        const nb = model.createInstance('com.sun.star.text.Bookmark');
        nb.setName(newName);
        anchorText.insertTextContent(cur, nb, true);
      });
      return { ok: bms.hasByName(newName), method: 'reinsert' };
    }
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteSetHighlight(C, on) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const styles = model.getStyleFamilies().getByName('CharacterStyles');
  if (!styles.hasByName(C.STYLE)) return null;
  const um = model.getUndoManager();
  let inCtx = false;
  try { um.enterUndoContext('Toggle Citation Highlight'); inCtx = true; } catch (e) { /* unsupported */ }
  try {
    styles.getByName(C.STYLE).setPropertyValue('CharHighlight', on ? C.HL_ON : C.HL_OFF);
    return !!on;
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
}

function remoteReadCursorMark(C) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const vc = ctrl.getViewCursor();
  const vcText = vc.getText();
  const bms = model.getBookmarks();
  const names = Array.from(bms.getElementNames())
    .filter((n) => n.indexOf(C.PREFIX) === 0 && !/^TOA_TABLE\b/.test(n));
  for (const name of names) {
    try {
      const anchor = bms.getByName(name).getAnchor();
      if (vcText.compareRegionStarts(anchor, vc) >= 0 && vcText.compareRegionEnds(anchor, vc) <= 0) return name;
    } catch (e) { /* skip (e.g. different XText container) */ }
  }
  return null;
}

function remoteUndoDepth(C) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  try { return Array.from(model.getUndoManager().getAllUndoActionTitles()).length; } catch (e) { throw new Error('undo depth: ' + ((e && (e.Message || e.message)) || String(e))); }
}

function remoteUndoLast(C, expectedTitle, expectedDepth) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const model = desktop.getCurrentFrame().getController().getModel();
  const um = step('undo manager', () => model.getUndoManager());
  const possible = step('undo possible', () => um.isUndoPossible());
  const title = possible ? step('undo title', () => um.getCurrentUndoActionTitle()) : null;
  const currentTitle = (title === undefined || title === null) ? null : String(title);
  const depth = step('undo depth', () => Array.from(um.getAllUndoActionTitles()).length);
  if (possible && currentTitle === expectedTitle && depth === expectedDepth) {
    step('undo', () => um.undo());
    return { ok: true };
  }
  return { ok: false, currentTitle: currentTitle, depth: depth };
}

function remoteJumpToMark(C, name) {
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const bms = ctrl.getModel().getBookmarks();
  if (!bms.hasByName(name)) return false;
  ctrl.select(bms.getByName(name).getAnchor());
  return true;
}

function remoteInsertTable(C, paragraphs) {
  const errInfo = (e) => {
    const m = (e && (e.Message || e.message)) || '';
    let t = (e && (e.name || (e.constructor && e.constructor.name))) || '';
    if (!t || t === 'Object') { try { t = Object.keys(e || {}).join(',') ? '{' + Object.keys(e).join(',') + '}' : ''; } catch (x) { t = ''; } }
    return (t ? t + ' ' : '') + (m || String(e));
  };
  const step = (label, fn) => { try { return fn(); } catch (e) { throw new Error(label + ': ' + errInfo(e)); } };
  // Returns the method that worked; throws naming each attempt's failure.
  const clearCharStyle = (cur) => {
    const errs = [];
    try { cur.setPropertyToDefault('CharStyleName'); return 'setPropertyToDefault'; } catch (e) { errs.push('setPropertyToDefault: ' + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', 'Standard'); return "'Standard'"; } catch (e) { errs.push("'Standard': " + errInfo(e)); }
    try { cur.setPropertyValue('CharStyleName', ''); return "''"; } catch (e) { errs.push("'': " + errInfo(e)); }
    throw new Error('clear style failed (' + errs.join('; ') + ')');
  };
  const desktop = uno.idl.com.sun.star.frame.Desktop.create(uno.componentContext);
  const ctrl = desktop.getCurrentFrame().getController();
  const model = ctrl.getModel();
  const text = model.getText();
  const vc = ctrl.getViewCursor();
  const msg = (e) => String((e && (e.Message || e.message)) || e);
  const sty = uno.idl.com.sun.star.style;
  const BOLD = 150.0;
  const NORMAL = 100.0;
  // FontSlant is com.sun.star.awt (not style). Resolve defensively: if the bridge lacks it,
  // skip the posture reset rather than abort the build.
  let SLANT_NONE;
  try { SLANT_NONE = uno.idl.com.sun.star.awt.FontSlant.NONE; } catch (e) { SLANT_NONE = undefined; }

  // Text-area width (1/100 mm): page style of the cursor, else defaults, else ~6 in.
  let width = 15240;
  try {
    const pageStyles = model.getStyleFamilies().getByName('PageStyles');
    const cands = [];
    try { cands.push(String(vc.getPropertyValue('PageStyleName'))); } catch (e) { /* ignore */ }
    cands.push('Default Page Style', 'Default Style', 'Standard');
    for (const n of cands) {
      try {
        const s = pageStyles.getByName(n);
        const w = s.getPropertyValue('Width') - s.getPropertyValue('LeftMargin') - s.getPropertyValue('RightMargin');
        if (w > 0) { width = w; break; }
      } catch (e) { /* next */ }
    }
  } catch (e) { /* keep fallback */ }

  const seqType = uno.type.sequence(uno.type.struct(sty.TabStop));
  const noTabs = () => new uno.Any(seqType, []);
  const dotTab = () => {
    const ts = new sty.TabStop({
      Position: width - 100, Alignment: sty.TabAlign.RIGHT, DecimalChar: '.', FillChar: '.',
    });
    return new uno.Any(seqType, [ts]);
  };
  const best = (cur, prop, val) => { try { cur.setPropertyValue(prop, val); } catch (e) { /* ignore like desktop _set */ } };

  const um = model.getUndoManager();
  let inCtx = false;
  const UNDO_TITLE = 'Insert Table of Authorities';
  try { um.enterUndoContext(UNDO_TITLE); inCtx = true; } catch (e) { /* unsupported */ }
  let failure = null;
  try {
    // Where to insert: (1) replace the text TOA_TABLE spans (1.3.1+; a bookmark survives .docx,
    // a named section does not); (2) replace a 1.2.0/1.3.0 TOA_SECTION table and drop the section
    // (it becomes a stray section break in .docx); else (3) at the view cursor. A pre-1.2.0 point
    // TOA_TABLE is replaced by the new marker (the panel warned about a second table).
    const bms = model.getBookmarks();
    let cursor = null;
    if (bms.hasByName(C.TABLE)) {
      const bm = bms.getByName(C.TABLE);
      const a = bm.getAnchor();
      if (String(a.getString()).trim() !== '') {
        const cur = step('table range', () => text.createTextCursorByRange(a));
        step('remove table marker', () => text.removeTextContent(bm));
        step('clear old table', () => cur.setString(''));
        cursor = text.createTextCursorByRange(cur.getStart());
      }
    }
    const secs = model.getTextSections();
    if (secs.hasByName(C.SECTION)) {
      const sec = secs.getByName(C.SECTION);
      const secRange = sec.getAnchor();
      if (!cursor && String(secRange.getString()).trim() !== '') {
        step('clear old section table', () => secRange.setString(''));
        cursor = text.createTextCursorByRange(secRange.getStart());
      }
      step('remove old section', () => text.removeTextContent(sec)); // keeps its (now empty) text
    }
    if (bms.hasByName(C.TABLE)) text.removeTextContent(bms.getByName(C.TABLE)); // old point marker
    if (!cursor) {
      try { cursor = text.createTextCursorByRange(vc.getStart()); } catch (e) {
        throw new Error('place the cursor in the main text (not in a table, footnote or frame) and try again');
      }
    }

    let inserted = 0; // characters inserted, incl. one per paragraph break
    for (const p of paragraphs) {
      const kind = p.kind;
      try { clearCharStyle(cursor); } catch (e) { /* best effort, like desktop _set */ }
      best(cursor, 'ParaStyleName', 'Standard');
      if (SLANT_NONE !== undefined) best(cursor, 'CharPosture', SLANT_NONE);
      best(cursor, 'CharHighlight', C.HL_OFF);
      best(cursor, 'CharWeight', (kind === 'title' || kind === 'heading') ? BOLD : NORMAL);
      best(cursor, 'CharUnderline', kind === 'heading' ? 1 : 0);
      best(cursor, 'ParaAdjust', kind === 'title' ? sty.ParagraphAdjust.CENTER : sty.ParagraphAdjust.LEFT);
      // Must not fail silently: no dot leaders means a wrong table.
      cursor.setPropertyValue('ParaTabStops', kind === 'entry' ? dotTab() : noTabs());
      if (kind === 'entry') {
        const rb = Array.from(cursor.getPropertyValue('ParaTabStops'));
        // LibreOffice stores tab positions in twips, so the readback is rounded.
        const al = rb.length ? rb[0].Alignment : null;
        const alOk = al !== null && (String(al).indexOf('RIGHT') >= 0 ||
          (al && al.value === 'RIGHT') || al === 2);
        if (rb.length !== 1 || Math.abs(rb[0].Position - (width - 100)) > 5 ||
            String(rb[0].FillChar) !== '.' || !alOk) {
          const r0 = rb[0] || {};
          throw new Error('tab stops not applied (readback: count=' + rb.length +
            ', Position=' + r0.Position + ' want ' + (width - 100) +
            ', FillChar=' + JSON.stringify(String(r0.FillChar)) +
            ', Alignment=' + String(r0.Alignment) + ')');
        }
      }
      best(cursor, 'ParaLeftMargin', 0);
      best(cursor, 'ParaFirstLineIndent', 0);
      const s = kind === 'blank' ? '' : String(p.text);
      text.insertString(cursor, s, false);
      text.insertControlCharacter(cursor, 0, false); // PARAGRAPH_BREAK
      inserted += s.length + 1;
    }
    // TOA_TABLE spans exactly the inserted text, so a rebuild can replace it in place.
    // Not best-effort: without it the next build would silently add a second table.
    step('mark table', () => {
      const r = text.createTextCursorByRange(cursor.getStart());
      let left = inserted;
      while (left > 0) { // goLeft takes a 16-bit count
        const k = Math.min(left, 10000);
        if (!r.goLeft(k, true)) throw new Error('could not select the inserted table');
        left -= k;
      }
      const bm = model.createInstance('com.sun.star.text.Bookmark');
      bm.setName(C.TABLE);
      text.insertTextContent(r, bm, true);
    });
  } catch (e) {
    failure = msg(e);
  } finally {
    if (inCtx) um.leaveUndoContext();
  }
  if (failure !== null) {
    // Roll back only our own undo action, identified by its exact title on top of the stack.
    try {
      if (inCtx && um.isUndoPossible() && um.getCurrentUndoActionTitle() === UNDO_TITLE) {
        um.undo();
        failure += ' (partial insert undone)';
      }
    } catch (e) { failure += ' (rollback failed)'; }
    return { ok: false, error: failure };
  }
  return { ok: true };
}

// ---- public API ------------------------------------------------------------------------

export const readState = ({ withPages = false, scan = false } = {}) => call(remoteReadState, !!withPages, !!scan);
export const markSelection = (name) => call(remoteMarkSelection, name);
export const writeData = (json) => call(remoteWriteData, json);
export const removeDataProperty = () => call(remoteRemoveDataProperty);
export const removeMarkBookmark = (name) => call(remoteRemoveMarkBookmark, name);
export const renameBookmark = (oldName, newName) => call(remoteRenameBookmark, oldName, newName);
export const setHighlight = (on) => call(remoteSetHighlight, !!on);
export const jumpToMark = (name) => call(remoteJumpToMark, name);
export const insertTable = (paragraphs) => call(remoteInsertTable, paragraphs);
export const undoDepth = () => call(remoteUndoDepth);
export const undoLast = (expectedTitle, expectedDepth) => call(remoteUndoLast, String(expectedTitle), expectedDepth);
export const readCursorMark = () => call(remoteReadCursorMark);
export const markRange = (paraIndex, start, length, expectedText, name) => call(remoteMarkRange, paraIndex, start, length, String(expectedText), name);
export const clearRangeStyle = (paraIndex, start, length, expectedText) => call(remoteClearRangeStyle, paraIndex, start, length, String(expectedText));
