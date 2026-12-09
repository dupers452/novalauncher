'use strict';
const { ipcMain, dialog, shell, app, BrowserWindow } = require('electron');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const config = require('./config');
const paths = require('./paths');
const bus = require('./bus');
const mojang = require('./mojang');
const versions = require('./versions');
const install = require('./install');
const loaders = require('./loaders');
const java = require('./java');
const launch = require('./launch');
const skins = require('./skins');
const mods = require('./mods');
const movedir = require('./movedir');

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      const data = await fn(...args);
      return { ok: true, data };
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      bus.log('launcher', 'err', `[${channel}] ${message}`);
      return { ok: false, error: message };
    }
  });
}

function register() {
  handle('state:get', async () => {
    const cfg = config.get();
    const [installed, javaList] = await Promise.all([versions.listInstalled(), java.detect()]);
    return {
      config: cfg,
      installed,
      java: javaList,
      launch: launch.getState(),
      paths: {
        data: paths.dataDir(),
        gameDir: cfg.gameDir,
        logs: paths.logsDir(),
        skins: paths.skinsDir(),
      },
      version: app.getVersion(),
    };
  });

  handle('config:save', (patch) => config.update(patch || {}));

  handle('profile:save', (profile) => {
    if (!profile || !profile.id) throw new Error('Некорректный профиль');
    return config.upsertProfile(profile);
  });

  handle('profile:delete', (id) => config.deleteProfile(id));

  handle('versions:manifest', async () => {
    const cacheFile = path.join(paths.metaDir(), 'manifest-list.json');
    try {
      const list = await mojang.listVersions();
      await fsp.writeFile(cacheFile, JSON.stringify(list), 'utf8').catch(() => {});
      return list;
    } catch (err) {
      try {
        return JSON.parse(await fsp.readFile(cacheFile, 'utf8'));
      } catch {
        throw err;
      }
    }
  });

  handle('versions:installed', () => versions.listInstalled());

  handle('versions:install', async ({ mc } = {}) => {
    if (!mc) throw new Error('Не указана версия');
    bus.progress('install', `Установка Minecraft ${mc}`, 0, 'подготовка');
    try {
      await install.installVanilla(mc, {
        onProgress: (pct, detail) => bus.progress('install', `Установка Minecraft ${mc}`, pct, detail),
      });
      return { id: mc };
    } finally {
      setTimeout(() => bus.progress('install', '', -1, ''), 800);
    }
  });

  handle('versions:delete', async ({ id } = {}) => {
    if (!id) throw new Error('Не указана версия');
    const dir = path.join(config.get().gameDir, 'versions', id);
    if (!dir.startsWith(path.join(config.get().gameDir, 'versions'))) throw new Error('Некорректный путь');
    await fsp.rm(dir, { recursive: true, force: true });
    bus.log('launcher', 'warn', `Версия ${id} удалена`);
    return true;
  });

  handle('loaders:list', async ({ type, mc } = {}) => {
    if (type === 'vanilla') return [];
    return loaders.listLoaders(type, mc);
  });

  handle('loaders:install', async ({ type = 'vanilla', mc, loaderVersion } = {}) => {
    if (!mc) throw new Error('Не указана версия Minecraft');
    if (type !== 'vanilla' && !loaderVersion) throw new Error('Не выбран загрузчик');
    const title = type === 'vanilla' ? `Minecraft ${mc}` : `${type} ${loaderVersion} · ${mc}`;
    bus.progress('install', `Установка ${title}`, 0, 'подготовка');
    try {
      const id = await loaders.installLoader(type, mc, loaderVersion, (pct, detail) => {
        bus.progress('install', `Установка ${title}`, pct, detail);
      });
      return { id };
    } finally {
      setTimeout(() => bus.progress('install', '', -1, ''), 800);
    }
  });

  handle('game:play', (profileId) => launch.play(profileId));
  handle('game:kill', () => launch.kill());
  handle('game:state', () => launch.getState());

  handle('game:moveDir', async ({ targetDir } = {}) => {
    const st = launch.getState();
    if (st.status === 'running' || st.status === 'preparing') {
      throw new Error('Сначала закройте запущенную игру');
    }
    bus.progress('install', 'Перенос файлов игры', 0, 'подсчёт файлов');
    try {
      const res = await movedir.moveGameDir(targetDir, (pct, detail) =>
        bus.progress('install', 'Перенос файлов игры', pct, detail)
      );
      return { ...res, config: config.get() };
    } finally {
      setTimeout(() => bus.progress('install', '', -1, ''), 800);
    }
  });

  handle('java:detect', (force) => java.detect(Boolean(force)));

  handle('java:download', async ({ major } = {}) => {
    bus.progress('java', `Загрузка Java ${major}`, 0, 'подготовка');
    try {
      const exec = await java.downloadJava(major, (pct, detail) => bus.progress('java', `Загрузка Java ${major}`, pct, detail));
      return { path: exec, list: await java.detect(true) };
    } finally {
      setTimeout(() => bus.progress('java', '', -1, ''), 800);
    }
  });

  handle('dialog:pick', async ({ kind } = {}) => {
    const win = BrowserWindow.getFocusedWindow();
    if (kind === 'gameDir') {
      const res = await dialog.showOpenDialog(win, { title: 'Папка Minecraft', properties: ['openDirectory', 'createDirectory'] });
      return res.canceled ? null : res.filePaths[0];
    }
    if (kind === 'moveDir') {
      const res = await dialog.showOpenDialog(win, {
        title: 'Куда перенести файлы Minecraft',
        buttonLabel: 'Перенести сюда',
        properties: ['openDirectory', 'createDirectory'],
      });
      return res.canceled ? null : res.filePaths[0];
    }
    if (kind === 'java') {
      const res = await dialog.showOpenDialog(win, {
        title: 'Выберите java.exe',
        properties: ['openFile'],
        filters: [{ name: 'Java', extensions: ['exe'] }],
      });
      return res.canceled ? null : res.filePaths[0];
    }
    if (kind === 'skin') {
      const res = await dialog.showOpenDialog(win, {
        title: 'Выберите скин (PNG)',
        properties: ['openFile'],
        filters: [{ name: 'PNG-скин', extensions: ['png'] }],
      });
      return res.canceled ? null : res.filePaths[0];
    }
    return null;
  });

  handle('skin:preview', async ({ profileId, force } = {}) => {
    const profile = config.getProfile(profileId);
    if (!profile) throw new Error('Профиль не найден');
    return skins.resolvePreview(profile, Boolean(force));
  });

  handle('skin:setFile', async ({ profileId } = {}) => {
    const win = BrowserWindow.getFocusedWindow();
    const res = await dialog.showOpenDialog(win, {
      title: 'Выберите скин (PNG 64×64)',
      properties: ['openFile'],
      filters: [{ name: 'PNG-скин', extensions: ['png'] }],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const profile = config.getProfile(profileId);
    const dest = await skins.setSkinFromFile(profile, res.filePaths[0]);
    const updated = config.upsertProfile({
      id: profile.id,
      skin: { ...profile.skin, mode: 'file', file: dest },
    });
    bus.log('launcher', 'ok', 'Скин обновлён');
    return { profile: updated, preview: await skins.resolvePreview(updated, true) };
  });

  handle('skin:setNick', async ({ profileId, nick } = {}) => {
    const profile = config.getProfile(profileId);
    const updated = config.upsertProfile({
      id: profile.id,
      skin: { ...profile.skin, mode: 'auto', nick: String(nick || '').trim() },
    });
    return { profile: updated, preview: await skins.resolvePreview(updated, true) };
  });

  handle('skin:reset', async ({ profileId } = {}) => {
    const profile = config.getProfile(profileId);
    const updated = config.upsertProfile({ id: profile.id, skin: { mode: 'auto', nick: '', file: '' } });
    return { profile: updated, preview: await skins.resolvePreview(updated, true) };
  });

  handle('shell:open', async ({ target } = {}) => {
    const cfg = config.get();
    const map = {
      gameDir: cfg.gameDir,
      logs: paths.logsDir(),
      skins: paths.skinsDir(),
      data: paths.dataDir(),
      versions: path.join(cfg.gameDir, 'versions'),
      mods: path.join(cfg.gameDir, 'mods'),
    };
    const dir = map[target] || cfg.gameDir;
    await fsp.mkdir(dir, { recursive: true }).catch(() => {});
    await shell.openPath(dir);
    return dir;
  });

  handle('mods:search', (opts) => mods.search(opts || {}));
  handle('mods:versions', ({ projectId, mc, loader } = {}) => {
    if (!projectId) throw new Error('Не указан мод');
    return mods.versions(projectId, { mc, loader });
  });

  handle('mods:install', async ({ projectId, versionId, mc, loader } = {}) => {
    bus.progress('install', 'Установка мода', 0, 'подготовка');
    try {
      return await mods.install({
        projectId,
        versionId,
        mc,
        loader,
        onProgress: (pct, detail) => bus.progress('install', 'Установка мода', pct, detail),
      });
    } finally {
      setTimeout(() => bus.progress('install', '', -1, ''), 800);
    }
  });

  handle('mods:installed', () => mods.listInstalled());
  handle('mods:delete', (opts) => mods.remove(opts || {}));
  handle('mods:toggle', (opts) => mods.toggle(opts || {}));

  handle('shell:openLog', async ({ file } = {}) => {
    if (file && fs.existsSync(file)) await shell.openPath(file);
    else await shell.openPath(paths.logsDir());
    return true;
  });

  handle('window:minimize', () => BrowserWindow.getFocusedWindow()?.minimize());
  handle('window:maximize', () => {
    const win = BrowserWindow.getFocusedWindow();
    if (!win) return false;
    if (win.isMaximized()) win.unmaximize();
    else win.maximize();
    return win.isMaximized();
  });
  handle('window:close', () => BrowserWindow.getFocusedWindow()?.close());
}

module.exports = { register };
