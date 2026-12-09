'use strict';
// E2E для загрузчика Forge: установка, сборка команды и запуск.
// Запуск: .\node_modules\.bin\electron.cmd tools/e2e-forge.js

const { app } = require('electron');
const path = require('path');

app.setName('NovaE2E');

async function main() {
  const config = require('../src/main/config');
  const bus = require('../src/main/bus');
  const loaders = require('../src/main/loaders');
  const launch = require('../src/main/launch');
  const versions = require('../src/main/versions');

  const gameDir = path.join(__dirname, '..', '.test-mc');
  config.update({ gameDir, javaPath: '' });

  const origLog = bus.log;
  bus.log = (channel, level, text) => {
    origLog(channel, level, text);
    console.log(`[${channel}|${level}] ${String(text).slice(0, 300)}`);
  };

  const mc = '1.20.1';
  console.log('E2E-FORGE: получаю список версий Forge');
  const list = await loaders.listForge(mc);
  console.log('FORGE_VERSIONS', list.slice(0, 5).join(', '), `(всего ${list.length})`);
  const forgeVersion = list[0];

  const t0 = Date.now();
  const id = await loaders.installLoader('forge', mc, forgeVersion, (pct, detail) => {
    console.log(`PROGRESS ${Math.round(pct)}% — ${detail || ''} (${((Date.now() - t0) / 1000).toFixed(0)} c)`);
  });
  console.log('INSTALLED_ID', id);
  console.log('ALL_VERSIONS', (await versions.listInstalled()).map((v) => v.id).join(', '));

  const profile = config.getProfile(config.get().lastProfileId);
  config.upsertProfile({
    id: profile.id,
    nick: 'ForgeTest',
    versionId: id,
    loader: { type: 'forge', loaderVersion: forgeVersion },
    memoryMb: 2048,
  });

  const built = await launch.buildLaunch(config.getProfile(profile.id));
  console.log('MAIN_CLASS', built.args.find((a) => a.startsWith('cpw.') || a.startsWith('net.minecraftforge')));
  console.log('PLAY...');
  const res = await launch.play(profile.id);
  console.log('PLAY_RESULT', JSON.stringify(res));

  await new Promise((r) => setTimeout(r, 60000));
  const st = launch.getState();
  console.log('LAUNCH_STATE', JSON.stringify(st));
  console.log(st.status === 'running' ? 'E2E_FORGE_OK' : 'E2E_FORGE_NOT_RUNNING');
  launch.kill();
  setTimeout(() => app.exit(0), 2500);
}

app.whenReady().then(main).catch((err) => {
  console.error('E2E_FORGE_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
