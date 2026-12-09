'use strict';
// Проверка каталога модов: поиск, установка с зависимостями, список, удаление.
// Запуск: .\node_modules\.bin\electron.cmd tools/e2e-mods.js

const { app } = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('NovaE2E');

async function main() {
  const config = require('../src/main/config');
  const mods = require('../src/main/mods');

  const gameDir = path.join(__dirname, '..', '.test-mods');
  config.update({ gameDir, javaPath: '' });

  const res = await mods.search({ query: 'Iris Shaders', mc: '1.20.1', loader: 'fabric' });
  console.log('SEARCH_TOTAL', res.total, 'FIRST', res.hits[0] && res.hits[0].title);
  const hit = res.hits.find((h) => /iris/i.test(h.title)) || res.hits[0];
  if (!hit) throw new Error('Ничего не найдено');

  const versions = await mods.versions(hit.id, { mc: '1.20.1', loader: 'fabric' });
  console.log('VERSIONS', versions.length, 'LATEST', versions[0] && versions[0].name);

  const installed = await mods.install({
    projectId: hit.id,
    mc: '1.20.1',
    loader: 'fabric',
    onProgress: (pct, detail) => {
      if (Math.round(pct) % 20 === 0) console.log(`PROGRESS ${Math.round(pct)}% ${detail}`);
    },
  });
  console.log('INSTALLED_FILES', JSON.stringify(installed.files));

  const list = await mods.listInstalled();
  console.log('LIST', JSON.stringify(list.map((m) => `${m.name} ${m.version}`)));

  for (const m of list) await mods.remove({ file: m.file });
  console.log('AFTER_DELETE', (await mods.listInstalled()).length);
  fs.rmSync(gameDir, { recursive: true, force: true });

  console.log('E2E_MODS_OK');
  app.exit(0);
}

app.whenReady().then(main).catch((err) => {
  console.error('E2E_MODS_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
