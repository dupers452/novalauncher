'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const config = require('./config');
const bus = require('./bus');
const net = require('./net');

function samePath(a, b) {
  return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
}

function isInside(parent, child) {
  const rel = path.relative(path.resolve(parent), path.resolve(child));
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

async function measure(dir) {
  const out = { files: 0, bytes: 0 };
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      const sub = await measure(full);
      out.files += sub.files;
      out.bytes += sub.bytes;
    } else if (e.isFile()) {
      try {
        const st = await fsp.stat(full);
        out.files += 1;
        out.bytes += st.size;
      } catch {
        /* пропускаем */
      }
    } else if (e.isSymbolicLink()) {
      out.files += 1;
    }
  }
  return out;
}

async function copyTree(src, dst, track, onProgress) {
  await fsp.mkdir(dst, { recursive: true });
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const e of entries) {
    const from = path.join(src, e.name);
    const to = path.join(dst, e.name);
    if (e.isDirectory()) {
      await copyTree(from, to, track, onProgress);
    } else if (e.isSymbolicLink()) {
      const link = await fsp.readlink(from);
      await fsp.symlink(link, to);
      track.done += 1;
      onProgress(track);
    } else if (e.isFile()) {
      await fsp.copyFile(from, to);
      let size = 0;
      try {
        size = (await fsp.stat(from)).size;
      } catch {
        /* размер неизвестен */
      }
      track.done += 1;
      track.bytes += size;
      onProgress(track);
    }
  }
}

/**
 * Переносит папку игры на другой диск: копирует всё содержимое, проверяет
 * объём и только потом удаляет исходные файлы. При ошибке копирования
 * исходная папка остаётся нетронутой.
 */
async function moveGameDir(targetDir, onProgress) {
  const source = path.resolve(config.get().gameDir);
  const target = path.resolve(String(targetDir || ''));
  if (!targetDir) throw new Error('Не указана новая папка');
  if (samePath(source, target)) throw new Error('Это та же самая папка');
  if (isInside(source, target)) throw new Error('Нельзя перенести папку игры внутрь самой себя');
  if (isInside(target, source)) throw new Error('Выбранная папка уже содержит папку игры');
  if (source === path.parse(source).root) throw new Error('Нельзя перенести корень диска');

  await fsp.mkdir(target, { recursive: true });
  const existing = await fsp.readdir(target);
  if (existing.length) {
    throw new Error('Папка назначения не пуста — выберите пустую папку или создайте новую');
  }

  const sourceExists = await net.exists(source);
  const totals = sourceExists ? await measure(source) : { files: 0, bytes: 0 };
  bus.log('launcher', 'info', `Перенос игры: ${source} → ${target} (${totals.files} файлов)`);

  const track = { done: 0, files: totals.files, bytes: 0 };
  let lastEmit = 0;
  const emit = (force) => {
    const now = Date.now();
    if (!force && now - lastEmit < 160) return;
    lastEmit = now;
    if (!onProgress) return;
    const pct = totals.files
      ? (track.done / totals.files) * 100
      : totals.bytes
      ? (track.bytes / totals.bytes) * 100
      : 100;
    const mb = (track.bytes / 1048576).toFixed(1);
    const totalMb = (totals.bytes / 1048576).toFixed(1);
    onProgress(Math.min(99, pct), `${track.done}/${totals.files} файлов · ${mb}/${totalMb} МБ`);
  };

  const created = [];
  try {
    if (sourceExists) {
      const entries = await fsp.readdir(source, { withFileTypes: true });
      for (const e of entries) {
        const from = path.join(source, e.name);
        const to = path.join(target, e.name);
        created.push(to);
        if (e.isDirectory()) await copyTree(from, to, track, emit);
        else if (e.isSymbolicLink()) {
          await fsp.symlink(await fsp.readlink(from), to);
          track.done += 1;
        } else if (e.isFile()) {
          await fsp.copyFile(from, to);
          track.done += 1;
          try {
            track.bytes += (await fsp.stat(from)).size;
          } catch {
            /* пропускаем */
          }
        }
        emit(true);
      }
    }
    emit(true);
  } catch (err) {
    for (const p of created) await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
    throw new Error(`Не удалось скопировать файлы: ${err.message}`);
  }

  if (totals.files && track.done !== totals.files) {
    for (const p of created) await fsp.rm(p, { recursive: true, force: true }).catch(() => {});
    throw new Error(`Скопировано ${track.done} из ${totals.files} файлов — исходная папка не изменена`);
  }

  if (onProgress) onProgress(99, 'проверка завершена, удаляю старые файлы');
  if (sourceExists) {
    const entries = await fsp.readdir(source);
    for (const name of entries) {
      await fsp.rm(path.join(source, name), { recursive: true, force: true });
    }
  }

  config.update({ gameDir: target });
  bus.log('launcher', 'ok', `Игра перенесена в ${target} (${track.files} файлов)`);
  return { from: source, to: target, files: track.files, bytes: track.bytes };
}

module.exports = { moveGameDir };
