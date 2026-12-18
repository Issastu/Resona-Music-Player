#!/usr/bin/env node
/**
 * Resona — brand raster build.
 *
 * Regenerates, from the hand-built SVG sources in brand/:
 *   brand/png/*                 PNG exports of every deliverable
 *   brand/explorations/*.png    one render per rejected concept
 *   brand/brand-sheet.svg/.png  presentation board (composed from the sources; labels are Geist outlines)
 *   build/icon.png              1024 px app icon
 *   build/icon.ico              multi-resolution Windows icon (16–256, PNG-compressed entries)
 *   build/tray-16.png, tray-32.png            silver tray glyph (dark taskbar)
 *   build/tray-16-ink.png, tray-32-ink.png    ink tray glyph (light taskbar)
 *
 * Usage (from the project root):  node scripts/build-icons.mjs
 * Only dependency: @resvg/resvg-js. Geist is read from @fontsource-variable/geist (woff2, decoded below
 * with Node's built-in Brotli because resvg 2.6 cannot load woff2).
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { brotliDecompressSync } from 'node:zlib';

const require = createRequire(import.meta.url);
const { Resvg } = require('@resvg/resvg-js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BRAND = path.join(ROOT, 'brand');
const PNG = path.join(BRAND, 'png');
const EXPL = path.join(BRAND, 'explorations');
const BUILD = path.join(ROOT, 'build');
const GEIST = path.join(ROOT, 'node_modules/@fontsource-variable/geist/files/geist-latin-wght-normal.woff2');

const C = {
  ink: '#0D0E10', graphite: '#16171A', silver: '#E6E4DF', muted: '#A9ABB0',
  cyan: '#3AD7EA', deep: '#0B8FA6', light: '#F4F3F0', inkOnLight: '#141518', line: '#2A2C31',
};

/* ------------------------------------------------------------------ rendering helpers */

const read = (f) => fs.readFileSync(path.join(BRAND, f), 'utf8');
const rel = (p) => path.relative(ROOT, p).split(path.sep).join('/');
const written = [];

function render(svg, width) {
  const r = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false }, logLevel: 'off' });
  return r.render();
}
function writeFile(p, data) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, data);
  written.push(rel(p));
}
function writePng(p, svg, width) {
  const img = render(svg, width);
  writeFile(p, img.asPng());
  return img;
}
/** Split a source SVG into its viewBox and inner markup (title dropped) for composition. */
function parts(svg) {
  const m = svg.match(/<svg\b[^>]*viewBox="([^"]+)"[^>]*>([\s\S]*)<\/svg>/);
  if (!m) throw new Error('SVG without viewBox');
  const vb = m[1].trim().split(/[\s,]+/).map(Number);
  return { vb, w: vb[2], h: vb[3], inner: m[2].replace(/<title>[\s\S]*?<\/title>/g, '').trim() };
}
/** Place a source SVG at (x, y) with the given width (height follows the aspect ratio). */
function place(svg, x, y, width, extra = '') {
  const p = parts(svg);
  const h = (width * p.h) / p.w;
  return `<svg x="${x}" y="${y}" width="${width}" height="${r2(h)}" viewBox="${p.vb.join(' ')}"${extra}>${p.inner}</svg>`;
}
const r2 = (v) => Math.round(v * 100) / 100;

/* ------------------------------------------------------------------ 1. validate sources */

const SOURCES = [
  'resona-symbol.svg', 'resona-symbol-dark.svg', 'resona-symbol-light.svg',
  'resona-symbol-mono-dark.svg', 'resona-symbol-mono-light.svg',
  'resona-app-icon.svg', 'resona-app-icon-small.svg', 'resona-app-icon-small-24.svg', 'resona-app-icon-small-32.svg',
  'resona-logo-horizontal-dark.svg', 'resona-logo-horizontal-light.svg', 'resona-logo-horizontal-mono.svg',
  'resona-tray-16.svg', 'resona-tray-32.svg',
];
const EXPLORATIONS = fs.readdirSync(EXPL).filter((f) => f.endsWith('.svg')).sort();
const ASSETS = ['src/renderer/src/assets/resona-symbol.svg', 'src/renderer/src/assets/resona-wordmark.svg'];

const src = {};
for (const f of SOURCES) {
  src[f] = read(f);
  render(src[f], 64); // throws on malformed XML / unsupported content
}
for (const f of EXPLORATIONS) render(fs.readFileSync(path.join(EXPL, f), 'utf8'), 64);
for (const f of ASSETS) render(fs.readFileSync(path.join(ROOT, f), 'utf8'), 64);

