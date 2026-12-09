'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');
const { pipeline } = require('stream/promises');

const USER_AGENT = 'NovaLauncher/1.0 (Electron)';

function exists(p) {
  return fsp
    .access(p)
    .then(() => true)
    .catch(() => false);
}

function sha1File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha1');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (c) => h.update(c));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

async function fetchBuffer(url, opts = {}) {
  const res = await fetch(url, {
    headers: { 'User-Agent': USER_AGENT, ...(opts.headers || {}) },
    redirect: 'follow',
    signal: opts.signal,
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} — ${url}`);
  return Buffer.from(await res.arrayBuffer());
}

async function fetchJson(url, opts) {
  return JSON.parse((await fetchBuffer(url, opts)).toString('utf8'));
}

async function fetchText(url, opts) {
  return (await fetchBuffer(url, opts)).toString('utf8');
}

async function downloadFile(url, dest, opts = {}) {
  const { sha1 = null, size = 0, onProgress = null, retries = 3, acceptAnyStatus = false } = opts;
  await fsp.mkdir(path.dirname(dest), { recursive: true });

  if (await exists(dest)) {
    if (!sha1) return dest;
    try {
      if ((await sha1File(dest)) === sha1) {
        if (onProgress) onProgress({ received: size || 1, total: size || 1 });
        return dest;
      }
    } catch {
      /* битый файл — перекачаем */
    }
  }

  let lastError;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const tmp = `${dest}.part-${crypto.randomBytes(4).toString('hex')}`;
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'follow',
      });
      if (!res.ok && !acceptAnyStatus) throw new Error(`HTTP ${res.status} — ${url}`);
      const total = Number(res.headers.get('content-length')) || size || 0;
      const hash = crypto.createHash('sha1');
      let received = 0;
      const body = Readable.fromWeb(res.body);
      body.on('data', (chunk) => {
        hash.update(chunk);
        received += chunk.length;
        if (onProgress) onProgress({ received, total });
      });
      await pipeline(body, fs.createWriteStream(tmp));
      const digest = hash.digest('hex');
      if (sha1 && digest !== sha1) throw new Error(`Неверная контрольная сумма: ${path.basename(dest)}`);
      await fsp.rename(tmp, dest);
      return dest;
    } catch (err) {
      lastError = err;
      await fsp.rm(tmp, { force: true }).catch(() => {});
      if (attempt < retries) await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
    }
  }
  throw lastError || new Error('Не удалось скачать ' + url);
}

/**
 * Скачивает набор файлов с ограничением параллельности и общим прогрессом.
 * items: [{ url, path, sha1, size, name }]
 */
async function downloadBatch(items, opts = {}) {
  const { concurrency = 8, onProgress = null, shouldStop = null } = opts;
  const totalBytes = items.reduce((sum, i) => sum + (i.size || 0), 0);
  const perItem = new Map();
  let doneItems = 0;
  let lastEmit = 0;
  const startedAt = Date.now();

  const emit = (force) => {
    const now = Date.now();
    if (!force && now - lastEmit < 90) return;
    lastEmit = now;
    let bytes = 0;
    for (const v of perItem.values()) bytes += Math.min(v, 1e12);
    const percent = totalBytes > 0 ? Math.min(99.5, (bytes / totalBytes) * 100) : (doneItems / items.length) * 100;
    const elapsed = Math.max(0.5, (now - startedAt) / 1000);
    if (onProgress) {
      onProgress({
        percent: Math.min(100, percent),
        done: doneItems,
        total: items.length,
        speed: totalBytes > 0 ? bytes / elapsed : 0,
      });
    }
  };

  let index = 0;
  const workers = new Array(Math.min(concurrency, Math.max(1, items.length))).fill(0).map(async () => {
    while (true) {
      if (shouldStop && shouldStop()) throw new Error('Загрузка отменена');
      const i = index++;
      if (i >= items.length) return;
      const item = items[i];
      const expectedSize = item.size || 0;
      await downloadFile(item.url, item.path, {
        sha1: item.sha1,
        size: expectedSize,
        onProgress: ({ received, total }) => {
          perItem.set(i, expectedSize ? Math.min(received, expectedSize) : received);
          emit(false);
        },
      });
      perItem.set(i, expectedSize || 0);
      doneItems += 1;
      emit(true);
    }
  });

  emit(true);
  await Promise.all(workers);
  if (onProgress) {
    onProgress({ percent: 100, done: doneItems, total: items.length, speed: 0 });
  }
}

module.exports = { exists, sha1File, fetchBuffer, fetchJson, fetchText, downloadFile, downloadBatch, USER_AGENT };
