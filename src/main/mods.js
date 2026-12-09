'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const AdmZip = require('adm-zip');
const config = require('./config');
const net = require('./net');
const bus = require('./bus');

const API = 'https://api.modrinth.com/v2';
const LOADERS = new Set(['fabric', 'forge', 'neoforge', 'quilt', 'liteloader', 'rift']);
// Проекты-загрузчики не нужно ставить как моды, даже если они попали в зависимости.
const SKIP_DEPS = new Set(['fabric-loader', 'forge', 'neoforge', 'quilt-loader', 'minecraft', 'liteloader']);

function modsDir() {
  return path.join(config.get().gameDir, 'mods');
}

function cleanFileName(name) {
  return path.basename(String(name || 'mod.jar')).replace(/[\\/:*?"<>|]/g, '_');
}

function mapSearchHit(h) {
  return {
    id: h.project_id,
    slug: h.slug,
    title: h.title,
    description: h.description,
    icon: h.icon_url || '',
    author: h.author,
    downloads: h.downloads || 0,
    follows: h.follows || 0,
    categories: h.categories || [],
    versions: h.versions || [],
    updated: h.date_modified || '',
  };
}

/** Поиск модов на Modrinth с фильтрами по версии игры и загрузчику. */
async function search({ query = '', mc = '', loader = '', offset = 0, limit = 20 } = {}) {
  const facets = [['project_type:mod']];
  if (mc) facets.push([`versions:${mc}`]);
  if (loader) facets.push([`categories:${loader}`]);
  const url =
    `${API}/search?query=${encodeURIComponent(query)}` +
    `&facets=${encodeURIComponent(JSON.stringify(facets))}` +
    `&index=${query ? 'relevance' : 'downloads'}` +
    `&limit=${Math.max(1, Math.min(50, Number(limit) || 20))}` +
    `&offset=${Math.max(0, Number(offset) || 0)}`;
  const data = await net.fetchJson(url);
  return {
    total: data.total_hits || 0,
    hits: (data.hits || []).map(mapSearchHit),
  };
}

/** Сырые версии проекта, отфильтрованные по игре и загрузчику. */
async function fetchVersions(projectId, { mc = '', loader = '' } = {}) {
  const params = [];
  if (mc) params.push(`game_versions=${encodeURIComponent(JSON.stringify([mc]))}`);
  if (loader) params.push(`loaders=${encodeURIComponent(JSON.stringify([loader]))}`);
  const url = `${API}/project/${encodeURIComponent(projectId)}/version${params.length ? '?' + params.join('&') : ''}`;
  const list = await net.fetchJson(url);
  return Array.isArray(list) ? list : [];
}

function mapVersion(v) {
  const file = (v.files || []).find((f) => f.primary) || (v.files || [])[0] || null;
  return {
    id: v.id,
    name: v.name,
    versionNumber: v.version_number,
    gameVersions: v.game_versions || [],
    loaders: v.loaders || [],
    date: v.date_published,
    downloads: v.downloads || 0,
    channel: v.version_type || 'release',
    file: file
      ? {
          filename: file.filename,
          url: file.url,
          size: file.size,
          sha1: (file.hashes && file.hashes.sha1) || null,
        }
      : null,
  };
}

async function versions(projectId, opts = {}) {
  const list = await fetchVersions(projectId, opts);
  return list.map(mapVersion);
}

async function installFile(file, onProgress, label) {
  const dest = path.join(modsDir(), cleanFileName(file.filename));
  await net.downloadFile(file.url, dest, {
    sha1: file.sha1,
    size: file.size,
    onProgress: ({ received, total }) => {
      if (!onProgress) return;
      const pct = total ? Math.min(99, (received / total) * 100) : 0;
      onProgress(pct, `${label || file.filename} · ${(received / 1048576).toFixed(1)} МБ`);
    },
  });
  return dest;
}

/**
 * Скачивает мод и его обязательные зависимости в папку mods.
 * Возвращает список установленных файлов.
 */
async function install({ projectId, versionId, mc = '', loader = '', onProgress = null } = {}) {
  if (!projectId) throw new Error('Не указан мод');
  const installed = [];
  const visited = new Set();
  const seenProjects = new Set();
  const queue = [];

  if (versionId) {
    const v = await net.fetchJson(`${API}/version/${encodeURIComponent(versionId)}`);
    queue.push(v);
  } else {
    const list = await fetchVersions(projectId, { mc, loader });
    if (!list.length) {
      throw new Error(
        `Нет версии, совместимой с ${mc || 'этой версией игры'}${loader ? ' и ' + loader : ''}`
      );
    }
    queue.push(list[0]);
  }

  let done = 0;
  while (queue.length && installed.length < 12) {
    const v = queue.shift();
    if (!v || visited.has(v.id)) continue;
    visited.add(v.id);
    if (v.project_id) seenProjects.add(v.project_id);

    const file = (v.files || []).find((f) => f.primary) || (v.files || [])[0];
    if (!file) continue;

    const dest = await installFile(file, (pct, detail) => {
      if (!onProgress) return;
      const overall = ((done + pct / 100) / Math.max(1, done + queue.length + 1)) * 100;
      onProgress(Math.min(99, overall), detail);
    }, `${v.name || file.filename}`);
    installed.push({ file: path.basename(dest), path: dest, name: v.name || file.filename, projectId: v.project_id });

    for (const dep of v.dependencies || []) {
      if (dep.dependency_type !== 'required') continue;
      if (dep.project_id && (SKIP_DEPS.has(dep.project_id) || seenProjects.has(dep.project_id))) continue;
      try {
        if (dep.version_id) {
          queue.push(await net.fetchJson(`${API}/version/${encodeURIComponent(dep.version_id)}`));
        } else if (dep.project_id) {
          const list = await fetchVersions(dep.project_id, { mc, loader });
          if (list.length) queue.push(list[0]);
        }
      } catch (err) {
        bus.log('installer', 'warn', `Зависимость ${dep.project_id || dep.version_id}: ${err.message}`);
      }
    }
    done += 1;
    if (onProgress) onProgress(Math.min(99, (done / Math.max(1, done + queue.length)) * 100), `${v.name || file.filename}`);
  }

  if (!installed.length) throw new Error('У мода нет файлов для скачивания');
  bus.log(
    'installer',
    'ok',
    `Установлено модов: ${installed.length} → ${installed.map((m) => m.file).join(', ')}`
  );
  return { files: installed.map((m) => m.file), details: installed };
}

function readModMeta(file) {
  try {
    const zip = new AdmZip(file);
    const fabric = zip.getEntry('fabric.mod.json') || zip.getEntry('quilt.mod.json');
    if (fabric) {
      const json = JSON.parse(zip.readAsText(fabric));
      const quilt = json.quilt_loader && json.quilt_loader.metadata;
      return {
        name: (quilt && quilt.name) || json.name || json.id || '',
        version: (quilt && quilt.version) || json.version || '',
      };
    }
    for (const entry of ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml']) {
      const e = zip.getEntry(entry);
      if (!e) continue;
      const text = zip.readAsText(e);
      const name = (text.match(/^\s*displayName\s*=\s*"([^"]+)"/m) || [])[1];
      const version = (text.match(/^\s*version\s*=\s*"([^"]+)"/m) || [])[1];
      return { name: name || '', version: version || '' };
    }
  } catch {
    /* не мод или архив повреждён */
  }
  return { name: '', version: '' };
}

/** Список установленных модов с названиями из их манифестов. */
async function listInstalled() {
  const dir = modsDir();
  let names = [];
  try {
    names = await fsp.readdir(dir);
  } catch {
    return [];
  }
  const out = [];
  for (const name of names) {
    if (!/\.jar(\.disabled)?$/i.test(name)) continue;
    const full = path.join(dir, name);
    try {
      const st = await fsp.stat(full);
      if (!st.isFile()) continue;
      const meta = name.endsWith('.disabled') ? { name: '', version: '' } : readModMeta(full);
      out.push({
        file: name,
        size: st.size,
        mtime: st.mtimeMs,
        name: meta.name || name.replace(/\.jar(\.disabled)?$/i, ''),
        version: meta.version || '',
        disabled: name.endsWith('.disabled'),
      });
    } catch {
      /* пропускаем нечитаемый файл */
    }
  }
  out.sort((a, b) => a.file.localeCompare(b.file));
  return out;
}

async function remove({ file } = {}) {
  if (!file) throw new Error('Не указан файл мода');
  const base = cleanFileName(file);
  const dir = modsDir();
  const full = path.join(dir, base);
  if (path.dirname(path.resolve(full)) !== path.resolve(dir)) throw new Error('Некорректный путь');
  if (!(await net.exists(full))) throw new Error('Файл не найден');
  await fsp.rm(full, { force: true });
  bus.log('launcher', 'warn', `Мод удалён: ${base}`);
  return true;
}

/** Включает/выключает мод переименованием в .jar.disabled. */
async function toggle({ file, enable } = {}) {
  if (!file) throw new Error('Не указан файл мода');
  const base = cleanFileName(file);
  const dir = modsDir();
  const full = path.join(dir, base);
  if (path.dirname(path.resolve(full)) !== path.resolve(dir)) throw new Error('Некорректный путь');
  if (!(await net.exists(full))) throw new Error('Файл не найден');
  const wantEnable = typeof enable === 'boolean' ? enable : full.endsWith('.disabled');
  let target;
  if (wantEnable) target = full.endsWith('.disabled') ? full.slice(0, -'.disabled'.length) : null;
  else target = full.endsWith('.disabled') ? null : `${full}.disabled`;
  if (!target) return { file: base, disabled: !wantEnable };
  if (await net.exists(target)) throw new Error('Файл с таким именем уже существует');
  await fsp.rename(full, target);
  bus.log('launcher', 'info', `Мод ${wantEnable ? 'включён' : 'выключен'}: ${path.basename(target)}`);
  return { file: path.basename(target), disabled: !wantEnable };
}

module.exports = { search, versions, install, listInstalled, remove, toggle, modsDir };
