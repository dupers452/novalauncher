'use strict';
// Собирает assets/icon.ico из assets/icon-256.png (PNG внутри ICO, Vista+).
// Исходная квадратная картинка — assets/icon.png, уменьшенная до 256×256
// версия лежит в assets/icon-256.png (формат ICO не хранит размеры > 256).
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', 'assets', 'icon-256.png');
const dst = path.join(__dirname, '..', 'assets', 'icon.ico');
const png = fs.readFileSync(src);

const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0); // reserved
header.writeUInt16LE(1, 2); // type = icon
header.writeUInt16LE(1, 4); // count

const entry = Buffer.alloc(16);
entry.writeUInt8(0, 0); // width 256 (0 = 256)
entry.writeUInt8(0, 1); // height 256
entry.writeUInt8(0, 2); // palette
entry.writeUInt8(0, 3); // reserved
entry.writeUInt16LE(1, 4); // planes
entry.writeUInt16LE(32, 6); // bpp
entry.writeUInt32LE(png.length, 8);
entry.writeUInt32LE(22, 12); // offset

fs.writeFileSync(dst, Buffer.concat([header, entry, png]));
console.log('icon.ico:', dst, png.length + 22, 'bytes');