/* ------------------------------------------------------------------ 2. PNG exports */

// Symbols and logos at 2x display size (symbol displayed at 256 px, logo at 600 px wide).
for (const f of ['resona-symbol', 'resona-symbol-dark', 'resona-symbol-light', 'resona-symbol-mono-dark', 'resona-symbol-mono-light']) {
  writePng(path.join(PNG, `${f}@2x.png`), src[`${f}.svg`], 512);
}
for (const f of ['resona-logo-horizontal-dark', 'resona-logo-horizontal-light']) {
  writePng(path.join(PNG, `${f}@2x.png`), src[`${f}.svg`], 1200);
}
// The mono logo uses currentColor; export it in ink (recolour the SVG for other uses).
writePng(path.join(PNG, 'resona-logo-horizontal-mono@2x.png'), src['resona-logo-horizontal-mono.svg'].replaceAll('currentColor', C.inkOnLight), 1200);

// App icon: hinted masters at the small sizes, the full icon from 40 px up.
const ICON_SOURCE = (size) =>
  size <= 16 ? 'resona-app-icon-small.svg'
    : size <= 24 ? 'resona-app-icon-small-24.svg'
      : size <= 32 ? 'resona-app-icon-small-32.svg'
        : 'resona-app-icon.svg';
const ICON_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256, 512, 1024];
const iconPng = {};
for (const s of ICON_SIZES) {
  const img = writePng(path.join(PNG, `resona-app-icon-${s}.png`), src[ICON_SOURCE(s)], s);
  iconPng[s] = img.asPng();
  if (img.width !== s || img.height !== s) throw new Error(`app icon ${s}: rendered ${img.width}x${img.height}`);
}

