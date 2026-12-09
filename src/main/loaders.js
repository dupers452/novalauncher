'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { spawn } = require('child_process');
const config = require('./config');
const paths = require('./paths');
const net = require('./net');
const bus = require('./bus');
const java = require('./java');
const versions = require('./versions');
const install = require('./install');
const mojang = require('./mojang');

const FORGE_META = 'https://maven.minecraftforge.net/net/minecraftforge/forge/maven-metadata.xml';
const FORGE_BASE = 'https://maven.minecraftforge.net/net/minecraftforge/forge';
const NEO_META = 'https://maven.neoforged.net/releases/net/neoforged/neoforge/maven-metadata.xml';
const NEO_BASE = 'https://maven.neoforged.net/releases/net/neoforged/neoforge';
// NeoForge для 1.20.1 публиковался как форк Forge — net.neoforged:forge.
const NEO_LEGACY_META = 'https://maven.neoforged.net/releases/net/neoforged/forge/maven-metadata.xml';
const NEO_LEGACY_BASE = 'https://maven.neoforged.net/releases/net/neoforged/forge';
const FABRIC_META = 'https://meta.fabricmc.net/v2';

function gameDir() {
  return config.get().gameDir;
}

async function vanillaReady(mc) {
  const dir = path.join(gameDir(), 'versions', mc);
  try {
    await fsp.access(path.join(dir, `${mc}.json`));
    const jar = path.join(dir, `${mc}.jar`);
    const st = await fsp.stat(jar);
    return st.size > 0;
  } catch {
    return false;
  }
}

async function ensureVanilla(mc, onProgress) {
  if (await vanillaReady(mc)) return;
  await install.installVanilla(mc, { onProgress });
}

/* ------------------------------- Fabric -------------------------------- */

async function listFabric(mc) {
  const data = await net.fetchJson(`${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}`);
  return (Array.isArray(data) ? data : []).map((d) => ({
    version: d.loader.version,
    stable: Boolean(d.loader.stable),
  }));
}

async function installFabric(mc, loaderVersion, onProgress) {
  await ensureVanilla(mc, onProgress);
  const profile = await net.fetchJson(
    `${FABRIC_META}/versions/loader/${encodeURIComponent(mc)}/${encodeURIComponent(loaderVersion)}/profile/json`
  );
  const id = `fabric-loader-${loaderVersion}-${mc}`;
  profile.id = id;
  const dir = path.join(gameDir(), 'versions', id);
  await fsp.mkdir(dir, { recursive: true });
  await fsp.writeFile(path.join(dir, `${id}.json`), JSON.stringify(profile, null, 2), 'utf8');
  bus.log('launcher', 'ok', `Fabric ${loaderVersion} установлен для ${mc}`);
  return id;
}

/* -------------------------------- Forge -------------------------------- */

function parseMavenVersions(xml) {
  const out = [];
  const re = /<version>([^<]+)<\/version>/g;
  let m;
  while ((m = re.exec(xml))) out.push(m[1].trim());
  return out;
}

async function listForge(mc) {
  const xml = await net.fetchText(FORGE_META);
  const prefix = `${mc}-`;
  const versionsList = parseMavenVersions(xml)
    .filter((v) => v.startsWith(prefix))
    .map((v) => v.slice(prefix.length))
    .filter(Boolean);
  return versionsList.reverse(); // новые сверху
}

/* ------------------------------ NeoForge ------------------------------- */

function neoPrefixFor(mc) {
  // 1.20.4 -> 20.4., 1.21 -> 21.0., 1.21.1 -> 21.1.
  const parts = String(mc).split('.');
  if (parts[0] !== '1') return null;
  const minor = parts[1];
  const patch = parts[2] || '0';
  return `${minor}.${patch}.`;
}

async function listNeoForge(mc) {
  if (mc === '1.20.1') {
    const xml = await net.fetchText(NEO_LEGACY_META);
    const prefix = '1.20.1-';
    return parseMavenVersions(xml)
      .filter((v) => v.startsWith(prefix))
      .map((v) => v.slice(prefix.length))
      .reverse();
  }
  const prefix = neoPrefixFor(mc);
  if (!prefix) return [];
  const xml = await net.fetchText(NEO_META);
  return parseMavenVersions(xml)
    .filter((v) => v.startsWith(prefix))
    .reverse();
}

