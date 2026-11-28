// DOM rendering for the panel. All document-derived text uses textContent.
import { markLabel, groupCount } from './panel-util.js';

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

function headButton(cls, caret, label, count) {
  const b = el('button', cls);
  b.type = 'button';
  b.append(el('span', 'caret', caret), el('span', 'label', label));
  if (count !== undefined) b.append(el('span', 'count', count));
  return b;
}

// ui: { openCats:Set, openDefs:Set }; on: { toggleCat(cat), toggleDef(defId), editDef(defId), removeMark(name), jump(name) }
export function renderList(container, groups, ui, on) {
  container.replaceChildren();
  if (groups.length === 0) {
    container.append(el('div', 'empty', ui.filtering ? 'No citations match the filter.' : 'No marked citations.'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const g of groups) {
    const open = ui.openCats.has(g.category);
    const gh = headButton('grp-head', open ? '▾' : '▸', g.category, String(groupCount(g)));
    gh.setAttribute('aria-expanded', String(open));
    gh.onclick = () => on.toggleCat(g.category);
    frag.append(gh);
    if (!open) continue;
    for (const d of g.defs) {
      const dOpen = ui.openDefs.has(d.defId);
      const dh = headButton('def-head', dOpen ? '▾' : '▸', d.short_form, `×${d.marks.length}`);
      dh.setAttribute('aria-expanded', String(dOpen));
      dh.title = d.long_form;
      dh.onclick = () => on.toggleDef(d.defId);
      const eb = el('button', 'def-edit', '✎');
      eb.type = 'button';
      eb.title = 'Edit citation';
      eb.setAttribute('aria-label', 'Edit citation');
      eb.onclick = () => on.editDef(d.defId);
      const wrap = el('div', 'def-row');
      wrap.append(dh, eb);
      frag.append(wrap);
      if (!dOpen) continue;
      for (const m of d.marks) {
        const mb = el('button', 'mark');
        mb.type = 'button';
        mb.append(el('span', 'label', markLabel(m)));
        mb.onclick = () => on.jump(m.name);
        const rb = el('button', 'mark-remove', '🗑');
        rb.type = 'button';
        rb.title = 'Remove this mark';
        rb.setAttribute('aria-label', 'Remove this mark');
        rb.onclick = () => on.removeMark(m.name);
        const mrow = el('div', 'mark-row');
        mrow.append(mb, rb);
        frag.append(mrow);
      }
    }
  }
  container.append(frag);
}

// items: driftItems view-models; on: { toggleAttention(), fix(item, fixId) }
export function renderAttention(node, items, open, on) {
  node.hidden = items.length <= 0;
  node.replaceChildren();
  if (items.length === 0) return;
  const head = headButton('att-head', open ? '▾' : '▸', `⚠ Needs attention (${items.length})`);
  head.onclick = () => on.toggleAttention();
  node.append(head);
  if (!open) return;
  for (const it of items) {
    const row = el('div', 'att-item');
    row.append(el('div', 'att-title', it.title), el('div', 'att-text', it.text));
    const fx = el('div', 'att-fixes');
    for (const f of it.fixes) {
      const b = el('button', f.danger ? 'att-fix danger' : 'att-fix', f.label);
      b.type = 'button';
      b.onclick = () => on.fix(it, f.id);
      fx.append(b);
    }
    row.append(fx);
    node.append(row);
  }
}

export function renderCursor(row, labelNode, text) {
  row.hidden = !text;
  labelNode.textContent = text ? `At cursor: ${text}` : '';
}
