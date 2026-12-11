#!/usr/bin/env node
// vox2ogar.mjs — convert any MagicaVoxel .vox to an OgarVerse-compliant palette.
//
// OgarVerse decides a voxel's material from its palette SLOT, not from
// MagicaVoxel material settings:
//   slots  1- 8  light    (glows, lights surroundings)
//   slots  9-16  glass    (tinted, see-through)
//   slots 17-24  metal    (reflects the sky)
//   slots 25-32  reserved (matte for now — not used here)
//   slots 33-255 matte    (ordinary surface)
//   slot   0     empty
//
// The conversion is surgical: only colour indices are rewritten. Scene
// graph (nTRN/nGRP/nSHP), layers, animations and every other chunk pass
// through byte-identical, so multi-model scenes keep their layout.
//
// Usage:
//   node vox2ogar.mjs inspect  file.vox
//   node vox2ogar.mjs convert  file.vox [-o out.vox] [--plan plan.json]
//                            [--matte-only] [--auto-materials]
//                            [--merge-matte N]
//   node vox2ogar.mjs preview  file.vox [-o out.png] [--icon]
//   node vox2ogar.mjs palette  file.vox [-o out.png]
//
// Modes:
//   --og         default. strict classification; near-grey bright colours are
//                guessed as metal.
//   --fidelity   conservative: only declared materials (plan lists, or MATL
//                types with --auto-materials) get reserved slots; mattes keep
//                the model's original palette order.
//   --fidelity+  like --fidelity, but also fills the unused material slots
//                (1-24) and reserved row (25-32) with the OgarVerse default
//                palette, so the converted model carries working light/glass/
//                metal colours ready to paint with. Aliases: --fidelity-plus,
//                --og-materials.
//
// convert also writes <out>.palette.png — the annotated slot map of the
// result (bright = used, dimmed = populated, hatched = reserved 25-32).
// palette writes a 256x1 MagicaVoxel-importable palette image (pixel i =
// colour index i+1), for pasting a converted model into a structure template
// that already has the OgarVerse palette loaded.
//
// plan.json (all fields optional):
//   { "metalMin": 96, "greyTolerance": 4,
//     "metalColors": ["#707070", ...],   // up to 8 shades, slot order
//     "lightColors": ["#00ffff", ...],   // up to 8
//     "glassColors": ["#88ccff", ...] }  // up to 8
// Colours listed in metalColors/lightColors/glassColors are placed on those
// material slots exactly. --auto-materials additionally honours MagicaVoxel
// MATL types (_emit -> light, _glass -> glass, _metal -> metal).
// --merge-matte N merges matte colours closer than N (RGB distance) until
// they fit the 223 matte slots; required if a model uses more.

