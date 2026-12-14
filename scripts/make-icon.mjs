// Gera o ícone do aplicativo (apps/desktop/assets/icon.png e icon.ico) sem dependências: rasteriza com
// funções de distância e supersampling 3x3, e escreve o PNG na mão (zlib + CRC32).
// Uso: node scripts/make-icon.mjs
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { deflateSync } from "node:zlib";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "apps/desktop/assets");
const SIZE = 256; // espaço de desenho; os demais tamanhos são amostrados a partir dele

const clamp01 = (v) => Math.min(1, Math.max(0, v));
const mix = (a, b, t) => a + (b - a) * t;
const lerpColor = (c1, c2, t) => [mix(c1[0], c2[0], t), mix(c1[1], c2[1], t), mix(c1[2], c2[2], t)];

/** Distância assinada a um quadrado arredondado centrado em (cx, cy). */
function sdRoundBox(px, py, cx, cy, half, radius) {
  const qx = Math.abs(px - cx) - (half - radius);
  const qy = Math.abs(py - cy) - (half - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}
const sdCircle = (px, py, cx, cy, r) => Math.hypot(px - cx, py - cy) - r;

// Marca do Calixto: um "C" feito de nós ligados do canvas (as duas pontas do arco são nós) com uma faísca de IA dentro dele.
const CX = 124, CY = 128, ARC_R = 56, OPEN = Math.PI / 4; // abertura de 45 graus acima e abaixo do eixo horizontal
const END_NODES = [
  [CX + ARC_R * Math.cos(OPEN), CY - ARC_R * Math.sin(OPEN)],
  [CX + ARC_R * Math.cos(OPEN), CY + ARC_R * Math.sin(OPEN)],
];
const SPARK = [CX + 12, CY, 32]; // x, y, raio

/** Distância assinada ao traço do arco "C" (espessura 2*w), com pontas redondas nos nós. */
function sdArc(px, py, w) {
  const ang = Math.atan2(py - CY, px - CX);
  if (Math.abs(ang) >= OPEN) return Math.abs(Math.hypot(px - CX, py - CY) - ARC_R) - w;
  return Math.min(Math.hypot(px - END_NODES[0][0], py - END_NODES[0][1]), Math.hypot(px - END_NODES[1][0], py - END_NODES[1][1])) - w;
}
/** Cobertura (0..1) de uma faísca de 4 pontas: |x|^0.5 + |y|^0.5 = r^0.5. */
function sparkle(px, py, cx, cy, r) {
  const v = Math.sqrt(Math.abs(px - cx) / r) + Math.sqrt(Math.abs(py - cy) / r);
  return clamp01((1 - v) * r * 0.8 + 0.5);
}

/** Cor (RGBA 0..1) de um ponto da imagem. */
function shade(x, y) {
  const body = sdRoundBox(x, y, SIZE / 2, SIZE / 2, SIZE / 2 - 8, 56);
  if (body > 0.5) return [0, 0, 0, 0];
  let c = lerpColor([59, 130, 246], [109, 40, 217], clamp01((x + y) / (2 * SIZE))); // azul -> violeta
  const glow = clamp01(1 - Math.hypot(x - 70, y - 50) / 190); // luz vindo do canto superior esquerdo
  c = lerpColor(c, [255, 255, 255], 0.22 * glow * glow);
  c = lerpColor(c, [255, 255, 255], 0.22 * clamp01(1 - Math.abs(body + 2.5) / 2)); // borda de vidro
  const a = clamp01(0.5 - body);

  // sombra suave do arco, deslocada para baixo
  const shadow = sdArc(x, y - 7, 9);
  c = lerpColor(c, [24, 12, 80], 0.4 * clamp01(1 - Math.max(shadow, 0) / 15));

  // halo atrás da faísca
  const [sx, sy, sr] = SPARK;
  const halo = clamp01(1 - Math.hypot(x - sx, y - sy) / (sr * 1.7));
  c = lerpColor(c, [255, 240, 180], 0.3 * halo * halo);

  // arco: branco no alto, azul-gelo embaixo
  const arcColor = lerpColor([255, 255, 255], [165, 233, 252], clamp01((y - 80) / 96));
  c = lerpColor(c, arcColor, clamp01(0.5 - sdArc(x, y, 9)));

  // nós nas pontas do arco
  for (const [nx, ny] of END_NODES) {
    c = lerpColor(c, [255, 255, 255], clamp01(0.5 - sdCircle(x, y, nx, ny, 17)));
    c = lerpColor(c, [67, 56, 202], 0.95 * clamp01(0.5 - sdCircle(x, y, nx, ny, 7)));
  }

  // faísca dourada
  const cov = sparkle(x, y, sx, sy, sr);
  const spark = lerpColor([255, 252, 224], [251, 191, 36], clamp01(Math.hypot(x - sx, y - sy) / sr));
  c = lerpColor(c, spark, cov);
  return [c[0] / 255, c[1] / 255, c[2] / 255, a];
}

/** Rasteriza o ícone em `size` x `size` (RGBA, não pré-multiplicado). */
function render(size = SIZE) {
  const rgba = Buffer.alloc(size * size * 4);
  const SS = size >= 128 ? 3 : 5; // tamanhos pequenos pedem mais amostras para ficar nítidos
  const k = SIZE / size;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SS; sy++) {
        for (let sx = 0; sx < SS; sx++) {
          const [cr, cg, cb, ca] = shade((x + (sx + 0.5) / SS) * k, (y + (sy + 0.5) / SS) * k);
          r += cr * ca; g += cg * ca; b += cb * ca; a += ca;
        }
      }
      const n = SS * SS;
      const o = (y * size + x) * 4;
      rgba[o] = a ? Math.round((r / a) * 255) : 0;
      rgba[o + 1] = a ? Math.round((g / a) * 255) : 0;
      rgba[o + 2] = a ? Math.round((b / a) * 255) : 0;
      rgba[o + 3] = Math.round((a / n) * 255);
    }
  }
  return rgba;
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}
function encodePng(rgba, size = SIZE) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // 8 bits por canal
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0; // filtro "nenhum"
    rgba.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw, { level: 9 })), chunk("IEND", Buffer.alloc(0))]);
}
/** Imagem BMP (DIB 32 bpp, de baixo para cima, + máscara AND vazia) como o Windows espera em ícones pequenos. */
function encodeDib(rgba, size) {
  const header = Buffer.alloc(40);
  header.writeUInt32LE(40, 0);
  header.writeInt32LE(size, 4);
  header.writeInt32LE(size * 2, 8); // altura dobrada: pixels + máscara
  header.writeUInt16LE(1, 12);
  header.writeUInt16LE(32, 14);
  header.writeUInt32LE(size * size * 4, 20);
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4;
      const dst = ((size - 1 - y) * size + x) * 4;
      pixels[dst] = rgba[src + 2];
      pixels[dst + 1] = rgba[src + 1];
      pixels[dst + 2] = rgba[src];
      pixels[dst + 3] = rgba[src + 3];
    }
  }
  const maskRow = Math.ceil(size / 32) * 4;
  return Buffer.concat([header, pixels, Buffer.alloc(maskRow * size)]);
}

/** ICO com vários tamanhos: 16–128 em BMP e 256 em PNG (a combinação que o Windows lê em todas as versões). */
function encodeIco(images) {
  const head = Buffer.alloc(6);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach((img, i) => {
    const o = i * 16;
    dir[o] = img.size >= 256 ? 0 : img.size;
    dir[o + 1] = img.size >= 256 ? 0 : img.size;
    dir.writeUInt16LE(1, o + 4);
    dir.writeUInt16LE(32, o + 6);
    dir.writeUInt32LE(img.data.length, o + 8);
    dir.writeUInt32LE(offset, o + 12);
    offset += img.data.length;
  });
  return Buffer.concat([head, dir, ...images.map((i) => i.data)]);
}

mkdirSync(OUT, { recursive: true });
const png = encodePng(render(256), 256);
writeFileSync(join(OUT, "icon.png"), png);
const images = [16, 24, 32, 48, 64, 128].map((size) => ({ size, data: encodeDib(render(size), size) }));
images.push({ size: 256, data: png });
writeFileSync(join(OUT, "icon.ico"), encodeIco(images));
console.log(`icon.png (${png.length} bytes) e icon.ico (${images.length} tamanhos) gerados em ${OUT}`);
