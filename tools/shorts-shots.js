'use strict';
// Снимает экраны лаунчера для рекламного ролика (tools/shorts.js).
// Запуск: .\node_modules\.bin\electron.cmd tools/shorts-shots.js
const { app, BrowserWindow, Menu, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, '.shorts', 'shots');
const GAME = path.join(ROOT, '.shorts', 'game');

app.setName('NovaShots');

function seedConfig() {
  const dataDir = app.getPath('userData');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(path.join(dataDir, 'skins'), { recursive: true });
  fs.mkdirSync(path.join(GAME, 'mods'), { recursive: true });

  // Делаем вид, что 1.20.1 и Fabric уже установлены: создаём минимальные
  // метаданные версий, чтобы интерфейс показывал «Играть», а не «не установлена».
  const mkVersion = (id, json) => {
    const dir = path.join(GAME, 'versions', id);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, id + '.json'), JSON.stringify(json, null, 2), 'utf8');
    const jar = path.join(dir, id + '.jar');
    if (!fs.existsSync(jar)) fs.writeFileSync(jar, Buffer.alloc(2048));
  };
  mkVersion('1.20.1', {
    id: '1.20.1',
    type: 'release',
    releaseTime: '2023-06-12T13:25:51+00:00',
    mainClass: 'net.minecraft.client.main.Main',
    javaVersion: { majorVersion: 17 },
  });
  mkVersion('fabric-loader-0.16.5-1.20.1', {
    id: 'fabric-loader-0.16.5-1.20.1',
    type: 'release',
    inheritsFrom: '1.20.1',
    releaseTime: '2023-06-12T13:25:51+00:00',
    mainClass: 'net.fabricmc.loader.impl.launch.knot.KnotClient',
    javaVersion: { majorVersion: 17 },
  });

  // Скин пользователя из обычного профиля, если он есть.
  const userSkin = path.join(app.getPath('appData'), 'Nova Launcher', 'skins', 'p_a8bffe63.png');
  const demoSkin = path.join(dataDir, 'skins', 'p_demo.png');
  let skin = { mode: 'auto', file: '', nick: 'dupers452' };
  if (fs.existsSync(userSkin)) {
    fs.copyFileSync(userSkin, demoSkin);
    skin = { mode: 'file', file: demoSkin, nick: 'dupers452' };
  }

  const cfg = {
    configVersion: 2,
    gameDir: GAME,
    javaPath: '',
    memoryMb: 8192,
    jvmArgs:
      '-XX:+UseG1GC -XX:+ParallelRefProcEnabled -XX:MaxGCPauseMillis=200 -XX:+UnlockExperimentalVMOptions ' +
      '-XX:+DisableExplicitGC -XX:G1NewSizePercent=30 -XX:G1MaxNewSizePercent=40 -XX:G1HeapRegionSize=8M ' +
      '-XX:G1ReservePercent=20 -XX:G1HeapWastePercent=5 -XX:G1MixedGCCountTarget=4 -XX:InitiatingHeapOccupancyPercent=15 ' +
      '-XX:G1MixedGCLiveThresholdPercent=90 -XX:G1RSetUpdatingPauseTimePercent=5 -XX:SurvivorRatio=32 ' +
      '-XX:+PerfDisableSharedMem -XX:MaxTenuringThreshold=1',
    width: 1280,
    height: 720,
    fullscreen: false,
    closeOnLaunch: false,
    autoJava: true,
    showSnapshots: false,
    lastPage: 'home',
    lastProfileId: 'p_demo',
    profiles: [
      {
        id: 'p_demo',
        name: 'dupers452',
        nick: 'dupers452',
        versionId: '1.20.1',
        loader: { type: 'fabric', loaderVersion: '0.16.5' },
        skin,
        memoryMb: null,
        javaPath: '',
        jvmArgs: '',
        width: null,
        height: null,
        createdAt: Date.now(),
        lastPlayed: Date.now() - 1000 * 60 * 42,
      },
    ],
  };
  fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify(cfg, null, 2), 'utf8');
}