import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { deflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';

const DEFAULT_PALETTE_HEX = [
  '#00000000', '#ffffffff', '#ffffccff', '#ffff99ff', '#ffff66ff', '#ffff33ff', '#ffff00ff', '#ffccffff',
  '#ffccccff', '#ffcc99ff', '#ffcc66ff', '#ffcc33ff', '#ffcc00ff', '#ff99ffff', '#ff99ccff', '#ff9999ff',
  '#ff9966ff', '#ff9933ff', '#ff9900ff', '#ff66ffff', '#ff66ccff', '#ff6699ff', '#ff6666ff', '#ff6633ff',
  '#ff6600ff', '#ff33ffff', '#ff33ccff', '#ff3399ff', '#ff3366ff', '#ff3333ff', '#ff3300ff', '#ff00ffff',
  '#ff00ccff', '#ff0099ff', '#ff0066ff', '#ff0033ff', '#ff0000ff', '#ccffffff', '#ccffccff', '#ccff99ff',
  '#ccff66ff', '#ccff33ff', '#ccff00ff', '#ccccffff', '#ccccccff', '#cccc99ff', '#cccc66ff', '#cccc33ff',
  '#cccc00ff', '#cc99ffff', '#cc99ccff', '#cc9999ff', '#cc9966ff', '#cc9933ff', '#cc9900ff', '#cc66ffff',
  '#cc66ccff', '#cc6699ff', '#cc6666ff', '#cc6633ff', '#cc6600ff', '#cc33ffff', '#cc33ccff', '#cc3399ff',
  '#cc3366ff', '#cc3333ff', '#cc3300ff', '#cc00ffff', '#cc00ccff', '#cc0099ff', '#cc0066ff', '#cc0033ff',
  '#cc0000ff', '#99ffffff', '#99ffccff', '#99ff99ff', '#99ff66ff', '#99ff33ff', '#99ff00ff', '#99ccffff',
  '#99ccccff', '#99cc99ff', '#99cc66ff', '#99cc33ff', '#99cc00ff', '#9999ffff', '#9999ccff', '#999999ff',
  '#999966ff', '#999933ff', '#999900ff', '#9966ffff', '#9966ccff', '#996699ff', '#996666ff', '#996633ff',
  '#996600ff', '#9933ffff', '#9933ccff', '#993399ff', '#993366ff', '#993333ff', '#993300ff', '#9900ffff',
  '#9900ccff', '#990099ff', '#990066ff', '#990033ff', '#990000ff', '#66ffffff', '#66ffccff', '#66ff99ff',
  '#66ff66ff', '#66ff33ff', '#66ff00ff', '#66ccffff', '#66ccccff', '#66cc99ff', '#66cc66ff', '#66cc33ff',
  '#66cc00ff', '#6699ffff', '#6699ccff', '#669999ff', '#669966ff', '#669933ff', '#669900ff', '#6666ffff',
  '#6666ccff', '#666699ff', '#666666ff', '#666633ff', '#666600ff', '#6633ffff', '#6633ccff', '#663399ff',
  '#663366ff', '#663333ff', '#663300ff', '#6600ffff', '#6600ccff', '#660099ff', '#660066ff', '#660033ff',
  '#660000ff', '#33ffffff', '#33ffccff', '#33ff99ff', '#33ff66ff', '#33ff33ff', '#33ff00ff', '#33ccffff',
  '#33ccccff', '#33cc99ff', '#33cc66ff', '#33cc33ff', '#33cc00ff', '#3399ffff', '#3399ccff', '#339999ff',
  '#339966ff', '#339933ff', '#339900ff', '#3366ffff', '#3366ccff', '#336699ff', '#336666ff', '#336633ff',
  '#336600ff', '#3333ffff', '#3333ccff', '#333399ff', '#333366ff', '#333333ff', '#333300ff', '#3300ffff',
  '#3300ccff', '#330099ff', '#330066ff', '#330033ff', '#330000ff', '#00ffffff', '#00ffccff', '#00ff99ff',
  '#00ff66ff', '#00ff33ff', '#00ff00ff', '#00ccffff', '#00ccccff', '#00cc99ff', '#00cc66ff', '#00cc33ff',
  '#00cc00ff', '#0099ffff', '#0099ccff', '#009999ff', '#009966ff', '#009933ff', '#009900ff', '#0066ffff',
  '#0066ccff', '#006699ff', '#006666ff', '#006633ff', '#006600ff', '#0033ffff', '#0033ccff', '#003399ff',
  '#003366ff', '#003333ff', '#003300ff', '#0000ffff', '#0000ccff', '#000099ff', '#000066ff', '#000033ff',
  '#ee0000ff', '#dd0000ff', '#bb0000ff', '#aa0000ff', '#880000ff', '#770000ff', '#550000ff', '#440000ff',
  '#220000ff', '#110000ff', '#00ee00ff', '#00dd00ff', '#00bb00ff', '#00aa00ff', '#008800ff', '#007700ff',
  '#005500ff', '#004400ff', '#002200ff', '#001100ff', '#0000eeff', '#0000ddff', '#0000bbff', '#0000aaff',
  '#000088ff', '#000077ff', '#000055ff', '#000044ff', '#000022ff', '#000011ff', '#eeeeeeff', '#ddddddff',
  '#bbbbbbff', '#aaaaaaff', '#888888ff', '#777777ff', '#555555ff', '#444444ff', '#222222ff', '#111111ff',
];

// OgarVerse default material/reserved rows (engine palette.js) — --fidelity+
// fills the material slots the model doesn't already use with these, so the
// result carries the world's stock light/glass/metal colours.
const OG_LIGHTS = [
  [255, 214, 170], [255, 255, 255], [200, 225, 255], [255, 60, 50],
  [255, 150, 40], [80, 255, 120], [60, 160, 255], [220, 80, 255],
];
const OG_GLASS = [
  [225, 238, 245], [150, 200, 240], [150, 225, 190], [245, 200, 120],
  [240, 160, 180], [110, 115, 125], [70, 100, 200], [60, 140, 90],
];
const OG_METALS = [
  [190, 195, 200], [235, 235, 240], [255, 200, 90], [220, 130, 90],
  [170, 120, 70], [80, 82, 88], [215, 185, 110], [90, 130, 200],
];
const OG_RESERVED = Array.from({ length: 8 }, (_, i) => {
  const v = 170 - i * 12;
  return [v, v, v];
});
const OG_EARTH = [
  [240, 222, 196], [214, 186, 150], [186, 150, 110], [150, 112, 78],
  [118, 84, 58], [88, 62, 44], [62, 44, 32], [40, 30, 24],
];

// engine hsl() helper — used to fill matte hue rows 65-255.
function hsl(h, s, l) {
  const a = s * Math.min(l, 1 - l);
  const f = n => {
    const k = (n + h * 12) % 12;
    return Math.round(255 * (l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

// OgarVerse defaultPalette(): the whole stock palette — material rows,
// reserved ramp, neutral ramp 33-56, earth ramp 57-64, hue rows 65-255.
function ogDefaultPalette() {
  const palette = new Uint8Array(1024);
  const set = (i, rgb) => {
    if (i > 255) return;
    palette.set(rgb, i * 4);
    palette[i * 4 + 3] = 255;
  };
  for (let i = 0; i < 8; i++) {
    set(1 + i, OG_LIGHTS[i]);
    set(9 + i, OG_GLASS[i]);
    set(17 + i, OG_METALS[i]);
    set(25 + i, OG_RESERVED[i]);
    set(57 + i, OG_EARTH[i]);
  }
  for (let i = 0; i < 24; i++) {
    const v = Math.round(255 - (i * 245) / 23);
    set(33 + i, [v, v, v]);
  }
  for (let row = 0; row < 24; row++)
    for (let i = 0; i < 8; i++) {
      const lightness = 0.86 - i * 0.095;
      const saturation = i < 2 ? 0.6 : 0.72;
      set(65 + row * 8 + i, hsl(row / 24, saturation, lightness));
    }
  return palette;
}

// MagicaVoxel MATL dicts matching the stock materials (engine
// conventionMaterials()) — written for the populated rows in --fidelity+ so
// the converted .vox previews with the right material settings too.
const OG_MATLS = {
  light: { _type: '_emit', _emit: '1', _flux: '2', _ldr: '0' },
  glass: { _type: '_glass', _alpha: '0.7', _trans: '0.7', _rough: '0.05', _ior: '0.3', _ri: '1.3', _d: '0.05' },
  metal: { _type: '_metal', _metal: '1', _rough: '0.15', _sp: '1', _ior: '0.3', _ri: '1.3', _d: '0.05' },
};
const kindOfSlot = s => s <= 8 ? 'light' : s <= 16 ? 'glass' : s <= 24 ? 'metal' : 'matte';

function matlChunk(slot, dict) {
  const enc = new TextEncoder();
  const entries = Object.entries(dict).map(([k, v]) => [enc.encode(k), enc.encode(v)]);
  const len = 8 + entries.reduce((n, [k, v]) => n + 8 + k.length + v.length, 0);
  const content = new Uint8Array(len);
  const dv = new DataView(content.buffer);
  dv.setInt32(0, slot, true);
  dv.setInt32(4, entries.length, true);
  let at = 8;
  for (const [kb, vb] of entries) {
    dv.setInt32(at, kb.length, true); at += 4; content.set(kb, at); at += kb.length;
    dv.setInt32(at, vb.length, true); at += 4; content.set(vb, at); at += vb.length;
  }
  return { id: 'MATL', content };
}

// VOX header + MAIN chunk wrapping the given {id, content} chunks.
// headerBytes: reuse an input file's 20-byte header when converting, so
// the original format version is preserved.
function assembleVox(chunks, headerBytes) {
  const header = new Uint8Array(20);
  if (headerBytes && headerBytes.length >= 20) {
    header.set(headerBytes.subarray(0, 20));
  } else {
    header.set([...'VOX '].map(c => c.charCodeAt(0)), 0);
    new DataView(header.buffer).setUint32(4, 150, true);
    header.set([...'MAIN'].map(c => c.charCodeAt(0)), 8);
  }
  const parts = [header];
  let childrenLen = 0;
  for (const c of chunks) {
    const buf = new Uint8Array(12 + c.content.length);
    const dv = new DataView(buf.buffer);
    buf.set([...c.id].map(ch => ch.charCodeAt(0)), 0);
    dv.setUint32(4, c.content.length, true);
    dv.setUint32(8, 0, true);
    buf.set(c.content, 12);
    parts.push(buf);
    childrenLen += buf.length;
  }
  new DataView(header.buffer).setUint32(16, childrenLen, true);
  const file = new Uint8Array(childrenLen + 20);
  file.set(header, 0);
  let at = 20;
  for (const p of parts.slice(1)) { file.set(p, at); at += p.length; }
  return file;
}

// A carrier .vox: the full OgarVerse default palette + stock MATL
// materials, plus one marker voxel (delete it after loading). Open it in
// MagicaVoxel and the palette and material settings both load — the
// template to paste converted models into.
function templateVox() {
  const pal = ogDefaultPalette();
  const u32 = n => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
  const size = new Uint8Array(12);
  const sdv = new DataView(size.buffer);
  sdv.setUint32(0, 1, true); sdv.setUint32(4, 1, true); sdv.setUint32(8, 1, true);
  const rgba = new Uint8Array(1024);
  rgba.set(pal.subarray(4, 1024));
  const out = [
    { id: 'PACK', content: u32(1) },
    { id: 'SIZE', content: size },
    { id: 'XYZI', content: new Uint8Array([1, 0, 0, 0, 0, 0, 0, 33]) },
    { id: 'RGBA', content: rgba },
  ];
  for (let s = 1; s <= 24; s++) out.push(matlChunk(s, OG_MATLS[kindOfSlot(s)]));
  return assembleVox(out);
}

// ---------- minimal .vox chunk scanner ------------------------------------

const ascii = (bytes, at) =>
  String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);

function scanVox(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 20 || ascii(bytes, 0) !== 'VOX ')
    throw new Error('Not a .vox file');
  if (ascii(bytes, 8) !== 'MAIN') throw new Error('MAIN chunk missing');
  const childrenEnd = 20 + view.getUint32(16, true);
  if (childrenEnd > bytes.length) throw new Error('Truncated MAIN chunk');
  const chunks = [];
  let at = 20;
  while (at + 12 <= childrenEnd) {
    const id = ascii(bytes, at);
    const contentLen = view.getUint32(at + 4, true);
    const childrenLen = view.getUint32(at + 8, true);
    const end = at + 12 + contentLen + childrenLen;
    if (end > childrenEnd) throw new Error(`Chunk ${id} runs past MAIN`);
    chunks.push({ id, head: at, content: at + 12, contentLen, end });
    at = end;
  }
  return { view, chunks, childrenEnd };
}

function readDict(bytes, view, at) {
  const n = view.getInt32(at, true); at += 4;
  const dict = {};
  const dec = new TextDecoder();
  for (let i = 0; i < n; i++) {
    const kLen = view.getInt32(at, true); at += 4;
    const key = dec.decode(bytes.subarray(at, at + kLen)); at += kLen;
    const vLen = view.getInt32(at, true); at += 4;
    dict[key] = dec.decode(bytes.subarray(at, at + vLen)); at += vLen;
  }
  return dict;
}

// ---------- parse: palette, materials, used indices, imap ------------------

function parseForPalette(bytes) {
  const { view, chunks } = scanVox(bytes);
  let imap = null;
  let rgba = null;
  const matls = new Map(); // stored index -> dict
  const xyzis = [];
  let modelCount = 0;

  for (const c of chunks) {
    if (c.id === 'IMAP' && c.contentLen >= 256)
      imap = bytes.slice(c.content, c.content + 256);
    else if (c.id === 'RGBA')
      rgba = bytes.slice(c.content, c.content + Math.min(1024, c.contentLen));
    else if (c.id === 'MATL' && c.contentLen >= 4)
      matls.set(view.getInt32(c.content, true), readDict(bytes, view, c.content + 4));
    else if (c.id === 'XYZI')
      xyzis.push(c);
    else if (c.id === 'PACK')
      modelCount = view.getInt32(c.content, true);
  }

  // stored palette: colour of index i at entry (i-1)
  const storedPal = new Uint8Array(1024);
  if (rgba) storedPal.set(rgba.subarray(0, 1020), 4);
  else {
    const enc = new TextEncoder();
    DEFAULT_PALETTE_HEX.forEach((hex, i) => {
      if (i > 254) return;
      for (let k = 0; k < 4; k++)
        storedPal[i * 4 + k] = parseInt(hex.substr(2 + k * 2, 2), 16);
    });
  }

  // IMAP: slots[i] is the stored index displayed in slot i+1. Validate as a
  // plain permutation of 1..255 (same rule the OgarVerse engine applies).
  let slotOf = null;
  if (imap) {
    const map = new Uint8Array(256);
    let ok = true, moved = false;
    for (let i = 0; i < 255; i++) {
      const stored = imap[i];
      if (stored === 0 || map[stored]) { ok = false; break; }
      map[stored] = i + 1;
      if (stored !== i + 1) moved = true;
    }
    if (ok && moved) slotOf = map;
  }
  const disp = i => (slotOf ? slotOf[i] : i); // stored index -> displayed slot

  // displayed palette + material classes
  const dispPal = new Uint8Array(1024);
  const dispMatl = new Map();
  for (let stored = 1; stored < 256; stored++) {
    const s = disp(stored);
    dispPal.set(storedPal.subarray(stored * 4, stored * 4 + 4), s * 4);
    if (matls.has(stored)) dispMatl.set(s, matls.get(stored));
  }

  // which displayed slots are actually used by voxels (through the IMAP
  // rearrangement — classification and remapping live in displayed space).
  // XYZI records are [x, y, z, index] — the colour index is the 4th byte.
  const used = new Set();
  const usedCount = new Map();
  for (const c of xyzis)
    for (let i = c.content + 4; i < c.content + c.contentLen; i += 4) {
      const v = bytes[i + 3];
      if (v) {
        const d = disp(v);
        used.add(d);
        usedCount.set(d, (usedCount.get(d) || 0) + 1);
      }
    }

  return { slotOf: disp, dispPal, dispMatl, used, usedCount, xyzis, chunks, view, modelCount };
}

// ---------- classification & palette planning ------------------------------

const hexOf = (pal, i) =>
  '#' + [0, 1, 2].map(k => pal[i * 4 + k].toString(16).padStart(2, '0')).join('');
const rgbOf = (pal, i) => [pal[i * 4], pal[i * 4 + 1], pal[i * 4 + 2]];

function classify(idx, ctx) {
  const { dispPal, dispMatl, plan, opts } = ctx;
  if (opts.matteOnly) return 'matte';
  const hex = hexOf(dispPal, idx);
  if (plan.lightColors.includes(hex)) return 'light';
  if (plan.glassColors.includes(hex)) return 'glass';
  if (plan.metalColors.includes(hex)) return 'metal';
  if (opts.autoMaterials && dispMatl.has(idx)) {
    const t = dispMatl.get(idx)._type;
    if (t === '_emit') return 'light';
    if (t === '_glass') return 'glass';
    if (t === '_metal') return 'metal';
  }
  // hard mode only: near-grey bright colours are guessed as metal.
  // fidelity modes never guess — undeclared colours stay matte.
  if (!opts.fidelity) {
    const [r, g, b] = rgbOf(dispPal, idx);
    const lo = Math.min(r, g, b), hi = Math.max(r, g, b);
    if (hi - lo <= plan.greyTolerance && lo >= plan.metalMin) return 'metal';
  }
  return 'matte';
}

const lum = c => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
const dist2 = (a, b) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;

function buildTarget(ctx) {
  const { dispPal, used, plan } = ctx;
  const byKind = { light: [], glass: [], metal: [], matte: [] };
  for (const idx of used) byKind[classify(idx, ctx)].push(idx);

  const target = new Uint8Array(1024);
  const slotOfUsed = new Uint8Array(256);
  const assign = (kind, start, max, idxs, resolve) => {
    // explicit plan colours first, in order; extras resolved by caller
    const ordered = [];
    const seen = new Set();
    for (const hex of plan[`${kind}Colors`]) {
      const i = idxs.find(i => hexOf(dispPal, i) === hex);
      if (i !== undefined && !seen.has(i)) { ordered.push({ idx: i, hex }); seen.add(i); }
    }
    for (const i of idxs) if (!seen.has(i)) { ordered.push({ idx: i, hex: hexOf(dispPal, i) }); seen.add(i); }
    if (ordered.length > max) return resolve(ordered, start, max);
    ordered.forEach(({ idx, hex }, j) => {
      const slot = start + j;
      target.set([parseInt(hex.substr(1, 2), 16), parseInt(hex.substr(3, 2), 16),
                  parseInt(hex.substr(5, 2), 16), 255], slot * 4);
      slotOfUsed[idx] = slot;
    });
    return null;
  };

  let err = assign('light', 1, 8, byKind.light,
    () => `more than 8 light colours (${byKind.light.length}) — use --matte-only or reduce`);
  if (err) throw new Error(err);
  err = assign('glass', 9, 16, byKind.glass,
    () => `more than 8 glass colours (${byKind.glass.length}) — use --matte-only or reduce`);
  if (err) throw new Error(err);

  // metal: cluster excess shades into the 8 slots by luminance
  err = assign('metal', 17, 8, byKind.metal, (ordered, start) => {
    const shades = ordered.map(o => ({ ...o, l: lum(rgbOf(dispPal, o.idx)) }))
      .sort((a, b) => a.l - b.l);
    const bucket = Math.ceil(shades.length / 8);
    for (let b = 0; b < 8; b++) {
      const group = shades.slice(b * bucket, (b + 1) * bucket);
      if (!group.length) continue;
      const rep = group[Math.floor(group.length / 2)];
      target.set([...rgbOf(dispPal, rep.idx), 255], (start + b) * 4);
      for (const s of group) slotOfUsed[s.idx] = start + b;
    }
    return null;
  });
  if (err) throw new Error(err);

  // matte: exact colours into 33..255 (223 slots). Ordering:
  //  - fidelity mode: original displayed-palette order (compress: drop
  //    unused entries, keep the artist's arrangement)
  //  - hard mode: sorted hex (deterministic grouping of similar shades)
  // If more than 223 are used, merge the least-voxel colour into its
  // nearest survivor until the list fits.
  const matteIdxs = [...new Set(byKind.matte)].sort((a, b) => a - b);
  let mattes = ctx.opts.fidelity
    ? [...new Set(matteIdxs.map(i => hexOf(dispPal, i)))]
    : [...new Set(byKind.matte.map(i => hexOf(dispPal, i)))].sort();
  if (mattes.length > 223) {
    if (!ctx.opts.mergeMatte)
      throw new Error(`${mattes.length} matte colours exceed 223 slots — rerun with --merge-matte N`);
    // voxel count per matte hex (sum over displayed slots sharing the hex)
    const cntOf = h => {
      let n = 0;
      for (const idx of byKind.matte) if (hexOf(dispPal, idx) === h) n += ctx.usedCount.get(idx) || 0;
      return n;
    };
    const cols = mattes.map(h => ({ h, c: [1, 3, 5].map(i => parseInt(h.substr(i, 2), 16)), n: cntOf(h) }));
    while (cols.length > 223) {
      let bi = -1, bj = -1, bd = Infinity;
      for (let i = 0; i < cols.length; i++)
        for (let j = i + 1; j < cols.length; j++) {
          const d = dist2(cols[i].c, cols[j].c);
          if (d < bd) { bd = d; bi = i; bj = j; }
        }
      // drop the less-used member of the nearest pair into the more-used one
      const drop = cols[bi].n <= cols[bj].n ? bi : bj;
      const keep = drop === bi ? bj : bi;
      cols[keep].n += cols[drop].n;
      cols.splice(drop, 1);
    }
    mattes = cols.map(c => c.h).sort();
  }
  const matteSlot = new Map(mattes.map((h, i) => [h, 33 + i]));
  for (const h of mattes)
    target.set([1, 3, 5].map(i => parseInt(h.substr(i, 2), 16)).concat(255), matteSlot.get(h) * 4);
  for (const i of byKind.matte) {
    const h = hexOf(dispPal, i);
    let slot = matteSlot.get(h);
    if (slot === undefined) {
      // merged away — nearest surviving matte
      let best = 1 / 0, c = rgbOf(dispPal, i);
      for (const [mh, ms] of matteSlot) {
        const mc = [1, 3, 5].map(k => parseInt(mh.substr(k, 2), 16));
        const d = dist2(c, mc);
        if (d < best) { best = d; slot = ms; }
      }
    }
    slotOfUsed[i] = slot;
  }

  // fidelity+: fill the material/reserved slots no voxel occupies with the
  // OgarVerse default palette, so the model carries stock light/glass/metal
  // colours ready to paint with.
  const populated = new Set(Object.keys(slotOfUsed).map(Number).map(i => slotOfUsed[i]));
  if (ctx.opts.fidelityPlus) {
    const rows = [[OG_LIGHTS, 1], [OG_GLASS, 9], [OG_METALS, 17], [OG_RESERVED, 25]];
    for (const [colours, start] of rows)
      for (let i = 0; i < 8; i++) {
        const slot = start + i;
        if (populated.has(slot)) continue;
        target.set([...colours[i], 255], slot * 4);
        populated.add(slot);
      }
  }
  return { target, slotOfUsed, byKind, populated };
}

// ---------- convert ---------------------------------------------------------

function convert(inputPath, opts) {
  const bytes = readFileSync(inputPath);
  const parsed = parseForPalette(bytes);
  const plan = { metalMin: 96, greyTolerance: 4, metalColors: [], lightColors: [], glassColors: [],
    ...(opts.plan ? JSON.parse(readFileSync(opts.plan, 'utf8')) : {}) };
  const ctx = { ...parsed, plan, opts };
  const { target, slotOfUsed, byKind, populated } = buildTarget(ctx);

  // stored index -> new slot (through the IMAP rearrangement)
  const combined = new Uint8Array(256);
  for (let stored = 1; stored < 256; stored++) combined[stored] = slotOfUsed[parsed.slotOf(stored)];

  let changed = 0, moved = 0;
  const out = [];
  const matlSlots = new Set();
  let rgbaWritten = false;
  for (const c of parsed.chunks) {
    if (c.id === 'IMAP') continue; // indices are canonical now
    if (c.id === 'XYZI') {
      const content = bytes.slice(c.content, c.content + c.contentLen);
      for (let i = 4; i < content.length; i += 4) {
        const n = combined[content[i + 3]];
        if (n !== content[i + 3]) {
          moved++;
          const a = parsed.dispPal.subarray(parsed.slotOf(content[i + 3]) * 4, parsed.slotOf(content[i + 3]) * 4 + 3);
          const b = target.subarray(n * 4, n * 4 + 3);
          if (a[0] !== b[0] || a[1] !== b[1] || a[2] !== b[2]) changed++;
        }
        content[i + 3] = n;
      }
      out.push({ id: c.id, content });
    } else if (c.id === 'MATL') {
      const idx = parsed.view.getInt32(c.content, true);
      const slot = combined[idx];
      // drop MATLs for palette entries no voxel uses (they remap to slot 0,
      // which is out of range) and duplicates created by colour merges.
      if (!slot || matlSlots.has(slot)) continue;
      const content = bytes.slice(c.content, c.content + c.contentLen);
      const view = new DataView(content.buffer, content.byteOffset, content.byteLength);
      view.setInt32(0, slot, true);
      matlSlots.add(slot);
      out.push({ id: c.id, content });
    } else if (c.id === 'RGBA') {
      rgbaWritten = true;
      const content = new Uint8Array(1024);
      content.set(target.subarray(4, 1024), 0);
      out.push({ id: c.id, content });
    } else {
      out.push({ id: c.id, content: bytes.slice(c.content, c.content + c.contentLen) });
    }
  }
  if (!rgbaWritten) {
    const content = new Uint8Array(1024);
    content.set(target.subarray(4, 1024), 0);
    out.push({ id: 'RGBA', content });
  }

  // fidelity+: populated material slots get stock MATL dicts so MagicaVoxel
  // previews them as emit/glass/metal and a later --auto-materials pass
  // still recognises them.
  let matlAdded = 0;
  if (opts.fidelityPlus) {
    for (let slot = 1; slot <= 24; slot++) {
      if (matlSlots.has(slot) || !populated.has(slot)) continue;
      out.push(matlChunk(slot, OG_MATLS[kindOfSlot(slot)]));
      matlAdded++;
    }
  }

  // reassemble: VOX header + MAIN with empty content
  const file = assembleVox(out, bytes);

  const report = {
    models: parsed.xyzis.length,
    counts: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, new Set(v).size])),
    slotsUsed: [...new Set([...parsed.used].map(disp => slotOfUsed[disp]))].sort((a, b) => a - b),
    voxelsMoved: moved,
    colourChanged: changed,
  };
  if (opts.fidelityPlus)
    report.slotsPopulated = [...populated].filter(s => s >= 1 && s <= 32);
  if (matlAdded) report.matlChunksAdded = matlAdded;
  return { file, report, target, populated };
}

