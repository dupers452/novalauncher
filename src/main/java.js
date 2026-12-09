'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');
const AdmZip = require('adm-zip');
const paths = require('./paths');
const net = require('./net');
const bus = require('./bus');

const COMMON_ROOTS = [
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Java'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Eclipse Adoptium'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Eclipse Foundation'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Microsoft'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Zulu'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'BellSoft'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Semeru'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'Amazon Corretto'),
  path.join(process.env['ProgramFiles'] || 'C:\\Program Files', 'AdoptOpenJDK'),
  path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Java'),
  path.join(process.env['LOCALAPPDATA'] || '', 'Programs', 'Eclipse Adoptium'),
  path.join(process.env['LOCALAPPDATA'] || '', 'Programs', 'Microsoft'),
  path.join(os.homedir(), '.jdks'),
  path.join(os.homedir(), 'scoop', 'apps'),
  paths.javaDir(),
];

let detectCache = null;
let detectCacheAt = 0;

function runVersion(javaPath) {
  try {
    const res = spawnSync(javaPath, ['-version'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 15000,
    });
    const text = `${res.stdout || ''}\n${res.stderr || ''}`;
    const m = text.match(/version "(\d+)(?:\.(\d+))?/i);
    if (!m) return null;
    let major = Number(m[1]);
    if (major === 1 && m[2]) major = Number(m[2]);
    const arch = /64-Bit/i.test(text) ? 'x64' : /32-Bit/i.test(text) ? 'x86' : process.arch;
    const vendorMatch = text.match(/Runtime Environment ([^\n(]*)/i);
    return {
      major,
      version: (text.match(/version "([^"]+)"/i) || [])[1] || '',
      arch,
      vendor: (vendorMatch ? vendorMatch[1] : '').trim() || 'Java',
      raw: text.trim(),
    };
  } catch {
    return null;
  }
}

function exeName() {
  return process.platform === 'win32' ? 'java.exe' : 'java';
}

async function probeCandidate(p, source) {
  try {
    const st = await fsp.stat(p);
    if (!st.isFile()) return null;
  } catch {
    return null;
  }
  const info = runVersion(p);
  if (!info) return null;
  return { path: p, source, ...info };
}

async function addCandidate(set, dir, depth = 0) {
  if (!dir || !fs.existsSync(dir)) return;
  const direct = [
    path.join(dir, 'bin', exeName()),
    path.join(dir, 'Contents', 'Home', 'bin', exeName()),
    path.join(dir, 'jre', 'bin', exeName()),
  ];
  for (const p of direct) {
    if (fs.existsSync(p)) set.add(p);
  }
  if (depth >= 2) return;
  let children = [];
  try {
    children = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const child of children) {
    if (!child.isDirectory()) continue;
    await addCandidate(set, path.join(dir, child.name), depth + 1);
  }
}

async function detect(force = false) {
  if (!force && detectCache && Date.now() - detectCacheAt < 60000) return detectCache;

  const found = new Set();

  const fromPath = spawnSync('where', ['java'], { encoding: 'utf8', windowsHide: true });
  if (fromPath.status === 0) {
    String(fromPath.stdout || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((p) => found.add(p));
  }
  if (process.env.JAVA_HOME) found.add(path.join(process.env.JAVA_HOME, 'bin', exeName()));

  // стандартные каталоги (неглубокий поиск)
  for (const root of COMMON_ROOTS) {
    if (!root) continue;
    await addCandidate(found, root, 0);
  }

  const results = [];
  for (const p of found) {
    const info = await probeCandidate(p, 'auto');
    if (info) results.push(info);
  }

  // уникальные по path, сортировка: новые версии первыми
  const unique = [];
  const seen = new Set();
  for (const r of results.sort((a, b) => b.major - a.major)) {
    const key = path.resolve(r.path).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(r);
  }

  detectCache = unique;
  detectCacheAt = Date.now();
  return unique;
}

function pickFor(installed, requiredMajor) {
  if (!installed.length) return null;
  const exact = installed.find((j) => j.major === requiredMajor);
  if (exact) return exact;
  const sorted = installed.slice().sort((a, b) => a.major - b.major);
  const higher = sorted.find((j) => j.major > requiredMajor);
  const lower = sorted.slice().reverse().find((j) => j.major < requiredMajor);
  // Старые версии Minecraft обычно не дружат с более новыми Java (кроме 17+),
  // поэтому для них предпочитаем более старую Java.
  if (requiredMajor < 17) return lower || higher || sorted[sorted.length - 1];
  return higher || lower || sorted[sorted.length - 1];
}

async function resolveJava(preferredPath, requiredMajor) {
  if (preferredPath) {
    try {
      await fsp.access(preferredPath);
      const info = runVersion(preferredPath);
      if (info) return { ...info, path: preferredPath, source: 'manual' };
    } catch {
      /* игнорируем неверный путь */
    }
  }
  const cfgJava = require('./config').get().javaPath;
  if (cfgJava && cfgJava !== preferredPath) {
    try {
      await fsp.access(cfgJava);
      const info = runVersion(cfgJava);
      if (info) return { ...info, path: cfgJava, source: 'settings' };
    } catch {
      /* игнорируем */
    }
  }
  const installed = await detect();
  const picked = pickFor(installed, requiredMajor);
  return picked || null;
}

function normalizeDownloadMajor(major) {
  const m = Number(major) || 21;
  if (m <= 8) return 8;
  if ([9, 10, 11, 12, 13, 14, 15, 16, 18, 19, 20].includes(m)) return 21;
  if (m === 17) return 17;
  return m;
}

async function downloadJava(major, onProgress = () => {}) {
  const target = normalizeDownloadMajor(major);
  const base = path.join(paths.javaDir(), `temurin-${target}`);
  const marker = path.join(base, '.nova-ready.json');

  const existing = await findJavaIn(base);
  if (existing && fs.existsSync(marker)) {
    bus.log('launcher', 'ok', `Java ${target} уже загружена`);
    onProgress(100, 'уже установлена');
    return existing;
  }

  const url = `https://api.adoptium.net/v3/binary/latest/${target}/ga/windows/x64/jre/hotspot/normal/eclipse`;
  const zipPath = path.join(paths.javaDir(), `temurin-${target}.zip`);
  bus.log('launcher', 'info', `Скачиваю Java ${target} (Temurin JRE)`);

  await net.downloadFile(url, zipPath, {
    onProgress: ({ received, total }) => {
      const pct = total ? (received / total) * 90 : 5;
      onProgress(pct, `Java ${target} · ${(received / 1048576).toFixed(1)} МБ`);
    },
  });

  onProgress(92, 'распаковка Java');
  await fsp.rm(base, { recursive: true, force: true }).catch(() => {});
  await fsp.mkdir(base, { recursive: true });
  const zip = new AdmZip(zipPath);
  // архив содержит один корневой каталог jdk-...
  const entries = zip.getEntries();
  for (const entry of entries) {
    if (entry.isDirectory) continue;
    const rel = entry.entryName.split('/').slice(1).join('/');
    if (!rel) continue;
    const dest = path.join(base, rel);
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.writeFile(dest, entry.getData());
  }
  await fsp.writeFile(marker, JSON.stringify({ major: target, installedAt: Date.now() }), 'utf8');
  await fsp.rm(zipPath, { force: true }).catch(() => {});

  const exe = await findJavaIn(base);
  if (!exe) throw new Error('Не удалось найти java.exe после распаковки');
  bus.log('launcher', 'ok', `Java ${target} установлена: ${exe}`);
  onProgress(100, 'готово');
  detectCache = null;
  return exe;
}

async function findJavaIn(dir) {
  const direct = path.join(dir, 'bin', exeName());
  if (fs.existsSync(direct)) return direct;
  let items = [];
  try {
    items = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const it of items) {
    if (!it.isDirectory()) continue;
    const p = path.join(dir, it.name, 'bin', exeName());
    if (fs.existsSync(p)) return p;
  }
  return null;
}

module.exports = { detect, resolveJava, downloadJava, runVersion, pickFor, findJavaIn };
