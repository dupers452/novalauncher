'use strict';
// Проверка переноса папки игры на другой путь.
// Запуск: .\node_modules\.bin\electron.cmd tools/e2e-move.js

const { app } = require('electron');
const path = require('path');
const fs = require('fs');

app.setName('NovaE2E');

function write(file, size, seed) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const buf = Buffer.alloc(size);
  for (let i = 0; i < size; i++) buf[i] = (i * 31 + seed) % 251;
  fs.writeFileSync(file, buf);
  return buf;
}

async function main() {
  const config = require('../src/main/config');
  const { moveGameDir } = require('../src/main/movedir');

  const root = path.join(__dirname, '..');
  const src = path.join(root, '.test-move-src');
  const dst = path.join(root, '.test-move-dst');
  fs.rmSync(src, { recursive: true, force: true });
  fs.rmSync(dst, { recursive: true, force: true });

  const expected = {
    'versions/1.20.1/1.20.1.jar': write(path.join(src, 'versions/1.20.1/1.20.1.jar'), 2 * 1024 * 1024, 3),
    'libraries/com/example/lib/1.0/lib-1.0.jar': write(path.join(src, 'libraries/com/example/lib/1.0/lib-1.0.jar'), 300 * 1024, 7),
    'assets/objects/ab/cdef': write(path.join(src, 'assets/objects/ab/cdef'), 64 * 1024, 11),
    'mods/example-mod.jar': write(path.join(src, 'mods/example-mod.jar'), 128 * 1024, 13),
  };
  fs.mkdirSync(path.join(src, 'saves/empty-world'), { recursive: true });

  config.update({ gameDir: src });

  const res = await moveGameDir(dst, (pct, detail) => {
    if (Math.round(pct) % 25 === 0) console.log(`PROGRESS ${Math.round(pct)}% ${detail}`);
  });
  console.log('MOVE_RESULT', JSON.stringify(res));

  for (const [rel, buf] of Object.entries(expected)) {
    const file = path.join(dst, rel);
    if (!fs.existsSync(file)) throw new Error('Нет файла: ' + rel);
    if (!fs.readFileSync(file).equals(buf)) throw new Error('Содержимое не совпадает: ' + rel);
  }
  if (!fs.existsSync(path.join(dst, 'saves/empty-world'))) throw new Error('Не перенесена пустая папка');
  const left = fs.readdirSync(src);
  if (left.length) throw new Error('В старой папке остались файлы: ' + left.join(', '));
  if (path.resolve(config.get().gameDir) !== path.resolve(dst)) throw new Error('Конфиг не обновился');

  // Непустая папка назначения должна отклоняться.
  write(path.join(dst, 'occupied.txt'), 10, 1);
  let refused = false;
  try {
    await moveGameDir(dst);
  } catch {
    refused = true;
  }
  if (!refused) throw new Error('Непустая папка назначения не была отклонена');

  fs.rmSync(src, { recursive: true, force: true });
  fs.rmSync(dst, { recursive: true, force: true });
  console.log('E2E_MOVE_OK');
  app.exit(0);
}

app.whenReady().then(main).catch((err) => {
  console.error('E2E_MOVE_FAIL', err && err.stack ? err.stack : err);
  app.exit(1);
});