// ---------- palette grid (slot swatch image) ---------------------------------

// 3x5 bitmap font: digits + material letters L/G/M
const FONT = {
  '0': [7, 5, 5, 5, 7], '1': [2, 6, 2, 2, 7], '2': [7, 1, 7, 4, 7],
  '3': [7, 1, 7, 1, 7], '4': [5, 5, 7, 1, 1], '5': [7, 4, 7, 1, 7],
  '6': [7, 4, 7, 5, 7], '7': [7, 1, 1, 2, 2], '8': [7, 5, 7, 5, 7],
  '9': [7, 5, 7, 1, 7],
  'L': [4, 4, 4, 4, 7], 'G': [7, 4, 5, 5, 7], 'M': [5, 7, 7, 5, 5],
};

function drawGlyph(img, W, x, y, ch, rgb) {
  const rows = FONT[ch];
  if (!rows) return;
  for (let r = 0; r < 5; r++)
    for (let c = 0; c < 3; c++)
      if (rows[r] & (4 >> c)) {
        const px = x + c, py = y + r;
        const o = (py * W + px) * 4;
        img[o] = rgb[0]; img[o + 1] = rgb[1]; img[o + 2] = rgb[2]; img[o + 3] = 255;
      }
}

function drawText(img, W, x, y, s, rgb) {
  for (let i = 0; i < s.length; i++) drawGlyph(img, W, x + i * 4, y, s[i], rgb);
}

