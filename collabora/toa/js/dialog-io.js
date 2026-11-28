import { dialogUrl } from './panel-util.js';
// Open extension dialogs and pass them input via sessionStorage (same origin).
const KEY = 'toa-dialog-input';

export async function openDialog(name, input, { title, width, height } = {}) {
  const payload = Object.assign({ __ready: true }, input ?? {});
  try { sessionStorage.setItem(KEY, JSON.stringify(payload)); } catch (e) { /* dialog checks __ready */ }
  try {
    return await window.cool.dialog.open({ url: dialogUrl(location.pathname, name), title, width, height });
  } finally {
    try { sessionStorage.removeItem(KEY); } catch (e) { /* ignore */ }
  }
}

export function takeDialogInput() {
  let v = {};
  try {
    const raw = sessionStorage.getItem(KEY);
    v = raw ? JSON.parse(raw) : {};
  } catch (e) { v = {}; }
  return v;
}
