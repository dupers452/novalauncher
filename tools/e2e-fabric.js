'use strict';
// E2E для Fabric: установка профиля, сборка команды и запуск.
// Запуск: .\node_modules\.bin\electron.cmd tools/e2e-fabric.js

const { app } = require('electron');
const path = require('path');

app.setName('NovaE2E');

async function main() {
  const config = require('../src/main/config');
  const bus = require('../src/main/bus');
  const loaders = require('../src/main/loaders');
  const launch = require('../src/main/launch');

  const gameDir = path.join(__dirname, '..', '.test-mc');
  config.update({ gameDir, javaPath: '' });

  const origLog = bus.log;
  bus.log = (channel, level, text) => {
    origLog(channel, level, text);
    console.log(`[${channel}|${level}] ${String(text).slice(0, 300)}`);
  };

  const mc = '1.20.1';
  const list = await loaders.listFabric(mc);
  const loaderVersion = (list.find((v) => v.stable) || list[0]).version;
  console.log('FABRIC_LOADER', loaderVersion);

  const id = await loaders.installLoader('fabric', mc, loaderVersion, (pct, detail) => {
    console.log(`PROGRESS ${Math.round(pct)}% — ${detail || ''}`);
  });
  console.log('INSTALLED_ID', id);

  const profile = config.getProfile(config.get().lastProfileId);
  config.upsertProfile({
    id: profile.id,
    nick: 'FabricTest',
    versionId: id,
    loader: { type: 'fabric', loaderVersion },
    memoryMb: 2048,
  });

  const res = await launch.play(profile.id);
  console.log('PLAY_RESULT', JSON.stringify(res));

  await new Promise((r) => setTimeout(r, 45000));
  const st = launch.getState();
  console.log('LAUNCH_STATE', JSON.stringify(st));
  console.log(st.status === 'running' ? 'E2E_FABRIC_OK' : 'E2E_FABRIC_NOT_RUNNING');
  launch.kill();
  setTimeout(() => app.exit(0), 2500);
}

app.whenReady().then(main).catch((err) => {
  console.error('E2E_FABRIC_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