// Exploration renders: each concept on an Ink tile, placed like the app icon (36-unit box at 60%).
for (const f of EXPLORATIONS) {
  const p = parts(fs.readFileSync(path.join(EXPL, f), 'utf8'));
  const tile = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><rect width="1024" height="1024" rx="136" fill="${C.ink}"/><rect x="2" y="2" width="1020" height="1020" rx="134" fill="none" stroke="${C.line}" stroke-width="4"/><svg x="206" y="206" width="612" height="612" viewBox="${p.vb.join(' ')}">${p.inner}</svg></svg>`;
  writePng(path.join(EXPL, f.replace(/\.svg$/, '.png')), tile, 512);
}

/* ------------------------------------------------------------------ 3. app integration files */

writeFile(path.join(BUILD, 'icon.png'), iconPng[1024]);
writePng(path.join(BUILD, 'tray-16.png'), src['resona-tray-16.svg'], 16);
writePng(path.join(BUILD, 'tray-32.png'), src['resona-tray-32.svg'], 32);
writePng(path.join(BUILD, 'tray-16-ink.png'), src['resona-tray-16.svg'].replaceAll(C.silver, C.inkOnLight), 16);
writePng(path.join(BUILD, 'tray-32-ink.png'), src['resona-tray-32.svg'].replaceAll(C.silver, C.inkOnLight), 32);

// ICO: ICONDIR + ICONDIRENTRY[n] + PNG payloads (PNG entries are valid at every size on Vista+).
const ICO_SIZES = [16, 20, 24, 32, 40, 48, 64, 128, 256];
function buildIco(entries) {
  const head = Buffer.alloc(6 + 16 * entries.length);
  head.writeUInt16LE(0, 0); // reserved
  head.writeUInt16LE(1, 2); // type: icon
  head.writeUInt16LE(entries.length, 4);
  let offset = head.length;
  entries.forEach(({ size, png }, i) => {
    const b = 6 + 16 * i;
    head.writeUInt8(size >= 256 ? 0 : size, b); // width (0 = 256)
    head.writeUInt8(size >= 256 ? 0 : size, b + 1); // height
    head.writeUInt8(0, b + 2); // palette colours
    head.writeUInt8(0, b + 3); // reserved
    head.writeUInt16LE(1, b + 4); // colour planes
    head.writeUInt16LE(32, b + 6); // bits per pixel
    head.writeUInt32LE(png.length, b + 8);
    head.writeUInt32LE(offset, b + 12);
    offset += png.length;
  });
  return Buffer.concat([head, ...entries.map((e) => e.png)]);
}
function verifyIco(buf) {
  if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error('ICO: bad ICONDIR');
  const n = buf.readUInt16LE(4);
  const found = [];
  for (let i = 0; i < n; i++) {
    const b = 6 + 16 * i;
    const w = buf[b] || 256, h = buf[b + 1] || 256, len = buf.readUInt32LE(b + 8), off = buf.readUInt32LE(b + 12);
    if (off + len > buf.length) throw new Error(`ICO entry ${i}: out of bounds`);
    if (buf.readUInt32BE(off) !== 0x89504e47) throw new Error(`ICO entry ${i}: not PNG`);
    const pw = buf.readUInt32BE(off + 16), ph = buf.readUInt32BE(off + 20);
    if (pw !== w || ph !== h) throw new Error(`ICO entry ${i}: directory ${w}x${h} vs PNG ${pw}x${ph}`);
    found.push(w);
  }
  return found;
}
const ico = buildIco(ICO_SIZES.map((size) => ({ size, png: iconPng[size] })));
writeFile(path.join(BUILD, 'icon.ico'), ico);
const icoSizes = verifyIco(fs.readFileSync(path.join(BUILD, 'icon.ico')));
if (icoSizes.join() !== ICO_SIZES.join()) throw new Error(`ICO sizes ${icoSizes} != ${ICO_SIZES}`);

/* ------------------------------------------------------------------ 4. Geist outlines (WOFF2 decoder) */

const TAGS = ['cmap', 'head', 'hhea', 'hmtx', 'maxp', 'name', 'OS/2', 'post', 'cvt ', 'fpgm', 'glyf', 'loca', 'prep', 'CFF ', 'VORG', 'EBDT', 'EBLC', 'gasp', 'hdmx', 'kern', 'LTSH', 'PCLT', 'VDMX', 'vhea', 'vmtx', 'BASE', 'GDEF', 'GPOS', 'GSUB', 'EBSC', 'JSTF', 'MATH', 'CBDT', 'CBLC', 'COLR', 'CPAL', 'SVG ', 'sbix', 'acnt', 'avar', 'bdat', 'bloc', 'bsln', 'cvar', 'fdsc', 'feat', 'fmtx', 'fvar', 'gvar', 'hsty', 'just', 'lcar', 'mort', 'morx', 'opbd', 'prop', 'trak', 'Zapf', 'Silf', 'Glat', 'Gloc', 'Feat', 'Sill'];
const base128 = (b, p) => { let v = 0; for (let k = 0; k < 5; k++) { const x = b[p.i++]; v = v * 128 + (x & 127); if (!(x & 128)) return v; } throw new Error('woff2: bad UIntBase128'); };
const u255 = (b, p) => { const c = b[p.i++]; if (c === 253) { const v = b.readUInt16BE(p.i); p.i += 2; return v; } if (c === 255) return b[p.i++] + 253; if (c === 254) return b[p.i++] + 506; return c; };

/** Decode the parts of a TrueType-flavoured WOFF2 needed to outline text: cmap, advances, glyph contours. */
function loadWoff2(buf) {
  if (buf.readUInt32BE(0) !== 0x774f4632) throw new Error('not a WOFF2 file');
  const n = buf.readUInt16BE(12), csize = buf.readUInt32BE(20), p = { i: 48 }, dir = [];
  for (let t = 0; t < n; t++) {
    const fl = buf[p.i++];
    let tag = TAGS[fl & 63];
    if ((fl & 63) === 63) { tag = buf.toString('latin1', p.i, p.i + 4); p.i += 4; }
    const v = fl >> 6, orig = base128(buf, p);
    const xf = tag === 'glyf' || tag === 'loca' ? v === 0 : v !== 0;
    dir.push({ tag, xf, len: xf ? base128(buf, p) : orig });
  }
  const data = brotliDecompressSync(buf.subarray(p.i, p.i + csize));
  const T = {};
  let o = 0;
  for (const d of dir) { T[d.tag] = { ...d, data: data.subarray(o, o + d.len) }; o += d.len; }

  const upm = T.head.data.readUInt16BE(18), nhm = T.hhea.data.readUInt16BE(34);
  const adv = [];
  for (let g = 0; g < nhm; g++) adv.push(T.hmtx.xf ? T.hmtx.data.readUInt16BE(1 + 2 * g) : T.hmtx.data.readUInt16BE(4 * g));

  const cm = T.cmap.data, cmap = new Map();
  let sub = -1;
  for (let k = 0, nt = cm.readUInt16BE(2); k < nt; k++) {
    const pid = cm.readUInt16BE(4 + 8 * k), eid = cm.readUInt16BE(6 + 8 * k), off = cm.readUInt32BE(8 + 8 * k), f = cm.readUInt16BE(off);
    if ((pid === 3 && (eid === 1 || eid === 10)) || pid === 0) { if (f === 12) { sub = off; break; } if (f === 4 && sub < 0) sub = off; }
  }
  if (cm.readUInt16BE(sub) === 4) {
    const sx2 = cm.readUInt16BE(sub + 6), E = sub + 14, S = E + sx2 + 2, D = S + sx2, R = D + sx2;
    for (let s = 0; s < sx2 / 2; s++) {
      const e = cm.readUInt16BE(E + 2 * s), st = cm.readUInt16BE(S + 2 * s), dl = cm.readInt16BE(D + 2 * s), ro = cm.readUInt16BE(R + 2 * s);
      for (let c = st; c <= e && c !== 0xffff; c++) {
        let g;
        if (ro) { g = cm.readUInt16BE(R + 2 * s + ro + 2 * (c - st)); if (g) g = (g + dl) & 0xffff; } else g = (c + dl) & 0xffff;
        cmap.set(c, g);
      }
    }
  } else {
    for (let k = 0, ng = cm.readUInt32BE(sub + 12); k < ng; k++) {
      const b = sub + 16 + 12 * k, s0 = cm.readUInt32BE(b), e0 = cm.readUInt32BE(b + 4), g0 = cm.readUInt32BE(b + 8);
      for (let c = s0; c <= e0; c++) cmap.set(c, g0 + c - s0);
    }
  }

  // Reconstruct glyph contours from the transformed glyf table (WOFF2 §5.1).
  if (!T.glyf.xf) throw new Error('woff2: untransformed glyf not supported');
  const gd = T.glyf.data;
  const numGlyphs = gd.readUInt16BE(4);
  let q = 8;
  const sizes = [];
  for (let k = 0; k < 7; k++) { sizes.push(gd.readUInt32BE(q)); q += 4; }
  const streams = sizes.map((s) => { const b = gd.subarray(q, q + s); q += s; return b; });
  const [ncS, npS, flS, glS, cpS] = streams;
  const P = { nc: 0, np: { i: 0 }, fl: 0, gl: { i: 0 }, cp: 0 };
  const ws = (f, v) => (f & 1 ? v : -v);
  const glyphs = [];
  for (let g = 0; g < numGlyphs; g++) {
    const nc = ncS.readInt16BE(P.nc); P.nc += 2;
    if (nc === 0) { glyphs.push(null); continue; }
    if (nc > 0) {
      const ends = [];
      let tot = 0;
      for (let c = 0; c < nc; c++) { tot += u255(npS, P.np); ends.push(tot); }
      const pts = [];
      let x = 0, y = 0;
      for (let k = 0; k < tot; k++) {
        let f = flS[P.fl++];
        const on = !(f >> 7);
        f &= 127;
        const i = P.gl.i, b = glS;
        let dx, dy;
        const nb = f < 84 ? 1 : f < 120 ? 2 : f < 124 ? 3 : 4;
        if (f < 10) { dx = 0; dy = ws(f, ((f & 14) << 7) + b[i]); }
        else if (f < 20) { dx = ws(f, (((f - 10) & 14) << 7) + b[i]); dy = 0; }
        else if (f < 84) { const b0 = f - 20, b1 = b[i]; dx = ws(f, 1 + (b0 & 0x30) + (b1 >> 4)); dy = ws(f >> 1, 1 + ((b0 & 0x0c) << 2) + (b1 & 0x0f)); }
        else if (f < 120) { const b0 = f - 84; dx = ws(f, 1 + (Math.floor(b0 / 12) << 8) + b[i]); dy = ws(f >> 1, 1 + (((b0 % 12) >> 2) << 8) + b[i + 1]); }
        else if (f < 124) { const b2 = b[i + 1]; dx = ws(f, (b[i] << 4) + (b2 >> 4)); dy = ws(f >> 1, ((b2 & 15) << 8) + b[i + 2]); }
        else { dx = ws(f, (b[i] << 8) + b[i + 1]); dy = ws(f >> 1, (b[i + 2] << 8) + b[i + 3]); }
        P.gl.i += nb; x += dx; y += dy;
        pts.push({ x, y, on });
      }
      u255(glS, P.gl); // instruction length (instructions are not needed for outlines)
      const contours = [];
      let s0 = 0;
      for (const e of ends) { contours.push(pts.slice(s0, e)); s0 = e; }
      glyphs.push({ contours });
    } else {
      const comps = [];
      let fl, instr = false;
      do {
        fl = cpS.readUInt16BE(P.cp);
        const gi = cpS.readUInt16BE(P.cp + 2);
        P.cp += 4;
        let a1, a2;
        if (fl & 1) { a1 = cpS.readInt16BE(P.cp); a2 = cpS.readInt16BE(P.cp + 2); P.cp += 4; } else { a1 = cpS.readInt8(P.cp); a2 = cpS.readInt8(P.cp + 1); P.cp += 2; }
        const f2 = () => { const v = cpS.readInt16BE(P.cp) / 16384; P.cp += 2; return v; };
        let m = [1, 0, 0, 1];
        if (fl & 8) { const s = f2(); m = [s, 0, 0, s]; } else if (fl & 0x40) { const a = f2(), d = f2(); m = [a, 0, 0, d]; } else if (fl & 0x80) m = [f2(), f2(), f2(), f2()];
        if (fl & 0x100) instr = true;
        comps.push({ gi, dx: fl & 2 ? a1 : 0, dy: fl & 2 ? a2 : 0, m });
      } while (fl & 0x20);
      if (instr) u255(glS, P.gl);
      glyphs.push({ comps });
    }
  }
  return { upm, adv, cmap, glyphs };
}
function glyphContours(font, gid, m = [1, 0, 0, 1], dx = 0, dy = 0, depth = 0) {
  const g = font.glyphs[gid];
  if (!g || depth > 4) return [];
  if (g.contours) return g.contours.map((c) => c.map((p) => ({ x: m[0] * p.x + m[2] * p.y + dx, y: m[1] * p.x + m[3] * p.y + dy, on: p.on })));
  return g.comps.flatMap((cp) => glyphContours(font, cp.gi,
    [m[0] * cp.m[0] + m[2] * cp.m[1], m[1] * cp.m[0] + m[3] * cp.m[1], m[0] * cp.m[2] + m[2] * cp.m[3], m[1] * cp.m[2] + m[3] * cp.m[3]],
    m[0] * cp.dx + m[2] * cp.dy + dx, m[1] * cp.dx + m[3] * cp.dy + dy, depth + 1));
}
function contourPath(pts, X, Y) {
  const n = pts.length;
  if (n < 2) return '';
  const s = pts.findIndex((p) => p.on), seq = [];
  if (s < 0) { const a = pts[n - 1], b = pts[0]; seq.push({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true }, ...pts); }
  else for (let k = 0; k < n; k++) seq.push(pts[(s + k) % n]);
  const pt = (p) => `${r2(X(p.x))} ${r2(Y(p.y))}`;
  let d = `M${pt(seq[0])}`, ctrl = null;
  for (let k = 1; k <= seq.length; k++) {
    const p = k === seq.length ? seq[0] : seq[k];
    if (p.on) { d += ctrl ? `Q${pt(ctrl)} ${pt(p)}` : `L${pt(p)}`; ctrl = null; }
    else { if (ctrl) d += `Q${pt(ctrl)} ${pt({ x: (ctrl.x + p.x) / 2, y: (ctrl.y + p.y) / 2 })}`; ctrl = p; }
  }
  return `${d}Z`;
}
const font = loadWoff2(fs.readFileSync(GEIST));
/** Outline text as a path. anchor: 'start' | 'middle' | 'end'. tracking in em. */
function text(str, x, y, size, fill, { anchor = 'start', tracking = 0, opacity } = {}) {
  const s = size / font.upm;
  const gids = [...str].map((ch) => font.cmap.get(ch.codePointAt(0)) ?? 0);
  const width = gids.reduce((w, g) => w + font.adv[Math.min(g, font.adv.length - 1)] * s, 0) + tracking * size * (gids.length - 1);
  let pen = anchor === 'middle' ? x - width / 2 : anchor === 'end' ? x - width : x;
  let d = '';
  for (const g of gids) {
    for (const c of glyphContours(font, g)) d += contourPath(c, (v) => pen + v * s, (v) => y - v * s);
    pen += font.adv[Math.min(g, font.adv.length - 1)] * s + tracking * size;
  }
  return d ? `<path fill="${fill}"${opacity ? ` fill-opacity="${opacity}"` : ''} d="${d}"/>` : '';
}

/* ------------------------------------------------------------------ 5. brand sheet */

/** Nearest-neighbour enlargement of a rendered raster as crisp vector cells (one rect per pixel). */
function pixelCells(img, x0, y0, cell) {
  const px = img.pixels, w = img.width;
  let out = '';
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4, a = px[i + 3];
      if (!a) continue;
      const un = (v) => Math.min(255, Math.round((v * 255) / a)); // resvg pixels are premultiplied
      const hex = `#${[un(px[i]), un(px[i + 1]), un(px[i + 2])].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      out += `<rect x="${x0 + x * cell}" y="${y0 + y * cell}" width="${cell}" height="${cell}" fill="${hex}"${a < 255 ? ` fill-opacity="${r2(a / 255)}"` : ''}/>`;
    }
  }
  return out;
}

