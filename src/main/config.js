'use strict';
const fs = require('fs');
const path = require('path');
const { randomUUID } = require('crypto');
const paths = require('./paths');

const CONFIG_VERSION = 2;

function newProfile(overrides = {}) {
  return {
    ...{
      id: 'p_' + randomUUID().slice(0, 8),
      name: 'Новый профиль',
      nick: 'Steve',
      versionId: '',
      loader: { type: 'vanilla', loaderVersion: '' },
      skin: { mode: 'auto', file: '', nick: '' },
      memoryMb: null,
      javaPath: '',
      jvmArgs: '',
      width: null,
      height: null,
      createdAt: Date.now(),
      lastPlayed: 0,
    },
    ...overrides,
    id: (overrides && overrides.id) || 'p_' + randomUUID().slice(0, 8),
  };
}

function defaults() {
  const p = newProfile({ name: 'Основной', nick: 'Steve' });
  return {
    configVersion: CONFIG_VERSION,
    gameDir: paths.defaultGameDir(),
    javaPath: '',
    memoryMb: 4096,
    jvmArgs:
      '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions ' +
      '-XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M ' +
      '-XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 ' +
      '-XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 ' +
      '-XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1 -Dusing.aikars.flags=https://mcflags.emc.gs -Daikars.new.flags=true',
    width: 1280,
    height: 720,
    fullscreen: false,
    closeOnLaunch: false,
    autoJava: true,
    showSnapshots: false,
    lastPage: 'home',
    lastProfileId: p.id,
    profiles: [p],
  };
}

let cache = null;

function normalize(cfg) {
  const d = defaults();
  const out = { ...d, ...cfg };
  if (!Array.isArray(out.profiles) || out.profiles.length === 0) {
    out.profiles = d.profiles;
  }
  out.profiles = out.profiles.map((p) => {
    const base = newProfile();
    const merged = { ...base, ...p };
    merged.loader = { type: 'vanilla', loaderVersion: '', ...(p.loader || {}) };
    merged.skin = { mode: 'auto', file: '', nick: '', ...(p.skin || {}) };
    return merged;
  });
  if (!out.profiles.some((p) => p.id === out.lastProfileId)) {
    out.lastProfileId = out.profiles[0].id;
  }
  out.memoryMb = Math.max(512, Math.min(65536, Number(out.memoryMb) || 4096));
  return out;
}

function load() {
  if (cache) return cache;
  try {
    const raw = fs.readFileSync(paths.configPath(), 'utf8');
    cache = normalize(JSON.parse(raw));
  } catch {
    cache = defaults();
    save();
  }
  return cache;
}

function save() {
  const file = paths.configPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return cache;
}

function get() {
  return load();
}

function update(patch) {
  const cfg = load();
  Object.assign(cfg, patch || {});
  if (patch && Array.isArray(patch.profiles)) {
    cfg.profiles = normalize(cfg).profiles;
  }
  save();
  return cfg;
}

function getProfile(id) {
  const cfg = load();
  return cfg.profiles.find((p) => p.id === id) || cfg.profiles[0] || null;
}

function upsertProfile(profile) {
  const cfg = load();
  const idx = cfg.profiles.findIndex((p) => p.id === profile.id);
  if (idx >= 0) {
    cfg.profiles[idx] = { ...cfg.profiles[idx], ...profile };
    save();
    return cfg.profiles[idx];
  }
  const created = newProfile(profile);
  cfg.profiles.push(created);
  save();
  return created;
}

function deleteProfile(id) {
  const cfg = load();
  if (cfg.profiles.length <= 1) return cfg.profiles[0];
  cfg.profiles = cfg.profiles.filter((p) => p.id !== id);
  if (cfg.lastProfileId === id) cfg.lastProfileId = cfg.profiles[0].id;
  save();
  return getProfile(cfg.lastProfileId);
}

module.exports = {
  defaults,
  newProfile,
  load,
  save,
  get,
  update,
  getProfile,
  upsertProfile,
  deleteProfile,
};