/* ---------------------------- установка -------------------------------- */

async function ensureParentJar(mc) {
  const jar = path.join(gameDir(), 'versions', mc, `${mc}.jar`);
  try {
    const st = await fsp.stat(jar);
    if (st.size > 0) return;
  } catch {
    /* нет */
  }
  await ensureVanilla(mc, () => {});
}

async function snapshotVersionDirs() {
  try {
    const list = await fsp.readdir(path.join(gameDir(), 'versions'), { withFileTypes: true });
    return new Set(list.filter((e) => e.isDirectory()).map((e) => e.name));
  } catch {
    return new Set();
  }
}

function runInstaller(javaPath, jarPath, args, cwd) {
  return new Promise((resolve, reject) => {
    bus.log('installer', 'info', `Запуск установщика: ${path.basename(jarPath)} ${args.join(' ')}`);
    const child = spawn(javaPath, ['-jar', jarPath, ...args], {
      cwd,
      windowsHide: true,
      env: { ...process.env },
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error('Установщик не ответил за 20 минут'));
    }, 20 * 60 * 1000);

    const skip =
      /^(Considering library|Downloading library|Download completed|Extracting library|Extraction completed|File exists|Classpath:|MainClass:|Slim\s|Data\s|Cache:|Splitter:|InputSha|SrgSha|Including data|Splitting:|Args:|Input:|Output:|Left:|Right:|Key:|Task:|null$)/;
    const onData = (buf) => {
      const text = buf.toString('utf8');
      for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || skip.test(line)) continue;
        if (/^[A-Za-z]:\\/.test(line) || /\.(jar|zip|txt|class)$/i.test(line)) continue;
        const level = /\b(ERROR|FATAL|SEVERE)\b|FAILED|Exception/.test(line) ? 'err' : 'dim';
        bus.log('installer', level, line);
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (err) => {
      clearTimeout(timer);
      reject(err);
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`Установщик завершился с кодом ${code}`));
    });
  });
}

async function downloadInstaller(url, destName) {
  const dest = path.join(paths.metaDir(), 'installers', destName);
  let sha1 = null;
  try {
    const txt = await net.fetchText(url + '.sha1');
    sha1 = (txt.match(/[a-f0-9]{40}/i) || [])[0] || null;
  } catch {
    /* без проверки */
  }
  bus.log('launcher', 'info', `Скачиваю установщик: ${destName}`);
  await net.downloadFile(url, dest, { sha1, retries: 3 });
  return dest;
}

async function pickJavaFor(mc, onProgress) {
  let major = 21;
  try {
    const vj = await mojang.getVersionJson(mc);
    if (vj.javaVersion && vj.javaVersion.majorVersion) major = vj.javaVersion.majorVersion;
  } catch {
    /* оставляем 21 */
  }
  const cfg = config.get();
  let found = await java.resolveJava(cfg.javaPath, major);
  if (!found && cfg.autoJava) {
    bus.log('launcher', 'warn', `Java ${major} не найдена — скачиваю автоматически`);
    const exe = await java.downloadJava(major, onProgress);
    found = { path: exe, ...(java.runVersion(exe) || { major }) };
  }
  if (!found) throw new Error(`Не найдена Java ${major}. Укажите путь в настройках.`);
  return found;
}

async function findNewVersion(dirSet, mc, loaderType) {
  const dir = path.join(gameDir(), 'versions');
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  const candidates = [];
  const fallback = [];
  for (const e of entries) {
    if (!e.isDirectory() || dirSet.has(e.name)) continue;
    const json = await versions.readJson(path.join(dir, e.name, `${e.name}.json`));
    if (!json) continue;
    if (json.inheritsFrom && json.inheritsFrom !== mc) continue;
    const haystack = `${e.name} ${json.id || ''} ${json.mainClass || ''}`.toLowerCase();
    const candidate = { id: e.name, json };
    if (loaderType === 'forge' && haystack.includes('forge')) candidates.push(candidate);
    else if (loaderType === 'neoforge' && (haystack.includes('neoforge') || haystack.includes('neo') || haystack.includes('forge'))) {
      candidates.push(candidate);
    } else {
      fallback.push(candidate);
    }
  }
  const pool = candidates.length ? candidates : fallback;
  if (!pool.length) return null;
  pool.sort((a, b) => (b.json.time || 0) - (a.json.time || 0));
  return pool[0].id;
}