function brandSheet() {
  const W = 2400, H = 1600, M = 64, R = 20;
  const o = [];
  const panel = (x, y, w, h, fill = C.ink) => o.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${R}" fill="${fill}"/>`);
  const label = (s, x, y, fill = C.muted) => o.push(text(s.toUpperCase(), x, y, 17, fill, { tracking: 0.12 }));
  const caption = (s, x, y, fill = C.muted, anchor = 'start', size = 18) => o.push(text(s, x, y, size, fill, { anchor }));

  o.push(`<rect width="${W}" height="${H}" fill="${C.graphite}"/>`);

  // Header
  o.push(place(src['resona-logo-horizontal-dark.svg'], M, 52, 230));
  caption('Identity system 1.0', M + 262, 94, C.muted, 'start', 24);
  caption('Precise, personal desktop music player  ·  Brand sheet, December 2026', W - M, 94, C.muted, 'end', 20);

  // Row 1 ------------------------------------------------------------
  const y1 = 144, h1 = 600;
  // P1 symbol
  panel(M, y1, 600, h1);
  label('Symbol', M + 32, y1 + 46);
  o.push(place(src['resona-symbol.svg'], M + 300 - 160, y1 + 130, 320));
  caption('The resonant R: a stem flowing into a ring around a tuned core.', M + 32, y1 + h1 - 62);
  caption('Silver #E6E4DF  ·  one accent element in Resona Cyan #3AD7EA', M + 32, y1 + h1 - 32);

  // P2 construction
  const px2 = M + 624;
  panel(px2, y1, 600, h1);
  label('Construction', px2 + 32, y1 + 46);
  {
    const u = 11, bx = px2 + 300 - 18 * u, by = y1 + 96; // 36 units -> 396 px
    const X = (v) => bx + v * u, Y = (v) => by + v * u;
    let g = '';
    for (let k = 0; k <= 36; k += 4) {
      g += `<path d="M${X(k)} ${Y(0)}V${Y(36)}M${X(0)} ${Y(k)}H${X(36)}" stroke="${C.line}" stroke-width="1"/>`;
    }
    g += `<rect x="${X(0)}" y="${Y(0)}" width="${36 * u}" height="${36 * u}" fill="none" stroke="#3A3C42" stroke-width="1.5"/>`;
    g += `<g transform="translate(${bx} ${by}) scale(${u})"><path fill="${C.silver}" fill-opacity=".14" d="${parts(src['resona-symbol.svg']).inner.match(/d="([^"]+)"/)[1]}"/><circle cx="16" cy="12" r="4" fill="${C.cyan}" fill-opacity=".9"/></g>`;
    // radii 4 : 8 : 12 = 1 : 2 : 3
    for (const r of [4, 8, 12]) g += `<circle cx="${X(16)}" cy="${Y(12)}" r="${r * u}" fill="none" stroke="${C.cyan}" stroke-width="1.5" stroke-opacity=".75"/>`;
    // 2/3 : 1/3 division and ring centre line
    g += `<path d="M${X(0) - 18} ${Y(24)}H${X(36) + 18}" stroke="${C.muted}" stroke-width="1.5" stroke-dasharray="6 6"/>`;
    g += `<path d="M${X(0) - 18} ${Y(12)}H${X(36) + 18}" stroke="${C.muted}" stroke-opacity=".5" stroke-width="1" stroke-dasharray="3 5"/>`;
    // the leg's inner edge continues the chord from the ring's 9 o'clock to 6 o'clock point, at 45°
    g += `<path d="M${X(4)} ${Y(12)}L${X(28)} ${Y(36)}" stroke="${C.cyan}" stroke-width="1.5" stroke-dasharray="8 6"/>`;
    for (const [cx, cy] of [[4, 12], [16, 24]]) g += `<circle cx="${X(cx)}" cy="${Y(cy)}" r="5" fill="${C.ink}" stroke="${C.cyan}" stroke-width="1.5"/>`;
    o.push(g);
    o.push(text('r 1', X(16) + 4 * u * 0.71 + 6, Y(12) - 4 * u * 0.71 - 4, 15, C.cyan));
    o.push(text('r 2', X(16) + 8 * u * 0.71 + 6, Y(12) - 8 * u * 0.71 - 4, 15, C.cyan));
    o.push(text('r 3', X(16) + 12 * u * 0.71 + 6, Y(12) - 12 * u * 0.71 - 4, 15, C.cyan));
    o.push(text('2/3', X(0) - 24, Y(12) + 6, 15, C.muted, { anchor: 'end' }));
    o.push(text('1/3', X(0) - 24, Y(30) + 6, 15, C.muted, { anchor: 'end' }));
    o.push(text('45°', X(25) + 10, Y(30) + 4, 15, C.cyan));
  }
  caption('36-unit grid, 4-unit module. Stroke, gap and core radius = 1 module.', px2 + 32, y1 + h1 - 62);
  caption('Core, counter, ring radii 1 : 2 : 3. Bowl 2/3, leg 1/3, leg at 45°.', px2 + 32, y1 + h1 - 32);

  // P3 app icon
  const px3 = M + 1248, w3 = W - M - px3;
  panel(px3, y1, w3, h1);
  label('App icon', px3 + 32, y1 + 46);
  o.push(place(src['resona-app-icon.svg'], px3 + 40, y1 + 96, 400));
  caption('Ink tile, radius 13.3 %, symbol 60 %', px3 + 40, y1 + h1 - 62);
  caption('1/256 hairline #2A2C31 for dark taskbars', px3 + 40, y1 + h1 - 32);
  {
    // right column: a Graphite surface so the Ink tiles keep their silhouette
    const sx = px3 + 464, sy = y1 + 80, sw = w3 - 488, sh = h1 - 104;
    o.push(`<rect x="${sx}" y="${sy}" width="${sw}" height="${sh}" rx="14" fill="${C.graphite}"/>`);
    // true-size renders, 1:1
    const sizes = [128, 64, 48, 32, 24, 20, 16];
    let x = sx + 24;
    const base = sy + 24 + 128;
    for (const s of sizes) {
      o.push(place(src[ICON_SOURCE(s)], x, base - s, s));
      caption(String(s), x + s / 2, base + 26, C.muted, 'middle', 15);
      x += s + 22;
    }
    caption('Actual pixels at 1x. 16, 20, 24 and 32 px use hinted masters.', sx + 24, base + 60, C.muted, 'start', 16);
    // enlarged pixel masters (nearest neighbour)
    const ey = sy + 244;
    const blocks = [[16, 9], [24, 6], [32, 5]];
    let ex = sx + 24;
    for (const [s, k] of blocks) {
      o.push(pixelCells(render(src[ICON_SOURCE(s)], s), ex, ey + (160 - s * k), k));
      caption(`${s} px  ×${k}`, ex, ey + 160 + 30, C.muted, 'start', 15);
      ex += s * k + 20;
    }
  }

  // Row 2 ------------------------------------------------------------
  const y2 = 768, h2 = 320, w2 = (W - 2 * M - 24) / 2;
  panel(M, y2, w2, h2);
  label('Horizontal logo, dark', M + 32, y2 + 46);
  o.push(place(src['resona-logo-horizontal-dark.svg'], M + w2 / 2 - 330, y2 + 160 - 72, 660));
  const px5 = M + w2 + 24;
  panel(px5, y2, w2, h2, C.light);
  label('Horizontal logo, light', px5 + 32, y2 + 46, '#6B6D72');
  o.push(place(src['resona-logo-horizontal-light.svg'], px5 + w2 / 2 - 330, y2 + 160 - 72, 660));

  // Row 3 ------------------------------------------------------------
  const y3 = 1112, h3 = H - M - y3;
  // P6 monochrome
  const w6 = 840;
  panel(M, y3, w6, h3);
  label('Monochrome', M + 32, y3 + 46);
  {
    const t = 220, ty = y3 + 84;
    o.push(`<rect x="${M + 32}" y="${ty}" width="${t}" height="${t}" rx="12" fill="${C.graphite}"/>`);
    o.push(place(src['resona-symbol-mono-dark.svg'], M + 32 + 46, ty + 46, 128));
    o.push(`<rect x="${M + 32 + t + 20}" y="${ty}" width="${t}" height="${t}" rx="12" fill="${C.light}"/>`);
    o.push(place(src['resona-symbol-mono-light.svg'], M + 32 + t + 20 + 46, ty + 46, 128));
    const lx = M + 32 + 2 * t + 40, lw = w6 - 64 - 2 * t - 40;
    o.push(`<rect x="${lx}" y="${ty}" width="${lw}" height="${t}" rx="12" fill="${C.graphite}"/>`);
    o.push(place(src['resona-logo-horizontal-mono.svg'], lx + 24, ty + t / 2 - ((lw - 48) * 36) / 164.5 / 2, lw - 48, ` style="color:${C.muted}"`));
    caption('Single-colour symbol on dark and light; the mono logo fills with currentColor', M + 32, y3 + h3 - 58, C.muted, 'start', 17);
    caption('(shown here recoloured to Muted silver).', M + 32, y3 + h3 - 34, C.muted, 'start', 17);
  }
  // P7 palette
  const px7 = M + w6 + 24, w7 = 836;
  panel(px7, y3, w7, h3);
  label('Palette', px7 + 32, y3 + 46);
  {
    const sw = [
      ['Ink', C.ink, 'Background'], ['Graphite', C.graphite, 'Raised surface'], ['Silver', C.silver, 'Mark on dark'], ['Muted silver', C.muted, 'Secondary text, mono'],
      ['Resona Cyan', C.cyan, 'Accent on dark'], ['Deep Cyan', C.deep, 'Accent on light'], ['Light', C.light, 'Light background'], ['Ink on light', C.inkOnLight, 'Mark on light'],
    ];
    const cw = (w7 - 64 - 3 * 16) / 4, ch = 70;
    sw.forEach(([name, hex, role], i) => {
      const cx = px7 + 32 + (i % 4) * (cw + 16), cy = y3 + 72 + Math.floor(i / 4) * 170;
      o.push(`<rect x="${cx}" y="${cy}" width="${cw}" height="${ch}" rx="10" fill="${hex}" stroke="#2F3136" stroke-width="1.5"/>`);
      o.push(text(name, cx, cy + ch + 28, 18, C.silver));
      o.push(text(hex, cx, cy + ch + 50, 15, C.silver, { opacity: 0.8 }));
      o.push(text(role, cx, cy + ch + 72, 15, C.muted));
    });
  }
  // P8 clear space + minimum size
  const px8 = px7 + w7 + 24, w8 = W - M - px8;
  panel(px8, y3, w8, h3);
  label('Clear space and minimum size', px8 + 32, y3 + 46);
  {
    const lw = 380, s = lw / 164.5, xUnit = 12 * s; // x = 12 units = 1/3 symbol height
    const lx = px8 + (w8 - lw) / 2, ly = y3 + 130;
    o.push(`<rect x="${r2(lx - xUnit)}" y="${r2(ly - xUnit)}" width="${r2(lw + 2 * xUnit)}" height="${r2(36 * s + 2 * xUnit)}" fill="${C.cyan}" fill-opacity=".07" stroke="${C.cyan}" stroke-opacity=".6" stroke-width="1.5" stroke-dasharray="6 5"/>`);
    o.push(`<rect x="${r2(lx)}" y="${r2(ly)}" width="${lw}" height="${r2(36 * s)}" fill="none" stroke="${C.muted}" stroke-opacity=".35" stroke-width="1"/>`);
    o.push(place(src['resona-logo-horizontal-dark.svg'], lx, ly, lw));
    // x markers (ring radius) on the left and top
    o.push(`<rect x="${r2(lx - xUnit)}" y="${r2(ly + 18 * s - xUnit / 2)}" width="${r2(xUnit)}" height="${r2(xUnit)}" fill="${C.cyan}" fill-opacity=".35"/>`);
    o.push(`<rect x="${r2(lx + 12 * s - xUnit / 2)}" y="${r2(ly - xUnit)}" width="${r2(xUnit)}" height="${r2(xUnit)}" fill="${C.cyan}" fill-opacity=".35"/>`);
    o.push(text('x', lx - xUnit / 2, ly + 18 * s + 5, 15, C.silver, { anchor: 'middle' }));
    o.push(text('x', lx + 12 * s, ly - xUnit / 2 + 5, 15, C.silver, { anchor: 'middle' }));
    caption('x = ring radius = 1/3 of the symbol height, on every side.', px8 + 32, y3 + h3 - 92, C.muted, 'start', 17);
    caption('Minimum: symbol 16 px (hinted masters up to 32 px),', px8 + 32, y3 + h3 - 62, C.muted, 'start', 17);
    caption('logo 96 px wide on screen, 24 mm in print.', px8 + 32, y3 + h3 - 36, C.muted, 'start', 17);
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">\n<title>Resona brand sheet</title>\n${o.join('\n')}\n</svg>\n`;
}

const sheet = brandSheet();
writeFile(path.join(BRAND, 'brand-sheet.svg'), sheet);
const sheetImg = render(sheet, 2400);
writeFile(path.join(BRAND, 'brand-sheet.png'), sheetImg.asPng());

/* ------------------------------------------------------------------ report */

console.log(`Resona icons: ${written.length} files written`);
for (const f of written) console.log(`  ${f}`);
console.log(`ICO verified: ${icoSizes.length} entries (${icoSizes.join(', ')} px), ${ico.length} bytes`);
