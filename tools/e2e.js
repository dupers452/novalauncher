'use strict';
// E2E-проверка: установка Minecraft 1.20.1, сборка команды и реальный запуск.
// Запуск: .\node_modules\.bin\electron.cmd tools/e2e.js

const { app } = require('electron');
const path = require('path');

app.setName('NovaE2E');

async function main() {
  const config = require('../src/main/config');
  const bus = require('../src/main/bus');
  const install = require('../src/main/install');
  const launch = require('../src/main/launch');
  const versions = require('../src/main/versions');

  const gameDir = path.join(__dirname, '..', '.test-mc');
  config.update({ gameDir, javaPath: '' });

  const origLog = bus.log;
  bus.log = (channel, level, text) => {
    origLog(channel, level, text);
    console.log(`[${channel}|${level}] ${String(text).slice(0, 260)}`);
  };

  const t0 = Date.now();
  let last = -1;
  console.log('E2E: установка 1.20.1 в', gameDir);
  await install.installVanilla('1.20.1', {
    onProgress: (pct, detail) => {
      const rounded = Math.floor(pct / 10) * 10;
      if (rounded !== last) {
        last = rounded;
        console.log(`PROGRESS ${Math.round(pct)}% — ${detail || ''} (${((Date.now() - t0) / 1000).toFixed(0)} c)`);
      }
    },
  });

  const installed = await versions.listInstalled();
  console.log('INSTALLED', installed.map((v) => v.id).join(', '));

  const profile = config.getProfile(config.get().lastProfileId);
  config.upsertProfile({
    id: profile.id,
    nick: 'NovaTest',
    versionId: '1.20.1',
    loader: { type: 'vanilla', loaderVersion: '' },
    memoryMb: 2048,
  });

  const built = await launch.buildLaunch(config.getProfile(profile.id));
  console.log('JAVA', built.javaInfo.path, 'major=' + built.javaInfo.major);
  console.log('CLASSPATH_ENTRIES', built.args.filter((a) => a.endsWith('.jar')).length);
  console.log('TAIL_ARGS', built.args.slice(-14).join(' '));
  console.log('CWD', built.cwd);

  console.log('E2E: запуск игры');
  const res = await launch.play(profile.id);
  console.log('PLAY_RESULT', JSON.stringify(res));

  await new Promise((r) => setTimeout(r, 45000));
  const st = launch.getState();
  console.log('LAUNCH_STATE', JSON.stringify(st));
  console.log(st.status === 'running' ? 'E2E_OK_GAME_RUNNING' : 'E2E_GAME_NOT_RUNNING');

  launch.kill();
  setTimeout(() => app.exit(0), 2500);
}

app.whenReady().then(main).catch((err) => {
  console.error('E2E_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
