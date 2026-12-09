'use strict';
// Общая шина событий main -> renderer.
let win = null;

function setWindow(w) {
  win = w;
}

function send(channel, payload) {
  if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
    win.webContents.send(channel, payload);
  }
}

function log(channel, level, text) {
  const line = String(text == null ? '' : text);
  send('log', { channel, level, text: line, time: Date.now() });
}

function progress(task, label, percent, detail) {
  const pct = percent < 0 ? -1 : Math.max(0, Math.min(100, percent || 0));
  send('progress', { task, label, percent: pct, detail: detail || '' });
}

module.exports = { setWindow, send, log, progress };
