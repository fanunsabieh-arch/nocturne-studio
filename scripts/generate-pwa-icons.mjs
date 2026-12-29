import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const __dirname = dirname(fileURLToPath(import.meta.url));
const publicDir = resolve(__dirname, '../public');
mkdirSync(publicDir, { recursive: true });

// Minimal zero-dependency PNG encoder (RGBA 8-bit)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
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

function encodePng(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4 + 1;
  const raw = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0; // filter None
    rgba.copy(raw, y * stride + 1, y * width * 4, (y + 1) * width * 4);
  }

  const idat = deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', idat),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function mix(a, b, t) {
  return a + (b - a) * t;
}

function sdRoundedBox(px, py, bx, by, r) {
  const qx = Math.abs(px) - bx + r;
  const qy = Math.abs(py) - by + r;
  return (
    Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) +
    Math.min(Math.max(qx, qy), 0) -
    r
  );
}

/**
 * Renders the Nocturne Studio icon:
 * Deep obsidian studio surface + subtle indigo ambient halo + warm amber DAW waveform bars.
 */
function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const bars = [
    { cx: -0.27, halfH: 0.14, color: [124, 140, 248] },
    { cx: -0.135, halfH: 0.26, color: [165, 180, 252] },
    { cx: 0.0, halfH: 0.34, color: [229, 169, 82] },
    { cx: 0.135, halfH: 0.22, color: [243, 200, 125] },
    { cx: 0.27, halfH: 0.15, color: [124, 140, 248] },
  ];
  const barHalfW = 0.042;
  const barRadius = 0.042;
  const aa = 1.5 / size;

  for (let y = 0; y < size; y++) {
    const ny = (y + 0.5) / size - 0.5;
    for (let x = 0; x < size; x++) {
      const nx = (x + 0.5) / size - 0.5;

      // Subtle vertical obsidian gradient (#121520 -> #0B0C10)
      const gradT = clamp((ny + 0.5), 0, 1);
      let r = mix(20, 12, gradT);
      let g = mix(23, 13, gradT);
      let b = mix(33, 18, gradT);

      // Soft ambient indigo/amber radial studio glow
      const dCenter = Math.hypot(nx, ny);
      const glow = Math.exp(-dCenter * dCenter * 7.5);
      r += 28 * glow;
      g += 24 * glow;
      b += 54 * glow;

      // Subtle concentric inner ring
      const ringDist = Math.abs(dCenter - 0.39);
      const ringAlpha = clamp(1 - ringDist / (0.008 + aa), 0, 1) * 0.28;
      r = mix(r, 124, ringAlpha);
      g = mix(g, 140, ringAlpha);
      b = mix(b, 248, ringAlpha);

      // Warm amber/indigo studio waveform pills
      for (const bar of bars) {
        const d = sdRoundedBox(nx - bar.cx, ny, barHalfW, bar.halfH, barRadius);
        const alpha = clamp(0.5 - d / aa, 0, 1);
        if (alpha > 0) {
          const highlight = clamp(1 - (ny + bar.halfH) / (2 * bar.halfH), 0, 1) * 0.18;
          const br = clamp(bar.color[0] + 255 * highlight, 0, 255);
          const bg = clamp(bar.color[1] + 255 * highlight, 0, 255);
          const bb = clamp(bar.color[2] + 255 * highlight, 0, 255);
          r = mix(r, br, alpha);
          g = mix(g, bg, alpha);
          b = mix(b, bb, alpha);
        }
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(clamp(r, 0, 255));
      rgba[idx + 1] = Math.round(clamp(g, 0, 255));
      rgba[idx + 2] = Math.round(clamp(b, 0, 255));
      rgba[idx + 3] = 255;
    }
  }

  return encodePng(size, size, rgba);
}

const svgIcon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#151926"/>
      <stop offset="100%" stop-color="#0C0D12"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="48%">
      <stop offset="0%" stop-color="#7C8CF8" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="#7C8CF8" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="512" height="512" rx="112" fill="url(#bg)"/>
  <circle cx="256" cy="256" r="220" fill="url(#glow)"/>
  <circle cx="256" cy="256" r="198" fill="none" stroke="#7C8CF8" stroke-opacity="0.22" stroke-width="5"/>
  <rect x="97" y="184" width="42" height="144" rx="21" fill="#7C8CF8"/>
  <rect x="166" y="123" width="42" height="266" rx="21" fill="#A5B4FC"/>
  <rect x="235" y="82" width="42" height="348" rx="21" fill="#E5A952"/>
  <rect x="304" y="143" width="42" height="226" rx="21" fill="#F3C87D"/>
  <rect x="373" y="179" width="42" height="154" rx="21" fill="#7C8CF8"/>
</svg>
`;

writeFileSync(resolve(publicDir, 'icon.svg'), svgIcon, 'utf8');
writeFileSync(resolve(publicDir, 'apple-touch-icon.png'), renderIconPng(180));
writeFileSync(resolve(publicDir, 'icon-192.png'), renderIconPng(192));
writeFileSync(resolve(publicDir, 'icon-512.png'), renderIconPng(512));

console.log('[generate-pwa-icons] Generated icon.svg, apple-touch-icon.png (180), icon-192.png, icon-512.png');
