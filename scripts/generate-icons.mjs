import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const output = resolve(root, "public", "icons");
mkdirSync(output, { recursive: true });

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

const crc32 = (buffer) => {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

const chunk = (type, data) => {
  const typeBuffer = Buffer.from(type, "ascii");
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])));
  return Buffer.concat([length, typeBuffer, data, checksum]);
};

const png = (size, pixels) => {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header[8] = 8;
  header[9] = 6;
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * stride] = 0;
    pixels.copy(raw, y * stride + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([
    signature,
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const insideRounded = (x, y, left, top, width, height, radius) => {
  const right = left + width;
  const bottom = top + height;
  if (x < left || x >= right || y < top || y >= bottom) return false;
  const cx = Math.max(left + radius, Math.min(x + 0.5, right - radius));
  const cy = Math.max(top + radius, Math.min(y + 0.5, bottom - radius));
  return (x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 <= radius ** 2;
};

const makeIcon = (size) => {
  const pixels = Buffer.alloc(size * size * 4);
  const set = (x, y, rgb) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const offset = (y * size + x) * 4;
    pixels[offset] = rgb[0];
    pixels[offset + 1] = rgb[1];
    pixels[offset + 2] = rgb[2];
    pixels[offset + 3] = 255;
  };
  const scale = size / 512;
  const s = (value) => Math.round(value * scale);
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      set(x, y, [255, 255, 255]);
      if (insideRounded(x, y, s(106), s(104), s(300), s(304), s(76))) {
        set(x, y, [31, 30, 27]);
      }
      if (insideRounded(x, y, s(134), s(132), s(244), s(248), s(48))) {
        set(x, y, [255, 255, 255]);
      }
      if (
        insideRounded(x, y, s(134), s(132), s(244), s(248), s(48)) &&
        y < s(188)
      ) {
        set(x, y, [31, 30, 27]);
      }
      const loop =
        Math.abs(x - s(188)) <= s(9) && y >= s(90) && y <= s(157);
      const loopTwo =
        Math.abs(x - s(324)) <= s(9) && y >= s(90) && y <= s(157);
      if (loop || loopTwo) set(x, y, [31, 30, 27]);
    }
  }
  const bars = [
    { y: 224, width: 142, color: [80, 80, 80] },
    { y: 270, width: 108, color: [132, 132, 132] },
    { y: 316, width: 126, color: [184, 184, 184] },
  ];
  for (const bar of bars) {
    const top = s(bar.y);
    const height = s(22);
    const left = s(171);
    const right = s(171 + bar.width);
    for (let y = top; y < top + height; y += 1) {
      for (let x = left; x < right; x += 1) {
        if (insideRounded(x, y, left, top, right - left, height, s(11))) {
          set(x, y, bar.color);
        }
      }
    }
  }
  return png(size, pixels);
};

writeFileSync(resolve(output, "apple-touch-icon.png"), makeIcon(180));
writeFileSync(resolve(output, "icon-192.png"), makeIcon(192));
writeFileSync(resolve(output, "icon-512.png"), makeIcon(512));
console.log("Generated PWA icons.");
