'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const config = require('./config');
const bus = require('./bus');

function versionsDir(gameDir) {
  return path.join(gameDir, 'versions');
}

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch {
    return null;
  }
}

/** Список установленных версий (ванильные + модовые). */
async function listInstalled() {
  const gameDir = config.get().gameDir;
  const dir = versionsDir(gameDir);
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const id = entry.name;
    const json = await readJson(path.join(dir, id, `${id}.json`));
    if (!json) continue;
    const jarPath = path.join(dir, id, `${id}.jar`);
    let hasJar = false;
    try {
      hasJar = (await fsp.stat(jarPath)).size > 0;
    } catch {
      /* нет jar */
    }
    out.push({
      id,
      type: json.type || 'custom',
      inheritsFrom: json.inheritsFrom || null,
      releaseTime: json.releaseTime || json.time || null,
      mainClass: json.mainClass || '',
      javaMajor: (json.javaVersion && json.javaVersion.majorVersion) || null,
      hasJar,
      size: null,
    });
  }
  out.sort((a, b) => {
    const ta = Date.parse(a.releaseTime || 0) || 0;
    const tb = Date.parse(b.releaseTime || 0) || 0;
    if (tb !== ta) return tb - ta;
    return a.id.localeCompare(b.id);
  });
  return out;
}

function mergeLibraries(parent, child) {
  const map = new Map();
  // Ключ — group:artifact:classifier без версии: дочерняя версия перекрывает
  // версию библиотеки родителя, но разные классификаторы (natives-*) не схлопываются.
  const key = (lib) => {
    const [ext = 'jar'] = String(lib.name || '').split('@').slice(1);
    const parts = String(lib.name || '').split('@')[0].split(':');
    const [group = '', artifact = '', , classifier = ''] = parts;
    return `${group}:${artifact}:${classifier}:${ext}`;
  };
  for (const lib of parent || []) map.set(key(lib), lib);
  for (const lib of child || []) map.set(key(lib), lib);
  return [...map.values()];
}

function mergeArguments(parent, child) {
  const p = parent || {};
  const c = child || {};
  if (!parent && !child) return undefined;
  return {
    game: [...(p.game || []), ...(c.game || [])],
    jvm: [...(p.jvm || []), ...(c.jvm || [])],
  };
}

/** Загружает цепочку inheritsFrom и склеивает её в одно описание версии. */
async function resolveVersion(id) {
  const gameDir = config.get().gameDir;
  const seen = new Set();
  const chain = [];

  let currentId = id;
  while (currentId) {
    if (seen.has(currentId)) throw new Error('Циклическое наследование версий: ' + currentId);
    seen.add(currentId);
    const json = await readJson(path.join(versionsDir(gameDir), currentId, `${currentId}.json`));
    if (!json) {
      if (chain.length === 0) throw new Error(`Версия «${currentId}» не установлена`);
      throw new Error(`Не найдена родительская версия «${currentId}». Установите её и повторите.`);
    }
    chain.push({ id: currentId, json });
    currentId = json.inheritsFrom || null;
  }

  let merged = { ...chain[chain.length - 1].json };
  merged.jarId = chain[chain.length - 1].id;
  merged.id = id;
  merged.inheritsFrom = null;

  for (let i = chain.length - 2; i >= 0; i--) {
    const child = chain[i].json;
    merged = {
      ...merged,
      ...child,
      id,
      inheritsFrom: null,
      jarId: merged.jarId,
      libraries: mergeLibraries(merged.libraries, child.libraries),
      arguments: mergeArguments(merged.arguments, child.arguments),
      minecraftArguments: child.minecraftArguments || merged.minecraftArguments,
      mainClass: child.mainClass || merged.mainClass,
      assetIndex: child.assetIndex || merged.assetIndex,
      assets: child.assets || merged.assets,
      javaVersion: child.javaVersion || merged.javaVersion,
      downloads: merged.downloads,
      logging: merged.logging,
    };
  }

  return merged;
}

/** Проверяет, что версия и её родители установлены. */
async function isInstalled(id) {
  try {
    await resolveVersion(id);
    return true;
  } catch {
    return false;
  }
}

async function ensureLauncherProfiles(gameDir) {
  const file = path.join(gameDir, 'launcher_profiles.json');
  try {
    await fsp.access(file);
    return;
  } catch {
    /* создадим */
  }
  const data = {
    profiles: {},
    selectedProfile: '',
    clientToken: '',
    authenticationDatabase: {},
    launcherVersion: { name: 'Nova Launcher', format: 21 },
    settings: {},
    version: 3,
  };
  await fsp.mkdir(gameDir, { recursive: true });
  await fsp.writeFile(file, JSON.stringify(data, null, 2), 'utf8');
  bus.log('launcher', 'info', 'Создан launcher_profiles.json для установщиков Forge/NeoForge');
}

module.exports = { listInstalled, resolveVersion, isInstalled, ensureLauncherProfiles, versionsDir, readJson };
