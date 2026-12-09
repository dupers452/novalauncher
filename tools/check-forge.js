'use strict';
// Быстрая проверка запуска уже установленной Forge-сборки.
// Запуск: .\node_modules\.bin\electron.cmd tools/check-forge.js

const { app } = require('electron');
const path = require('path');

app.setName('NovaE2E');

async function main() {
  const config = require('../src/main/config');
  const bus = require('../src/main/bus');
  const launch = require('../src/main/launch');
  const versions = require('../src/main/versions');

  const gameDir = path.join(__dirname, '..', '.test-mc');
  config.update({ gameDir, javaPath: '' });

  const origLog = bus.log;
  bus.log = (channel, level, text) => {
    origLog(channel, level, text);
    console.log(`[${channel}|${level}] ${String(text).slice(0, 400)}`);
  };

  const installed = await versions.listInstalled();
  const id = installed.map((v) => v.id).find((v) => v.includes('forge'));
  if (!id) throw new Error('Forge-версия не найдена');
  console.log('VERSION', id);

  const resolved = await versions.resolveVersion(id);
  const lwjgl = resolved.libraries.filter((l) => /lwjgl/.test(l.name));
  console.log('LWJGL_LIBS', lwjgl.map((l) => l.name).join(' | '));

  const profile = config.getProfile(config.get().lastProfileId);
  config.upsertProfile({ id: profile.id, nick: 'ForgeTest', versionId: id, memoryMb: 2048 });

  const built = await launch.buildLaunch(config.getProfile(profile.id));
  console.log('MAIN_CLASS', built.args[built.args.length - 1 - 0]);
  const res = await launch.play(profile.id);
  console.log('PLAY_RESULT', JSON.stringify(res));

  await new Promise((r) => setTimeout(r, 45000));
  const st = launch.getState();
  console.log('LAUNCH_STATE', JSON.stringify(st));
  console.log(st.status === 'running' ? 'CHECK_FORGE_OK' : 'CHECK_FORGE_NOT_RUNNING');
  launch.kill();
  setTimeout(() => app.exit(0), 2500);
}

app.whenReady().then(main).catch((err) => {
  console.error('CHECK_FORGE_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