// Renders a palette as MagicaVoxel shows it (displayed order):
// rows 0-1 = slots 1-32 (material zones), rows 2-15 = matte 33-255.
// used = slots voxels occupy (bright + slot number + class letter);
// populated = slots carrying a real colour (55% dim when unused);
// everything else is 25% dim. kindAt(slot) -> 'light'|'glass'|'metal'|'matte'.
function slotMapPng({ dispPal, used, populated, kindAt }) {
  const CELL = 30, GAP = 2, COLS = 16, ROWS = 16, ZGAP = 6;
  const W = COLS * (CELL + GAP) + GAP + ZGAP, H = ROWS * (CELL + GAP) + GAP + ZGAP;
  const img = new Uint8Array(W * H * 4);
  for (let i = 0; i < img.length; i += 4) { img[i] = 26; img[i + 1] = 26; img[i + 2] = 30; img[i + 3] = 255; }
  const classLetter = { light: 'L', glass: 'G', metal: 'M' };

  for (let slot = 1; slot <= 255; slot++) {
    const i = slot - 1;
    const row = Math.floor(i / COLS), col = i % COLS;
    const px = GAP + col * (CELL + GAP) + (col >= 8 && row < 2 ? ZGAP : 0);
    const py = GAP + row * (CELL + GAP) + (row >= 2 ? ZGAP : 0);
    const isUsed = used.has(slot);
    const c = rgbOf(dispPal, slot);
    const dim = isUsed ? 1 : populated && populated.has(slot) ? 0.55 : 0.25;
    const fill = [Math.floor(c[0] * dim), Math.floor(c[1] * dim), Math.floor(c[2] * dim)];
    // reserved zone 25-32 always hatched dark
    const reserved = slot >= 25 && slot <= 32;
    for (let y = 0; y < CELL; y++)
      for (let x = 0; x < CELL; x++) {
        const o = ((py + y) * W + px + x) * 4;
        if (reserved && (x + y) % 4 < 2) { img[o] = 60; img[o + 1] = 40; img[o + 2] = 40; img[o + 3] = 255; }
        else { img[o] = fill[0]; img[o + 1] = fill[1]; img[o + 2] = fill[2]; img[o + 3] = 255; }
      }
    if (isUsed) {
      const light = (c[0] * 299 + c[1] * 587 + c[2] * 114) / 1000 > 128;
      const fg = light ? [10, 10, 10] : [240, 240, 240];
      drawText(img, W, px + 2, py + 2, String(slot), fg);
      const kind = kindAt(slot);
      if (classLetter[kind]) drawText(img, W, px + CELL - 5, py + CELL - 7, classLetter[kind], fg);
    }
  }
  return png(W, H, img);
}

