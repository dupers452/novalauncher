'use strict';
const { app, BrowserWindow, Menu, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const bus = require('./bus');
const paths = require('./paths');
const ipc = require('./ipc');

const isSmoke = process.argv.includes('--smoke');
const isDev = process.argv.includes('--dev');
const smokeProblems = [];

app.setName('Nova Launcher');

if (!isSmoke && !app.requestSingleInstanceLock()) {
  app.quit();
}

let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 800,
    minWidth: 980,
    minHeight: 640,
    show: false,
    frame: false,
    backgroundColor: '#0a0e13',
    title: 'Nova Launcher',
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });

  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  win.once('ready-to-show', () => {
    if (isSmoke) {
      win.setBackgroundThrottling(false);
      win.showInactive();
    } else {
      win.show();
    }
  });

  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    if (isSmoke) {
      console.log(`[renderer:${level}] ${message}`);
      if (level >= 2) smokeProblems.push(message);
    }
  });

  win.webContents.on('render-process-gone', (event, details) => {
    console.error('Renderer упал:', details.reason);
    if (isSmoke) smokeProblems.push('render-process-gone: ' + details.reason);
  });

  if (isDev) win.webContents.openDevTools({ mode: 'detach' });

  if (isSmoke) {
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          await win.webContents.executeJavaScript(
            `document.querySelector('.nav-item[data-page="home"]').click()`
          );
          await new Promise((r) => setTimeout(r, 500));
          const dom = await win.webContents.executeJavaScript(`(() => ({
            hero: document.querySelector('#hero-name')?.textContent,
            chips: document.querySelector('#hero-chips')?.textContent,
            profiles: document.querySelectorAll('.profile-item').length,
            java: document.querySelector('#java-label')?.textContent,
            page: document.querySelector('.page.active')?.dataset.page,
            versions: document.querySelectorAll('.version-row').length,
            log: document.querySelectorAll('.log-line').length,
          }))()`);
          console.log('SMOKE_DOM ' + JSON.stringify(dom));

          const shot = async (name) => {
            const image = await win.webContents.capturePage();
            fs.writeFileSync(path.join(__dirname, '..', '..', `.smoke-${name}.png`), image.toPNG());
          };
          await shot('home');

          for (const [page, wait] of [['versions', 1800], ['mods', 3500], ['skins', 900], ['settings', 500]]) {
            await win.webContents.executeJavaScript(
              `document.querySelector('.nav-item[data-page="${page}"]').click()`
            );
            await new Promise((r) => setTimeout(r, wait));
            await shot(page);
          }

          const rows = await win.webContents.executeJavaScript(
            `document.querySelectorAll('.version-row').length`
          );
          console.log('SMOKE_VERSIONS ' + rows);
        } catch (err) {
          smokeProblems.push('smoke-js: ' + err.message);
        }
        console.log(`SMOKE_RESULT ${smokeProblems.length === 0 ? 'OK' : 'FAIL'}`);
        smokeProblems.forEach((m) => console.log('SMOKE_PROBLEM ' + m));
        app.exit(smokeProblems.length === 0 ? 0 : 1);
      }, 3500);
    });
  }

  win.on('closed', () => {
    win = null;
  });
}

app.whenReady().then(async () => {
  nativeTheme.themeSource = 'dark';
  Menu.setApplicationMenu(null);

  for (const dir of [paths.dataDir(), paths.metaDir(), paths.logsDir(), paths.skinsDir()]) {
    try {
      fs.mkdirSync(dir, { recursive: true });
    } catch {
      /* игнорируем */
    }
  }

  ipc.register();
  bus.setWindow(null);
  createWindow();
  bus.setWindow(win);

  bus.send('window:show');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
      bus.setWindow(win);
    }
  });
});

app.on('second-instance', () => {
  if (win) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
