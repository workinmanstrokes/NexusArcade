const zlib = require('node:zlib');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

/**
 * Generates a vibrant Neon Arcade Cabinet / Play Triangle PNG icon (fuchsia -> violet -> cyan).
 */
function createArcadeIconPng(size = 64) {
  const raw = Buffer.alloc(size * (size * 4 + 1));
  const half = (size - 1) / 2;
  const radius = size * 0.45;

  for (let y = 0; y < size; y++) {
    const rowOffset = y * (size * 4 + 1);
    raw[rowOffset] = 0;

    for (let x = 0; x < size; x++) {
      const px = rowOffset + 1 + x * 4;
      const dx = x - half;
      const dy = y - half;
      const maxAxis = Math.max(Math.abs(dx), Math.abs(dy));

      const cornerDist = Math.hypot(
        Math.max(0, Math.abs(dx) - size * 0.28),
        Math.max(0, Math.abs(dy) - size * 0.28)
      );
      if (cornerDist > size * 0.17 || maxAxis > radius) {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
        continue;
      }

      // Deep arcade violet-obsidian backdrop
      let r = 17;
      let g = 11;
      let b = 34;

      // Neon border glow
      if (cornerDist > size * 0.13) {
        const grad = x / size;
        r = Math.round(217 * (1 - grad) + 6 * grad);
        g = Math.round(70 * (1 - grad) + 182 * grad);
        b = Math.round(239 * (1 - grad) + 212 * grad);
      }

      // Glowing Arcade Play Triangle in center
      const nx = (x / size) * 2 - 1;
      const ny = (y / size) * 2 - 1;
      const inTriangle = nx >= -0.28 && nx <= 0.42 && Math.abs(ny) <= (0.44 - nx) * 0.68;

      if (inTriangle) {
        const t = (ny + 0.5) / 1.0;
        r = Math.round(244 * (1 - t) + 56 * t);
        g = Math.round(114 * (1 - t) + 189 * t);
        b = Math.round(250 * (1 - t) + 248 * t);
      }

      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
      raw[px + 3] = 255;
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;

  const compressed = zlib.deflateSync(raw);
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0))
  ]);
}

module.exports = { createArcadeIconPng };
