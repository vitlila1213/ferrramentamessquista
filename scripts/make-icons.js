// Gera os ícones PNG do PWA sem dependências externas (node scripts/make-icons.js)
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';

const OUT = path.resolve('public/icons');
fs.mkdirSync(OUT, { recursive: true });

const M = [[146,360],[146,152],[180,152],[256,272],[332,152],[366,152],[366,360],[326,360],[326,226],[256,334],[186,226],[186,360]];
const inPoly = (x, y, poly) => {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};
const BG = [15, 15, 16], GOLD = [212, 166, 74];

function sample(x, y, maskable) {
  // coordenadas no espaço 512
  if (maskable) { x = (x - 256) / 0.78 + 256; y = (y - 256) / 0.78 + 256; }
  const r = Math.hypot(x - 256, y - 256);
  if (Math.abs(r - 196) <= 9 || inPoly(x, y, M)) return [...GOLD, 255];
  if (!maskable) {
    const rx = 112, cx = Math.min(Math.max(x, rx), 512 - rx), cy = Math.min(Math.max(y, rx), 512 - rx);
    if (Math.hypot(x - cx, y - cy) > rx) return [0, 0, 0, 0];
  }
  return [...BG, 255];
}

function png(size, maskable) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const s = 512 / size;
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const acc = [0, 0, 0, 0];
      for (const [ox, oy] of [[0.25,0.25],[0.75,0.25],[0.25,0.75],[0.75,0.75]]) {
        const c = sample((x + ox) * s, (y + oy) * s, maskable);
        for (let k = 0; k < 4; k++) acc[k] += c[k] / 4;
      }
      const o = y * (size * 4 + 1) + 1 + x * 4;
      for (let k = 0; k < 4; k++) raw[o + k] = Math.round(acc[k]);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

fs.writeFileSync(path.join(OUT, 'icon-192.png'), png(192, false));
fs.writeFileSync(path.join(OUT, 'icon-512.png'), png(512, false));
fs.writeFileSync(path.join(OUT, 'maskable-512.png'), png(512, true));
console.log('Ícones gerados em public/icons');
