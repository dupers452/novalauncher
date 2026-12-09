'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const net = require('./net');
const paths = require('./paths');
const config = require('./config');
const bus = require('./bus');

const SKIN_CACHE_TTL = 24 * 60 * 60 * 1000;

function cacheDir() {
  return path.join(paths.skinsDir(), 'cache');
}

function pngInfo(buffer) {
  if (buffer.length < 24) return null;
  const sig = buffer.slice(0, 8).toString('hex');
  if (sig !== '89504e470d0a1a0a') return null;
  const width = buffer.readUInt32BE(16);
  const height = buffer.readUInt32BE(20);
  return { width, height };
}

async function fileToDataUrl(file) {
  const buf = await fsp.readFile(file);
  const info = pngInfo(buf);
  if (!info) throw new Error('Файл не является PNG-скином');
  if (info.width !== info.height * 2 && info.width !== info.height) {
    // 64x32 или 64x64 (и HD-варианты)
  }
  return {
    dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
    width: info.width,
    height: info.height,
  };
}

async function downloadSkin(url) {
  const buf = await net.fetchBuffer(url);
  const info = pngInfo(buf);
  if (!info) throw new Error('Сервер вернул не PNG');
  return { buffer: buf, ...info };
}

async function uuidForNick(nick) {
  try {
    const data = await net.fetchJson(`https://api.mojang.com/users/profiles/minecraft/${encodeURIComponent(nick)}`);
    return data && data.id ? data.id : null;
  } catch {
    return null;
  }
}

/** Скин по нику: mc-heads.net (быстро), затем официальный API + crafatar. */
async function fetchNickSkin(nick) {
  const clean = String(nick || '').trim();
  if (!clean) throw new Error('Пустой ник');
  const cacheFile = path.join(cacheDir(), `${clean.toLowerCase().replace(/[^a-z0-9_]/g, '_')}.png`);
  try {
    const st = await fsp.stat(cacheFile);
    if (Date.now() - st.mtimeMs < SKIN_CACHE_TTL) {
      return { ...(await fileToDataUrl(cacheFile)), source: 'cache' };
    }
  } catch {
    /* нет кеша */
  }

  const urls = [
    `https://mc-heads.net/skin/${encodeURIComponent(clean)}`,
    `https://crafatar.com/skins/${encodeURIComponent(clean)}`,
  ];
  const uuid = await uuidForNick(clean);
  if (uuid) urls.push(`https://crafatar.com/skins/${uuid}`);

  let lastError;
  for (const url of urls) {
    try {
      const { buffer } = await downloadSkin(url);
      await fsp.mkdir(cacheDir(), { recursive: true });
      await fsp.writeFile(cacheFile, buffer);
      return { ...(await fileToDataUrl(cacheFile)), source: url };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError || new Error('Не удалось получить скин');
}

async function resolvePreview(profile, force = false) {
  const skin = profile.skin || {};
  if (skin.mode === 'file' && skin.file) {
    try {
      return await fileToDataUrl(skin.file);
    } catch {
      /* откатываемся к нику */
    }
  }
  const nick = skin.nick || profile.nick;
  try {
    return await fetchNickSkin(nick);
  } catch (err) {
    return { dataUrl: null, error: err.message };
  }
}

async function setSkinFromFile(profile, sourceFile) {
  const buf = await fsp.readFile(sourceFile);
  const info = pngInfo(buf);
  if (!info) throw new Error('Выберите PNG-файл скина (64×64 или 64×32)');
  if (info.width < 64 || info.height < 32) throw new Error('Слишком маленькое изображение для скина');
  await fsp.mkdir(paths.skinsDir(), { recursive: true });
  const dest = path.join(paths.skinsDir(), `${profile.id}.png`);
  await fsp.writeFile(dest, buf);
  // копия в папку игры — чтобы скин могли подхватить моды (CustomSkinLoader и т.п.)
  try {
    const skinFolder = path.join(config.get().gameDir, 'skins');
    await fsp.mkdir(skinFolder, { recursive: true });
    await fsp.writeFile(path.join(skinFolder, `${profile.nick || 'player'}.png`), buf);
  } catch {
    /* не критично */
  }
  return dest;
}

async function clearCache() {
  await fsp.rm(cacheDir(), { recursive: true, force: true }).catch(() => {});
}

module.exports = { resolvePreview, fetchNickSkin, setSkinFromFile, fileToDataUrl, pngInfo, clearCache };
