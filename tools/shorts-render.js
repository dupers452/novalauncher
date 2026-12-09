'use strict';
// Рендерит кадры рекламного ролика из .shorts/shorts.html.
// Запуск: electron tools/shorts-render.js [--preview] [--fps=30]
const { app, BrowserWindow, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');

const ROOT = path.join(__dirname, '..');
const DIR = path.join(ROOT, '.shorts');
const FRAMES = path.join(DIR, 'frames');
const PREVIEW = process.argv.includes('--preview');
const FPS = Number((process.argv.find((a) => a.startsWith('--fps=')) || '--fps=30').split('=')[1]) || 30;
const DURATION = 26.4;

app.commandLine.appendSwitch('force-device-scale-factor', '1');

async function main() {
  nativeTheme.themeSource = 'dark';
  fs.mkdirSync(FRAMES, { recursive: true });

  const win = new BrowserWindow({
    width: 1080,
    height: 1920,
    show: false,
    frame: false,
    backgroundColor: '#06080b',
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });
  win.setContentSize(1080, 1920);
  await win.loadFile(path.join(ROOT, 'tools', 'shorts.html'));
  win.showInactive();

  // Ждём готовности картинок.
  for (let i = 0; i < 200; i++) {
    const ready = await win.webContents.executeJavaScript('Boolean(window.__ready)', true);
    if (ready) break;
    await new Promise((r) => setTimeout(r, 100));
  }

  const js = (code) => win.webContents.executeJavaScript(code, true);

  // Рендерим кадр и ждём два animation frame, чтобы compositor успел его отдать.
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
    return img.getSize();
  };

  if (PREVIEW) {
    const times = [0.6, 2.9, 5.2, 10.4, 13.6, 17.6, 21.0, 23.2, 25.4];
    const size = await capture(path.join(DIR, 'preview.png'));
    console.log('SIZE', size.width + 'x' + size.height);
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
    const t = i / FPS;
    await paint(t);
    await capture(path.join(FRAMES, 'f_' + String(i + 1).padStart(5, '0') + '.jpg'));
    if (i % 60 === 0) {
      const sec = ((Date.now() - t0) / 1000).toFixed(1);
      console.log(`FRAME ${i + 1}/${total} (${sec}s)`);
    }
  }
  console.log('RENDER_DONE', total, 'frames in', ((Date.now() - t0) / 1000).toFixed(1), 's');
  app.exit(0);
}

app.whenReady().then(main).catch((err) => {
  console.error('RENDER_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
