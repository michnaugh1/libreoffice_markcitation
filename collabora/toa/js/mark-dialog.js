// Pure helpers for the Mark/Edit Citation dialog (port of desktop show_mark_dialog logic).

export function sortDefs(defs) {
  return [...(defs || [])].sort((a, b) => {
    const x = String(a.short_form).toLowerCase();
    const y = String(b.short_form).toLowerCase();
    return x < y ? -1 : x > y ? 1 : 0;
  });
}

export function previewText(text) {
  const t = String(text ?? '');
  return 'Selected: ' + t.slice(0, 85) + (t.length > 85 ? '…' : '');
}

// OK is disabled for a new citation when long or short form is blank.
export function canOk({ defId, long_form, short_form }) {
  if (defId) return true;
  return String(long_form ?? '').trim() !== '' && String(short_form ?? '').trim() !== '';
}

const cleanField = (s) => String(s ?? '').replace(/[\t\r\n]+/g, ' ').trim();

export function buildResult({ defId, long_form, short_form, category }) {
  if (defId) return { def_id: defId };
  return { long_form: cleanField(long_form), short_form: cleanField(short_form), category, def_id: null };
}

// Field values to show: a chosen def, else edit-mode initial, else the selected text.
export function fieldsFor({ selectedText, categories, def, initial }) {
  const src = def || initial;
  if (src) return { long_form: src.long_form, short_form: src.short_form, category: src.category };
  return { long_form: selectedText, short_form: selectedText, category: categories[0] };
}

export function linkingLine(text) {
  return `Linking: “${String(text ?? '')}”`;
}

export function suggestionLine(shortForm) {
  return `Suggested citation: ${shortForm} — matches an existing mark with the same text. Change it if this isn't the right authority.`;
}