// Map of the CONVERTED palette: class is decided by slot position, since
// that is what the OgarVerse world will render.
function targetSlotMapPng(target, occupied, populated) {
  return slotMapPng({
    dispPal: target,
    used: occupied,
    populated,
    kindAt: s => s <= 8 ? 'light' : s <= 16 ? 'glass' : s <= 24 ? 'metal' : 'matte',
  });
}

// MagicaVoxel palette image: 256x1, pixel i = colour index i+1 (the RGBA
// chunk order). Import it in MV's palette panel before pasting a converted
// model into a template so the slots keep their meaning.
function paletteStripPng(parsed) {
  const img = new Uint8Array(256 * 4);
  for (let i = 0; i < 255; i++)
    img.set(parsed.dispPal.subarray((i + 1) * 4, (i + 1) * 4 + 4), i * 4);
  return png(256, 1, img);
}

// ---------- inspect ---------------------------------------------------------

function inspect(inputPath, opts) {
  const bytes = readFileSync(inputPath);
  const parsed = parseForPalette(bytes);
  const plan = { metalMin: 96, greyTolerance: 4, metalColors: [], lightColors: [], glassColors: [],
    ...(opts.plan ? JSON.parse(readFileSync(opts.plan, 'utf8')) : {}) };
  const ctx = { ...parsed, plan, opts };
  const byKind = { light: [], glass: [], metal: [], matte: [] };
  const details = [...parsed.used].sort((a, b) => a - b).map(idx => {
    const kind = classify(idx, ctx);
    byKind[kind].push(idx);
    return { slot: idx, hex: hexOf(parsed.dispPal, idx), kind,
      matl: parsed.dispMatl.get(idx)?._type };
  });
  const totalVox = parsed.xyzis.reduce((n, c) => n + (c.contentLen - 4) / 4, 0);
  return { models: parsed.xyzis.length || parsed.modelCount || parsed.xyzis.length,
    voxelCount: totalVox, usedSlots: parsed.used.size,
    counts: Object.fromEntries(Object.entries(byKind).map(([k, v]) => [k, new Set(v).size])),
    details };
}

