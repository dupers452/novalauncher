'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const AdmZip = require('adm-zip');
const config = require('./config');
const paths = require('./paths');
const net = require('./net');
const mojang = require('./mojang');
const bus = require('./bus');
const { rulesAllow, nativesClassifier } = require('./rules');

function clientJarPath(gameDir, id) {
  return path.join(gameDir, 'versions', id, `${id}.jar`);
}

function nativesDir(gameDir, id) {
  return path.join(gameDir, 'versions', id, 'natives');
}

/** Скачивает файлы библиотек и возвращает их пути. */
async function installLibraries(versionJson, gameDir, onProgress) {
  const items = [];
  const natives = [];

  for (const lib of versionJson.libraries || []) {
    if (!rulesAllow(lib.rules)) continue;
    const downloads = lib.downloads || {};

    const artifact = libraryArtifact(lib);
    if (artifact) {
      items.push({
        url: artifact.url,
        path: path.join(gameDir, 'libraries', artifact.rel),
        sha1: artifact.sha1,
        size: artifact.size,
        name: lib.name,
      });
    }

    const classifier = nativesClassifier(lib);
    if (classifier && downloads.classifiers && downloads.classifiers[classifier]) {
      const cl = downloads.classifiers[classifier];
      if (cl.url) {
        natives.push({
          url: cl.url,
          path: path.join(paths.nativesCacheDir(), `${lib.name.replace(/[:@/]/g, '_')}-${classifier}.jar`),
          sha1: cl.sha1,
          size: cl.size,
          name: lib.name,
        });
      }
    }
  }

  const all = [...items, ...natives];
  await net.downloadBatch(all, {
    concurrency: 10,
    onProgress: (p) => onProgress && onProgress(p.percent, `${p.done}/${p.total} файлов библиотек`),
  });
  return { items, natives };
}

function libraryPathFromName(name) {
  const [base, ext = 'jar'] = String(name).split('@');
  const [group, artifact, version, classifier] = base.split(':');
  const file = `${artifact}-${version}${classifier ? '-' + classifier : ''}.${ext}`;
  return path.join(group.replace(/\./g, '/'), artifact, version, file);
}

/**
 * Возвращает координаты файла библиотеки. Mojang-манифесты дают готовый
 * `downloads.artifact`, а Fabric/некоторые загрузчики — только maven `url`.
 */
function libraryArtifact(lib) {
  const art = lib.downloads && lib.downloads.artifact;
  if (art && art.url) {
    return {
      url: art.url,
      rel: art.path || libraryPathFromName(lib.name),
      sha1: art.sha1,
      size: art.size,
    };
  }
  if (lib.name && lib.url) {
    const rel = libraryPathFromName(lib.name);
    return {
      url: String(lib.url).replace(/\/?$/, '/') + rel.split(path.sep).join('/'),
      rel,
      sha1: null,
      size: null,
    };
  }
  return null;
}

/** Скачивает только отсутствующие библиотеки (используется при запуске сборок). */
async function ensureLibraries(versionJson, gameDir) {
  const items = [];
  for (const lib of versionJson.libraries || []) {
    if (!rulesAllow(lib.rules)) continue;
    const artifact = libraryArtifact(lib);
    if (!artifact) continue;
    const dest = path.join(gameDir, 'libraries', artifact.rel);
    if (!(await net.exists(dest))) {
      items.push({ url: artifact.url, path: dest, sha1: artifact.sha1, size: artifact.size, name: lib.name });
    }
  }
  if (!items.length) return 0;
  await net.downloadBatch(items, { concurrency: 10 });
  return items.length;
}

async function extractNatives(versionJson, gameDir, nativeFiles, onProgress) {
  const target = nativesDir(gameDir, versionJson._installId || versionJson.id);
  await fsp.mkdir(target, { recursive: true });
  for (const item of nativeFiles) {
    try {
      const zip = new AdmZip(item.path);
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        if (entry.entryName.startsWith('META-INF/')) continue;
        // Maven-нативные библиотеки LWJGL содержат win/ и windows/ подпапки
        const name = entry.entryName.split('/').pop();
        if (!name) continue;
        if (entry.entryName.includes('/') && !/^[^/]+\.(dll|so|dylib|jnilib)$/i.test(name)) continue;
        if (!/\.(dll|so|dylib|jnilib)$/i.test(name)) continue;
        await fsp.writeFile(path.join(target, name), entry.getData());
      }
    } catch (err) {
      bus.log('launcher', 'warn', `Не удалось распаковать natives ${path.basename(item.path)}: ${err.message}`);
    }
  }
  onProgress && onProgress(100, 'нативные библиотеки распакованы');
  return target;
}

