'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const paths = require('./paths');
const net = require('./net');

const MANIFEST_URLS = [
  'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json',
  'https://launchermeta.mojang.com/mc/game/version_manifest_v2.json',
];

const MEM_TTL = 10 * 60 * 1000;
const DISK_TTL = 24 * 60 * 60 * 1000;

let manifestCache = null;
let manifestCacheAt = 0;

function manifestFile() {
  return path.join(paths.metaDir(), 'version_manifest_v2.json');
}

function versionFile(id) {
  return path.join(paths.metaDir(), 'versions', `${id}.json`);
}

async function readManifestFromDisk() {
  try {
    const raw = await fsp.readFile(manifestFile(), 'utf8');
    const data = JSON.parse(raw);
    if (data && Array.isArray(data.versions)) return data;
  } catch {
    /* нет кеша */
  }
  return null;
}

async function getManifest(force = false) {
  if (!force && manifestCache && Date.now() - manifestCacheAt < MEM_TTL) return manifestCache;

  const cached = await readManifestFromDisk();
  if (!force && cached && Date.now() - (cached._fetchedAt || 0) < DISK_TTL) {
    manifestCache = cached;
    manifestCacheAt = Date.now();
    return cached;
  }

  let lastError = null;
  for (const url of MANIFEST_URLS) {
    try {
      const data = await net.fetchJson(url);
      if (!data || !Array.isArray(data.versions)) throw new Error('Некорректный манифест');
      data._fetchedAt = Date.now();
      manifestCache = data;
      manifestCacheAt = Date.now();
      await fsp.mkdir(path.dirname(manifestFile()), { recursive: true });
      await fsp.writeFile(manifestFile(), JSON.stringify(data), 'utf8');
      return data;
    } catch (err) {
      lastError = err;
    }
  }
  if (cached) {
    manifestCache = cached;
    manifestCacheAt = Date.now();
    return cached;
  }
  throw lastError || new Error('Не удалось получить список версий Minecraft');
}

async function listVersions() {
  const manifest = await getManifest();
  return {
    latest: manifest.latest || {},
    versions: manifest.versions.map((v) => ({
      id: v.id,
      type: v.type,
      releaseTime: v.releaseTime,
      url: v.url,
      sha1: v.sha1,
    })),
  };
}

async function findVersion(id) {
  const manifest = await getManifest();
  return manifest.versions.find((v) => v.id === id) || null;
}

async function getVersionJson(id, force = false) {
  const file = versionFile(id);
  if (!force) {
    try {
      const stat = await fsp.stat(file);
      if (Date.now() - stat.mtimeMs < DISK_TTL) {
        return JSON.parse(await fsp.readFile(file, 'utf8'));
      }
    } catch {
      /* нет кеша */
    }
  }
  const entry = await findVersion(id);
  if (!entry) throw new Error(`Версия ${id} не найдена в манифесте Mojang`);
  const json = await net.fetchJson(entry.url);
  await fsp.mkdir(path.dirname(file), { recursive: true });
  await fsp.writeFile(file, JSON.stringify(json, null, 2), 'utf8');
  return json;
}

module.exports = { getManifest, listVersions, findVersion, getVersionJson, versionFile };