// ---------- zero-dep isometric PNG preview ---------------------------------

function crc32(buf) {
  let table = crc32.table;
  if (!table) {
    table = crc32.table = new Uint32Array(256).map((_, n) => {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      return c >>> 0;
    });
  }
  let c = 0xffffffff;
  for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function png(width, height, rgba) {
  const stride = width * 4 + 1;
  const raw = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    raw[y * stride] = 0;
    raw.set(rgba.subarray(y * width * 4, (y + 1) * width * 4), y * stride + 1);
  }
  const chunk = (type, data) => {
    const out = new Uint8Array(12 + data.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    out.set([...type].map(c => c.charCodeAt(0)), 4);
    out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const dv = new DataView(ihdr.buffer);
  dv.setUint32(0, width); dv.setUint32(4, height);
  ihdr[8] = 8; ihdr[9] = 6;
  const parts = [
    new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', new Uint8Array(0)),
  ];
  const file = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { file.set(p, at); at += p.length; }
  return file;
}

// Isometric render: camera at (+x, -y, +z), visible faces top/front/right.
// Painter's algorithm over occupied voxels; only exposed faces are drawn.

function inPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function fillPoly(img, W, H, poly, c, shade) {
  const xs = poly.map(p => p[0]), ys = poly.map(p => p[1]);
  const x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W - 1, Math.ceil(Math.max(...xs)));
  const y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H - 1, Math.ceil(Math.max(...ys)));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      if (!inPoly(x + 0.5, y + 0.5, poly)) continue;
      const o = (y * W + x) * 4;
      img[o] = Math.min(255, c[0] * shade);
      img[o + 1] = Math.min(255, c[1] * shade);
      img[o + 2] = Math.min(255, c[2] * shade);
      img[o + 3] = 255;
    }
}