/** Скачивает объекты asset-индекса. */
async function installAssets(versionJson, gameDir, onProgress) {
  const index = versionJson.assetIndex;
  if (!index) return { id: 'legacy', total: 0 };
  const indexDir = path.join(gameDir, 'assets', 'indexes');
  const indexFile = path.join(indexDir, `${index.id}.json`);
  await fsp.mkdir(indexDir, { recursive: true });

  let indexJson;
  try {
    indexJson = JSON.parse(await fsp.readFile(indexFile, 'utf8'));
  } catch {
    indexJson = await net.fetchJson(index.url);
    await fsp.writeFile(indexFile, JSON.stringify(indexJson), 'utf8');
  }

  // Виртуальные/legacy ассеты
  const virtual = indexJson.virtual || indexJson.map_to_resources;
  const objects = Object.entries(indexJson.objects || {});
  const items = objects.map(([name, obj]) => ({
    url: `https://resources.download.minecraft.net/${obj.hash.slice(0, 2)}/${obj.hash}`,
    path: path.join(gameDir, 'assets', 'objects', obj.hash.slice(0, 2), obj.hash),
    sha1: obj.hash,
    size: obj.size,
    name,
  }));

  await net.downloadBatch(items, {
    concurrency: 16,
    onProgress: (p) => {
      if (onProgress) {
        const mb = (p.speed / 1024 / 1024).toFixed(1);
        onProgress(p.percent, `${p.done}/${p.total} ассетов · ${mb} МБ/с`);
      }
    },
  });

  if (virtual) {
    const vDir = path.join(gameDir, 'assets', 'virtual', virtual === true ? 'legacy' : virtual);
    for (const [name, obj] of objects) {
      const dest = path.join(vDir, name);
      await fsp.mkdir(path.dirname(dest), { recursive: true });
      const src = path.join(gameDir, 'assets', 'objects', obj.hash.slice(0, 2), obj.hash);
      try {
        await fsp.copyFile(src, dest);
      } catch {
        /* пропускаем */
      }
    }
  }

  return { id: index.id, total: objects.length, virtual };
}

async function installLogging(versionJson, gameDir) {
  const logCfg = versionJson.logging && versionJson.logging.client;
  if (!logCfg || !logCfg.file || !logCfg.file.url) return null;
  const dest = path.join(gameDir, 'assets', 'log_configs', logCfg.file.id);
  await net.downloadFile(logCfg.file.url, dest, { sha1: logCfg.file.sha1, size: logCfg.file.size }).catch(() => {});
  return { path: dest, argument: logCfg.argument || '' };
}

/**
 * Полная установка ванильной версии: манифест -> json -> client.jar ->
 * библиотеки -> natives -> ассеты.
 */
async function installVanilla(versionId, opts = {}) {
  const onProgress = opts.onProgress || (() => {});
  const gameDir = opts.gameDir || config.get().gameDir;
  const id = versionId;

  bus.log('launcher', 'info', `Начинаю установку Minecraft ${id}`);
  onProgress(0, 'получение списка версий');

  const versionJson = await mojang.getVersionJson(id);
  const vDir = path.join(gameDir, 'versions', id);
  await fsp.mkdir(vDir, { recursive: true });

  // Сохраняем json, чтобы Forge/NeoForge-установщики видели родительскую версию
  await fsp.writeFile(path.join(vDir, `${id}.json`), JSON.stringify(versionJson, null, 2), 'utf8');

  // 1. client.jar — 15%
  const jar = clientJarPath(gameDir, id);
  if (versionJson.downloads && versionJson.downloads.client) {
    onProgress(1, 'загрузка client.jar');
    let last = -1;
    await net.downloadFile(versionJson.downloads.client.url, jar, {
      sha1: versionJson.downloads.client.sha1,
      size: versionJson.downloads.client.size,
      onProgress: ({ received, total }) => {
        const pct = total ? (received / total) * 15 : 3;
        const rounded = Math.round(pct);
        if (rounded !== last) {
          last = rounded;
          onProgress(pct, `client.jar · ${(received / 1048576).toFixed(1)} МБ`);
        }
      },
    });
    bus.log('launcher', 'ok', `client.jar готов (${(versionJson.downloads.client.size / 1048576).toFixed(1)} МБ)`);
  }
  onProgress(15, 'client.jar установлен');

  // 2. библиотеки + natives — от 15% до 35%
  onProgress(16, 'загрузка библиотек');
  const { natives } = await installLibraries(versionJson, gameDir, (pct, detail) => {
    onProgress(16 + (pct / 100) * 18, detail);
  });
  onProgress(34, 'распаковка natives');
  const nativesPath = await extractNatives({ ...versionJson, _installId: id }, gameDir, natives);
  onProgress(35, 'библиотеки установлены');

  // 3. ассеты — 35%..95%
  const assets = await installAssets(versionJson, gameDir, (pct, detail) => {
    onProgress(35 + (pct / 100) * 58, detail);
  });
  bus.log('launcher', 'ok', `Ассеты установлены (${assets.total} объектов)`);

  // 4. логирование и прочее
  await installLogging(versionJson, gameDir);
  onProgress(97, 'завершение');

  // помечаем версию установленной (перезаписываем json после возможных правок)
  await fsp.writeFile(path.join(vDir, `${id}.json`), JSON.stringify(versionJson, null, 2), 'utf8');
  onProgress(100, 'готово');
  bus.log('launcher', 'ok', `Версия ${id} установлена в ${gameDir}`);

  return { id, versionJson, jar, natives: nativesPath, assets: assets.id };
}

module.exports = { installVanilla, installLibraries, installAssets, ensureLibraries, clientJarPath, nativesDir, libraryPathFromName, libraryArtifact };