async function main() {
  seedConfig();
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);

  const ipc = require('../src/main/ipc');
  const bus = require('../src/main/bus');
  const paths = require('../src/main/paths');

  for (const dir of [paths.dataDir(), paths.metaDir(), paths.logsDir(), paths.skinsDir()]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  ipc.register();
  bus.setWindow(null);

  const win = new BrowserWindow({
    width: 1440,
    height: 900,
    show: false,
    frame: false,
    backgroundColor: '#0a0e13',
    webPreferences: {
      preload: path.join(ROOT, 'src', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
      backgroundThrottling: false,
    },
  });
  bus.setWindow(win);
  await win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  win.showInactive();

  const js = (code) => win.webContents.executeJavaScript(code, true);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));

  await wait(2600);
  await js(`document.querySelector('#toasts').innerHTML='';`);
  // Свёрнутая консоль и нормальная версия в заголовке — для красивого кадра.
  await js(`(() => {
    const v = document.querySelector('#tb-version');
    if (v) v.textContent = 'v1.0.0';
    const c = document.querySelector('#btn-console-toggle');
    const con = document.querySelector('#console');
    if (c && con && !con.classList.contains('collapsed')) c.click();
  })()`);
  await wait(500);

  const shot = async (name) => {
    const img = await win.webContents.capturePage();
    fs.writeFileSync(path.join(OUT, name + '.png'), img.toPNG());
    console.log('SHOT', name, img.getSize().width + 'x' + img.getSize().height);
  };

  // Главная
  await js(`document.querySelector('.nav-item[data-page="home"]').click()`);
  await wait(1200);
  await js(`(() => {
    const el = document.querySelector('#hero-stats');
    if (el && !el.dataset.demo) {
      el.dataset.demo = '1';
      el.innerHTML = '<div class="stat"><b>1.20.1</b><span>версия</span></div><div class="stat"><b>Fabric</b><span>загрузчик</span></div><div class="stat"><b>8 ГБ</b><span>память</span></div>';
    }
  })()`);
  await wait(400);
  await shot('home');

  // Версии: показываем 1.20.1 и список
  await js(`document.querySelector('.nav-item[data-page="versions"]').click()`);
  await wait(1600);
  await js(`(() => {
    const inp = document.querySelector('#version-search');
    inp.value = '1.20';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(900);
  await shot('versions');
  await js(`(() => {
    const inp = document.querySelector('#version-search');
    inp.value = '';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
    const ld = document.querySelector('#loader-type');
    ld.value = 'fabric';
    ld.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(900);
  await shot('versions-loader');
  await js(`(() => {
    const b = document.querySelector('#version-filter [data-filter="installed"]');
    if (b) b.click();
  })()`);
  await wait(700);
  await shot('versions-installed');
  await js(`(() => {
    const b = document.querySelector('#version-filter [data-filter="release"]');
    if (b) b.click();
    const ld = document.querySelector('#loader-type');
    ld.value = 'vanilla';
    ld.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(500);

  // Моды: поиск и установка Sodium
  await js(`document.querySelector('.nav-item[data-page="mods"]').click()`);
  await wait(4200);
  await js(`(() => {
    const inp = document.querySelector('#mod-search');
    inp.value = 'sodium';
    inp.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await wait(3400);
  await shot('mods');
  const installed = await js(`(() => {
    const btn = document.querySelector('#mods-list [data-install-mod]');
    if (!btn) return 'no button';
    btn.click();
    return btn.dataset.modTitle;
  })()`);
  console.log('INSTALL_CLICK', installed);
  await wait(5000);
  await shot('mods-installed');
  await js(`(() => {
    const card = document.querySelector('#mods-list .mod-card');
    if (card) card.click();
  })()`);
  await wait(2200);
  await shot('mods-modal');
  await js(`(() => { const b = document.querySelector('#modal-root [data-close]'); if (b) b.click(); })()`);
  await wait(300);

  // Настройки с кнопкой переноса
  await js(`document.querySelector('.nav-item[data-page="settings"]').click()`);
  await wait(900);
  await shot('settings');

  // Скины
  await js(`document.querySelector('.nav-item[data-page="skins"]').click()`);
  await wait(900);
  await shot('skins');

  app.exit(0);
}

app.whenReady().then(main).catch((err) => {
  console.error('SHOTS_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