function preview(inputPath, opts) {
  const bytes = readFileSync(inputPath);
  const { view } = scanVox(bytes);
  const parsed = parseForPalette(bytes);

  // gather all models (SIZE immediately followed by XYZI)
  const models = [];
  for (let i = 0; i < parsed.chunks.length; i++) {
    if (parsed.chunks[i].id !== 'SIZE') continue;
    const c = parsed.chunks[i], next = parsed.chunks[i + 1];
    if (!next || next.id !== 'XYZI') continue;
    const [sx, sy, sz] = [0, 1, 2].map(k => view.getUint32(c.content + k * 4, true));
    const grid = new Uint8Array(sx * sy * sz);
    for (let p = next.content + 4; p < next.content + next.contentLen; p += 4)
      grid[bytes[p] + sx * (bytes[p + 1] + sy * bytes[p + 2])] = parsed.slotOf(bytes[p + 3]);
    models.push({ sx, sy, sz, grid });
  }
  if (!models.length) throw new Error('no models in file');
  // NOTE: extra models are stacked at their own origins — scene transforms are
  // ignored in the preview (palette verification only).
  const sx = Math.max(...models.map(m => m.sx));
  const sy = Math.max(...models.map(m => m.sy));
  const sz = Math.max(...models.map(m => m.sz));
  const grid = new Uint8Array(sx * sy * sz);
  for (const m of models)
    for (let z = 0; z < m.sz; z++) for (let y = 0; y < m.sy; y++) for (let x = 0; x < m.sx; x++) {
      const v = m.grid[x + m.sx * (y + m.sy * z)];
      if (v) grid[x + sx * (y + sy * z)] = v;
    }
  const at = (x, y, z) => (x >= 0 && y >= 0 && z >= 0 && x < sx && y < sy && z < sz ? grid[x + sx * (y + sy * z)] : 0);

  // iso geometry: tile half-width uw, half-height uh, voxel height vz
  const cell = Math.max(4, Math.min(14, Math.floor(1600 / Math.max((sx + sy) / 2, sz))));
  const uw = cell, uh = cell / 2, vz = cell;
  const minU = -(sy - 1) * uw, maxU = (sx - 1) * uw + 2 * uw;
  const minV = -sz * vz - uh, maxV = (sx + sy - 2) * uh + vz + uh;
  const W = Math.ceil(maxU - minU) + 8, H = Math.ceil(maxV - minV) + 8;
  const img = new Uint8Array(W * H * 4).fill(0);
  for (let i = 0; i < img.length; i += 4) { img[i] = 245; img[i + 1] = 246; img[i + 2] = 248; img[i + 3] = 255; }
  const ox = -minU + 4, oy = -minV + 4;

  const order = [];
  for (let z = 0; z < sz; z++) for (let y = 0; y < sy; y++) for (let x = 0; x < sx; x++)
    if (at(x, y, z)) order.push([x - y + z, x, y, z]);
  order.sort((a, b) => a[0] - b[0]);

  for (const [, x, y, z] of order) {
    const c = rgbOf(parsed.dispPal, at(x, y, z));
    const cx = ox + (x - y) * uw;
    const cy = oy + (x + y) * uh - z * vz;
    if (!at(x, y, z + 1)) // top face
      fillPoly(img, W, H, [[cx + uw, cy - uh], [cx + 2 * uw, cy], [cx + uw, cy + uh], [cx, cy]], c, 1.0);
    if (!at(x, y - 1, z)) // front face (-y)
      fillPoly(img, W, H, [[cx, cy], [cx + uw, cy + uh], [cx + uw, cy + uh + vz], [cx, cy + vz]], c, 0.72);
    if (!at(x + 1, y, z)) // right face (+x)
      fillPoly(img, W, H, [[cx + uw, cy + uh], [cx + 2 * uw, cy], [cx + 2 * uw, cy + vz], [cx + uw, cy + uh + vz]], c, 0.5);
  }
  return png(W, H, img);
}