/** Ищет уже установленную сборку нужного загрузчика и версии. */
async function findInstalledLoader(mc, type, loaderVersion) {
  const dir = path.join(gameDir(), 'versions');
  let entries = [];
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    if (!e.isDirectory()) continue;
    const json = await versions.readJson(path.join(dir, e.name, `${e.name}.json`));
    if (!json || json.inheritsFrom !== mc) continue;
    if (!String(e.name).includes(loaderVersion) && !String(json.id || '').includes(loaderVersion)) continue;
    const haystack = `${e.name} ${json.id || ''} ${json.mainClass || ''}`.toLowerCase();
    if (type === 'neoforge' && !(haystack.includes('neoforge') || haystack.includes('neo') || haystack.includes('forge'))) continue;
    if (type === 'forge' && !haystack.includes('forge')) continue;
    return e.name;
  }
  return null;
}

async function installModdedLoader(type, mc, loaderVersion, onProgress) {
  const cwd = gameDir();
  await fsp.mkdir(cwd, { recursive: true });
  await versions.ensureLauncherProfiles(cwd);

  const already = await findInstalledLoader(mc, type, loaderVersion);
  if (already) {
    bus.log('launcher', 'ok', `${type} ${loaderVersion} уже установлен (${already})`);
    onProgress(100, 'уже установлено');
    return already;
  }

  await ensureVanilla(mc, (p, d) => onProgress(Math.round(p * 0.55), d));
  await ensureParentJar(mc);

  const javaInfo = await pickJavaFor(mc, (p, d) => onProgress(55 + Math.round(p * 0.15), d));
  bus.log('launcher', 'info', `Использую Java ${javaInfo.major}: ${javaInfo.path}`);

  let url;
  let fileName;
  if (type === 'forge') {
    const full = `${mc}-${loaderVersion}`;
    url = `${FORGE_BASE}/${full}/forge-${full}-installer.jar`;
    fileName = `forge-${full}-installer.jar`;
  } else if (type === 'neoforge') {
    if (mc === '1.20.1') {
      const full = `${mc}-${loaderVersion}`;
      url = `${NEO_LEGACY_BASE}/${full}/forge-${full}-installer.jar`;
      fileName = `neoforge-${full}-installer.jar`;
    } else {
      url = `${NEO_BASE}/${loaderVersion}/neoforge-${loaderVersion}-installer.jar`;
      fileName = `neoforge-${loaderVersion}-installer.jar`;
    }
  } else {
    throw new Error('Неизвестный загрузчик: ' + type);
  }

  onProgress(72, 'скачивание установщика');
  const jarPath = await downloadInstaller(url, fileName);

  const before = await snapshotVersionDirs();
  onProgress(80, 'запуск установщика (может занять несколько минут)');
  await runInstaller(javaInfo.path, jarPath, ['--installClient', cwd], cwd);

  onProgress(95, 'поиск установленной версии');
  const newId = await findNewVersion(before, mc, type);
  if (!newId) {
    throw new Error('Установщик завершился, но версия не найдена в папке versions');
  }
  bus.log('launcher', 'ok', `Установлен ${type} ${loaderVersion} → ${newId}`);
  onProgress(100, 'готово');
  return newId;
}

/* ---------------------------- публичный API ---------------------------- */

async function listLoaders(type, mc) {
  if (!mc) return [];
  if (type === 'fabric') return listFabric(mc);
  if (type === 'forge') return listForge(mc);
  if (type === 'neoforge') return listNeoForge(mc);
  return [];
}

async function installLoader(type, mc, loaderVersion, onProgress) {
  if (type === 'vanilla') {
    await install.installVanilla(mc, { onProgress });
    return mc;
  }
  if (type === 'fabric') {
    return installFabric(mc, loaderVersion, onProgress);
  }
  if (type === 'forge' || type === 'neoforge') {
    return installModdedLoader(type, mc, loaderVersion, onProgress);
  }
  throw new Error('Неизвестный загрузчик: ' + type);
}

module.exports = { listLoaders, installLoader, listFabric, listForge, listNeoForge, neoPrefixFor };
