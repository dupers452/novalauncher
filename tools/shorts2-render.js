'use strict';
// Рендерит второй ролик (быстрый, 15 секунд) из tools/shorts2.html.
// Запуск: electron tools/shorts2-render.js [--preview]
const { app, BrowserWindow, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, '.shorts2');
const FRAMES = path.join(DIR, 'frames');
const PREVIEW = process.argv.includes('--preview');
const FPS = 30;
const DURATION = 16.2;

app.commandLine.appendSwitch('force-device-scale-factor', '1');

async function main() {
  nativeTheme.themeSource = 'dark';
  fs.mkdirSync(FRAMES, { recursive: true });

  const win = new BrowserWindow({
    width: 1080,
    height: 1920,
    show: false,
    frame: false,
    backgroundColor: '#040706',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(1080, 1920);
  await win.loadFile(path.join(ROOT, 'tools', 'shorts2.html'));
  win.showInactive();

  for (let i = 0; i < 200; i++) {
    const ready = await win.webContents.executeJavaScript('Boolean(window.__ready)', true);
    if (ready) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const js = (code) => win.webContents.executeJavaScript(code, true);
  const paint = async (t) => {
    await js(`(async () => {
      window.render(${t});
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    })()`);
    await new Promise((r) => setTimeout(r, 12));
  };
  const capture = async (file) => {
    const img = await win.webContents.capturePage();
    if (img.isEmpty()) throw new Error('пустой кадр');
    fs.writeFileSync(file, img.toJPEG(95));
  };

  if (PREVIEW) {
    const times = [0.7, 1.6, 3.2, 6.0, 9.0, 12.2, 14.4, 15.8];
    console.log('SIZE', (await win.webContents.capturePage()).getSize());
    for (const t of times) {
      await paint(t);
      await capture(path.join(DIR, `preview-${String(t).replace('.', '_')}.jpg`));
      console.log('PREVIEW', t);
    }
    app.exit(0);
    return;
  }

  const total = Math.round(DURATION * FPS);
  const t0 = Date.now();
  for (let i = 0; i < total; i++) {
    await paint(i / FPS);
    await capture(path.join(FRAMES, 'f_' + String(i + 1).padStart(5, '0') + '.jpg'));
    if (i % 60 === 0) console.log(`FRAME ${i + 1}/${total}`);
  }
  console.log('RENDER_DONE', total, 'frames in', ((Date.now() - t0) / 1000).toFixed(1), 's');
  app.exit(0);
}

app.whenReady().then(main).catch((err) => {
  console.error('RENDER_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