// ---------- cli --------------------------------------------------------------

function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const opts = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '-o' || a === '--output') opts.out = args[++i];
    else if (a === '--plan') opts.plan = args[++i];
    else if (a === '--matte-only') opts.matteOnly = true;
    else if (a === '--fidelity') opts.fidelity = true;
    else if (a === '--fidelity+' || a === '--fidelity-plus' || a === '--og-materials') opts.fidelityPlus = true;
    else if (a === '--og') opts.og = true;
    else if (a === '--auto-materials') opts.autoMaterials = true;
    else if (a === '--merge-matte') opts.mergeMatte = Number(args[++i]);
    else if (a === '--icon') opts.icon = true;
    else if (a === '--palette-png') opts.palettePng = args[i + 1] && !args[i + 1].startsWith('-') ? args[++i] : true;
    else positional.push(a);
  }
  if ([opts.og, opts.fidelity, opts.fidelityPlus].filter(Boolean).length > 1) {
    console.error('error: --og, --fidelity and --fidelity+ are modes — pick one');
    process.exit(1);
  }
  // fidelity+ shares fidelity's conservative classification and ordering.
  if (opts.fidelityPlus) opts.fidelity = true;
  const input = positional[0];
  if (!cmd || !['inspect', 'convert', 'preview', 'palette', 'template'].includes(cmd)
      || (cmd !== 'template' && !input)) {
    console.error(`usage:
  node vox2ogar.mjs inspect  file.vox [--og|--fidelity|--fidelity+] [--plan plan.json] [--matte-only] [--auto-materials] [--palette-png [out.png]]
  node vox2ogar.mjs convert  file.vox [-o out.vox] [--og|--fidelity|--fidelity+] [--plan plan.json] [--matte-only] [--auto-materials] [--merge-matte N]
  node vox2ogar.mjs preview  file.vox [-o out.png] [--icon]
  node vox2ogar.mjs palette  file.vox [-o out.png]   # 256x1 MagicaVoxel palette image
  node vox2ogar.mjs template [-o out.vox]            # carrier .vox: OG palette + materials`);
    process.exit(1);
  }
  try {
    if (cmd === 'inspect') {
      const r = inspect(input, opts);
      console.log(`${basename(input)}: ${r.models} model(s), ${r.voxelCount} voxels, ${r.usedSlots} palette slots used`);
      console.log(`classification: ${Object.entries(r.counts).map(([k, n]) => `${k}=${n}`).join(' ')}`);
      for (const d of r.details)
        console.log(`  slot ${String(d.slot).padStart(3)}  ${d.hex}  ${d.kind}${d.matl ? `  (MATL ${d.matl})` : ''}`);
      if (opts.palettePng) {
        const bytes = readFileSync(input);
        const parsed = parseForPalette(bytes);
        const ctx = { ...parsed, plan: { metalMin: 96, greyTolerance: 4, metalColors: [], lightColors: [], glassColors: [],
          ...(opts.plan ? JSON.parse(readFileSync(opts.plan, 'utf8')) : {}) }, opts };
        const out = typeof opts.palettePng === 'string' ? opts.palettePng
          : input.replace(/\.vox$/i, '') + '.palette.png';
        writeFileSync(out, slotMapPng({ dispPal: parsed.dispPal, used: parsed.used,
          populated: parsed.used, kindAt: s => classify(s, ctx) }));
        console.log(`palette map -> ${out}  (bright = used, dim = unused, hatched = reserved 25-32; L/G/M = classified material)`);
      }
    } else if (cmd === 'convert') {
      const { file, report, target, populated } = convert(input, opts);
      const out = opts.out || input.replace(/\.vox$/i, '') + '.ogar.vox';
      writeFileSync(out, file);
      console.log(`${basename(input)} -> ${out}`);
      console.log(JSON.stringify(report, null, 2));
      // annotated slot map of the converted palette — always emitted so the
      // result can be verified without a second command.
      const mapOut = out.replace(/\.vox$/i, '') + '.palette.png';
      writeFileSync(mapOut, targetSlotMapPng(target, new Set(report.slotsUsed), populated));
      console.log(`slot map -> ${mapOut}  (bright = used, dimmed = populated, hatched = reserved 25-32)`);
    } else if (cmd === 'palette') {
      const parsed = parseForPalette(readFileSync(input));
      const out = opts.out || input.replace(/\.vox$/i, '') + '.mvpal.png';
      writeFileSync(out, paletteStripPng(parsed));
      console.log(`${basename(input)} -> ${out}  (256x1, pixel i = colour index i+1 — import in MagicaVoxel's palette panel)`);
    } else if (cmd === 'template') {
      const out = opts.out || 'ogarverse-template.vox';
      writeFileSync(out, templateVox());
      console.log(`${out} — OG default palette + MATL materials on slots 1-24 (one marker voxel to delete); open in MagicaVoxel to load them`);
    } else {
      const out = opts.out || input.replace(/\.vox$/i, '') + '.png';
      writeFileSync(out, preview(input, opts));
      console.log(`${basename(input)} -> ${out}`);
      if (opts.icon) {
        // Stamp the render as the .vox file's Finder icon (macOS only) —
        // the poor man's QuickLook for .vox.
        const esc = s => s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
        execFileSync('osascript', ['-l', 'JavaScript', '-e',
          `ObjC.import('AppKit');
           const img = $.NSImage.alloc.initWithContentsOfFile('${esc(out)}');
           $.NSWorkspace.sharedWorkspace.setIconForFileOptions(img, '${esc(input)}', 0);`]);
        console.log(`finder icon set on ${basename(input)}`);
      }
    }
  } catch (e) {
    console.error(`error: ${e.message}`);
    process.exit(1);
  }
}
main();
