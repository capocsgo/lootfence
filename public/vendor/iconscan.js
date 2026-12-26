// Icon scanner: finds item sprites in a screenshot and matches them against the
// icon database (data/icon-index.js). The bag shows items as pictures with no
// name, so this is what lets one scan read every item at once.
//
// Two ways in:
//
// A. RRIcons.scan(part, { minScore, grid }) - the grid is known (js/finder-grid.js found it).
//    Nothing is searched for: the picture is read slot by slot.
//    1. Between every two cells the divider is looked for. Cells with no divider between
//       them are one item of several cells: together they make a slot (1x1, 2x1, 1x2, 2x2...).
//    2. A slot with nothing in it, or locked, is told in a few microseconds and skipped.
//    3. The sprite in a slot is whatever differs from the slot's own colour, minus the
//       stack count and the mouse cursor.
//    4. Only sprites that can be it are compared: the game draws every icon at one scale
//       (160 icon pixels to a cell), so the size of the sprite on screen rules out nearly
//       everything, and an item the database does not have matches nothing of its size.
//       A rough 8x8 comparison picks the best 16 of what is left, the 24x24 one decides.
//    5. Every hit and reject carries its slot { c0, r0, cw, ch }, so nobody has to work out
//       again which cells an item covers.
//
// B. RRIcons.scan(image, { minScore }) - no grid (the item scanner, js/scanner.js).
//    1. Edges are detected on a reduced copy of the screenshot and grouped into
//       blobs. A blob that sits on a calm background (a bag cell) is stretched to
//       the same 24x24 grid as the stored sprites and compared with every sprite
//       of a similar shape, looking only at the sprite's own pixels so the cell
//       background and its rarity colour do not matter.
//    2. The bag is a grid. Its cells are found from the items read in step 1, and
//       every cell nothing was read in is looked at on its own, with the stack
//       count and the mouse cursor taken out first.
//
// In both: look-alikes (the safe keys are one key with a different coloured head) are
// told apart by the pixels where they differ, in real colour, and every comparison
// ignores the pixels that fit worst, so a cursor or a count drawn over part of an icon
// does not hide it.
window.RRIcons = (function () {
  const N = window.RR_ICON_N || 24, NN = N * N;
  const WORK_W = 1280;
  const ICON_CELL = 160;  // the icons are drawn at 160 pixels to a bag cell: on screen an icon is its size * cell / 160
  const C = 8, CC = C * C, CB = N / C; // the rough descriptor: 8x8 blocks of 3x3 grid positions

  // Decode descriptors once: the pixels of the sprite (alpha mask), with the
  // gray values normalized so a dot product gives the correlation directly.
  // Different appearances can share one item ID. The current sprite follows
  // its alternate so the collection overlay uses the current dimensions.
  const allTemplates = (window.RR_ICONS || []).map(t => {
    const raw = Uint8Array.from(atob(t.d), c => c.charCodeAt(0)); // RGBA
    const idx = [], val = [], col = [];
    for (let i = 0; i < NN; i++) if (raw[i * 4 + 3] > 128) { idx.push(i); val.push(raw[i * 4] * 0.299 + raw[i * 4 + 1] * 0.587 + raw[i * 4 + 2] * 0.114); }
    // Colour vector: all reds, then greens, then blues of the sprite's pixels,
    // normalized together so that hue differences survive (a red key head
    // against a blue one), not just light and dark.
    for (let c = 0; c < 3; c++) for (const i of idx) col.push(raw[i * 4 + c]);
    const cm = col.reduce((a, b) => a + b, 0) / (col.length || 1);
    let cs = 0; for (const v of col) cs += (v - cm) * (v - cm);
    cs = Math.sqrt(cs) || 1;
    const mean = val.reduce((a, b) => a + b, 0) / (val.length || 1);
    let sd = 0; for (const v of val) sd += (v - mean) * (v - mean);
    sd = Math.sqrt(sd) || 1;
    // Real colours of the solid pixels, per grid position (-1 where see-through).
    const solid = new Int16Array(NN * 3).fill(-1);
    for (let i = 0; i < NN; i++) if (raw[i * 4 + 3] > 200) for (let c = 0; c < 3; c++) solid[i * 3 + c] = raw[i * 4 + c];
    // The rough descriptor: gray and colour of each 3x3 block the sprite covers, normalized
    // the same way, to pick out the few sprites worth a full comparison.
    const m8 = new Uint8Array(CC), g8 = new Float32Array(CC), c8 = new Float32Array(CC * 3); let n8 = 0;
    for (let by = 0; by < C; by++) for (let bx = 0; bx < C; bx++) {
      let n = 0, g = 0, r0 = 0, r1 = 0, r2 = 0;
      for (let y = 0; y < CB; y++) for (let x = 0; x < CB; x++) { const i = (by * CB + y) * N + bx * CB + x; if (raw[i * 4 + 3] > 128) { n++; g += raw[i * 4] * 0.299 + raw[i * 4 + 1] * 0.587 + raw[i * 4 + 2] * 0.114; r0 += raw[i * 4]; r1 += raw[i * 4 + 1]; r2 += raw[i * 4 + 2]; } }
      const k = by * C + bx;
      if (n >= 5) { m8[k] = 1; n8++; g8[k] = g / n; c8[k] = r0 / n; c8[CC + k] = r1 / n; c8[2 * CC + k] = r2 / n; }
    }
    const norm = (v, parts) => { let s = 0, q = 0, m = 0; for (let p = 0; p < parts; p++) for (let k = 0; k < CC; k++) if (m8[k]) { s += v[p * CC + k]; m++; } s /= m || 1; for (let p = 0; p < parts; p++) for (let k = 0; k < CC; k++) if (m8[k]) { v[p * CC + k] -= s; q += v[p * CC + k] * v[p * CC + k]; } q = Math.sqrt(q) || 1; for (let i = 0; i < v.length; i++) v[i] /= q; };
    norm(g8, 1); norm(c8, 3);
    // The sprite's outline, a little fattened: where a picture of this item can have pixels.
    const alpha = new Uint8Array(NN), wide = new Uint8Array(NN);
    for (let i = 0; i < NN; i++) if (raw[i * 4 + 3] > 128) alpha[i] = 1;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) { let on = 0; for (let dy = -2; dy <= 2 && !on; dy++) for (let dx = -2; dx <= 2; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && xx >= 0 && yy < N && xx < N && alpha[yy * N + xx]) { on = 1; break; } } wide[y * N + x] = on; }
    return {
      ids: t.ids, w: t.w, h: t.h, ar: t.w / t.h, lar: Math.log(t.w / t.h), idx: Uint16Array.from(idx), val: Float32Array.from(val.map(v => (v - mean) / sd)), col: Float32Array.from(col.map(v => (v - cm) / cs)), solid, cover: idx.length / NN,
      // how many cells the item takes: icons of one cell are at most about 130 pixels across
      spanW: t.w > 135 ? Math.max(2, Math.ceil(t.w / ICON_CELL - 0.12)) : 1, spanH: t.h > 135 ? Math.max(2, Math.ceil(t.h / ICON_CELL - 0.12)) : 1,
      m8, n8, g8, c8, alpha, wide, stack: t.stack
    };
  }).filter(t => t.idx.length >= 40);

  // Stack artwork is checked against the cell centre. Keeping those samples
  // out of the usual shortlist preserves the ranking of unrelated sprites.
  const templates = allTemplates.filter(t => !t.stack);
  const stacks = allTemplates.filter(t => t.stack);
  // Try the cell centre and adjacent pixel first. A divider is usually two
  // pixels wide, so either edge can be the origin reported by the grid.
  const stackOffsets = [[1,1], [0,0], [1,0], [0,1]];
  for (let j = -5; j <= 5; j++) for (let i = -3; i <= 3; i++)
    if (i || j) stackOffsets.push([i,j]);
  for (const t of stacks) {
    t.probes = Array.from({length:16}, (_,a) => {
      const k = t.idx[Math.floor((a + 0.5) * t.idx.length / 16)];
      return { x:(k % N + 0.5) / N, y:(Math.floor(k / N) + 0.5) / N, u:k * 3 };
    });
  }
  // Both Electronics icons (139 px and 148 px since winter) fit one cell.
  // The MS MIC logo can fall across a false cell divider.
  const electronics = templates.filter(t => t.ids[0] === 'electronics_box_1');
  // Brown Medications bag without the side bottle. Keep the old art for larger stacks.
  const medBag = templates.find(t => t.ids[0] === 'pharma_pack_1' && t.w === 82 && t.h === 103);
  const msMic = templates.find(t => t.ids[0] === 'headphones_2');
  // The winter wrapper follows the original brick in the icon index.
  const winterBrick = templates.filter(t => t.ids[0] === 'drugs_bricket_1').pop();

  // ── Full-resolution icons, for the final choice between look-alikes ───────
  // The 24x24 descriptors are enough to find an item, not to tell two keys
  // apart by the small coloured head. For that the real icons are loaded once,
  // quietly, after the app has started, and drawn at the size seen on screen.
  const HI = new Map(); // id -> { img, x, y, w, h } (the icon and its visible box)
  const hiCache = new Map();
  function preload() {
    const ids = [...new Set(templates.map(t => t.ids[0]))];
    let i = 0;
    const next = () => {
      const batch = ids.slice(i, i += 16);
      if (!batch.length) return;
      let left = batch.length;
      const done = () => { if (--left === 0) setTimeout(next, 20); };
      batch.forEach(id => {
        const img = new Image();
        img.onload = () => { try { HI.set(id, visibleBox(img)); } catch (e) { /* skip this icon */ } done(); };
        img.onerror = done;
        img.src = '../data/icons/' + id + '.webp';
      });
    };
    next();
  }
  function visibleBox(img) {
    const c = document.createElement('canvas'); c.width = img.width; c.height = img.height;
    const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(img, 0, 0);
    const d = x.getImageData(0, 0, c.width, c.height).data;
    let x0 = c.width, y0 = c.height, x1 = -1, y1 = -1;
    for (let y = 0; y < c.height; y++) for (let k = 0; k < c.width; k++) if (d[(y * c.width + k) * 4 + 3] > 128) { if (k < x0) x0 = k; if (k > x1) x1 = k; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    return { img, x: x0, y: y0, w: Math.max(1, x1 - x0 + 1), h: Math.max(1, y1 - y0 + 1) };
  }
  let hiSheet = null; // one canvas for drawing icons at screen size, made once
  function render(id, w, h) {
    const key = id + '|' + w + '|' + h;
    if (hiCache.has(key)) return hiCache.get(key);
    if (!hiSheet) { const c = document.createElement('canvas'); hiSheet = { c, x: c.getContext('2d', { willReadFrequently: true }) }; }
    const ic = HI.get(id), c = hiSheet.c, x = hiSheet.x;
    if (c.width < w || c.height < h) { c.width = Math.max(c.width, w, 96); c.height = Math.max(c.height, h, 96); }
    x.imageSmoothingQuality = 'high';
    x.clearRect(0, 0, w, h);
    x.drawImage(ic.img, ic.x, ic.y, ic.w, ic.h, 0, 0, w, h);
    const d = x.getImageData(0, 0, w, h).data;
    if (hiCache.size > 400) hiCache.clear();
    hiCache.set(key, d);
    return d;
  }
  if (typeof window !== 'undefined' && typeof document !== 'undefined') {
    if (document.readyState === 'complete') setTimeout(preload, 1200);
    else window.addEventListener('load', () => setTimeout(preload, 1200));
  }

  // Look-alike groups from the item names: safe_key_1 … safe_key_14 are one group,
  // police_badge_1 … _3 another. The full-resolution check compares a whole group.
  const familyOf = t => t.ids[0].replace(/_m?\d+(_(full|cumulative))?$/, '');
  const FAMILY = new Map();
  for (const t of templates) { const k = familyOf(t); if (!FAMILY.has(k)) FAMILY.set(k, []); FAMILY.get(k).push(t); t.family = k; }

  function correlate(patch, t, skip) {
    if (skip) return correlateSkip(patch, t, skip);
    let sum = 0, sq = 0, dot = 0; const n = t.idx.length;
    for (let k = 0; k < n; k++) { const v = patch[t.idx[k]]; sum += v; sq += v * v; dot += v * t.val[k]; }
    const sd = Math.sqrt(Math.max(1e-6, sq - sum * sum / n));
    // A flat patch (an empty slot's gray silhouette) has almost no contrast: not a match.
    if (sd < 6 * Math.sqrt(n) / 4) return 0;
    return dot / sd;
  }
  // Correlation over the grid positions that are not hidden (by the mouse cursor).
  function correlateSkip(patch, t, skip) {
    let m = 0, sp = 0, sv = 0, spp = 0, svv = 0, spv = 0;
    for (let k = 0; k < t.idx.length; k++) {
      if (skip[t.idx[k]]) continue;
      const p = patch[t.idx[k]], v = t.val[k];
      m++; sp += p; sv += v; spp += p * p; svv += v * v; spv += p * v;
    }
    const vp = spp - sp * sp / m, vv = svv - sv * sv / m;
    if (m < 30 || vp < 36 * m / 16 || vv <= 0) return 0;
    return (spv - sp * sv / m) / Math.sqrt(vp * vv);
  }
  function correlateColourSkip(rgb, t, skip) {
    const n = t.idx.length;
    let m = 0, sp = 0, sv = 0, spp = 0, svv = 0, spv = 0;
    for (let c = 0; c < 3; c++) for (let k = 0; k < n; k++) {
      if (skip[t.idx[k]]) continue;
      const p = rgb[c * NN + t.idx[k]], v = t.col[c * n + k];
      m++; sp += p; sv += v; spp += p * p; svv += v * v; spv += p * v;
    }
    const vp = spp - sp * sp / m, vv = svv - sv * sv / m;
    if (m < 60 || vp <= 0 || vv <= 0) return 0;
    return (spv - sp * sv / m) / Math.sqrt(vp * vv);
  }
  // The same correlation after dropping the pixels that fit worst (a cursor, a
  // count or a durability bar over part of the icon).
  const resid = new Float32Array(NN), order = new Float32Array(NN);
  function correlateRobust(patch, t, trim) {
    const n = t.idx.length;
    let sum = 0, dot = 0;
    for (let k = 0; k < n; k++) { const v = patch[t.idx[k]]; sum += v; dot += v * t.val[k]; }
    const b = sum / n, a = dot; // the template values have mean 0 and length 1
    for (let k = 0; k < n; k++) { const r = Math.abs(patch[t.idx[k]] - b - a * t.val[k]); resid[k] = r; order[k] = r; }
    const sorted = order.subarray(0, n).sort();
    const cut = sorted[Math.min(n - 1, Math.floor(n * (1 - trim)))];
    let m = 0, sp = 0, sv = 0, spp = 0, svv = 0, spv = 0;
    for (let k = 0; k < n; k++) {
      if (resid[k] > cut) continue;
      const p = patch[t.idx[k]], v = t.val[k];
      m++; sp += p; sv += v; spp += p * p; svv += v * v; spv += p * v;
    }
    const vp = spp - sp * sp / m, vv = svv - sv * sv / m;
    if (m < 20 || vp < 36 * m / 16 || vv <= 0) return 0;
    return (spv - sp * sv / m) / Math.sqrt(vp * vv);
  }

  function correlateColour(rgb, t) {
    const n = t.idx.length; let sum = 0, sq = 0, dot = 0;
    for (let c = 0; c < 3; c++) for (let k = 0; k < n; k++) { const v = rgb[c * NN + t.idx[k]]; sum += v; sq += v * v; dot += v * t.col[c * n + k]; }
    const sd = Math.sqrt(Math.max(1e-6, sq - sum * sum / (3 * n)));
    return dot / sd;
  }
  // Colour correlation without the worst-fitting pixels (a white cursor over the icon).
  const cres = new Float32Array(NN), cord = new Float32Array(NN);
  function correlateColourRobust(rgb, t, trim) {
    const n = t.idx.length;
    let sum = 0, dot = 0;
    for (let c = 0; c < 3; c++) for (let k = 0; k < n; k++) { const v = rgb[c * NN + t.idx[k]]; sum += v; dot += v * t.col[c * n + k]; }
    const b = sum / (3 * n), a = dot; // the colour vector has mean 0 and length 1
    for (let k = 0; k < n; k++) {
      let r = 0; for (let c = 0; c < 3; c++) r += Math.abs(rgb[c * NN + t.idx[k]] - b - a * t.col[c * n + k]);
      cres[k] = r; cord[k] = r;
    }
    const cut = cord.subarray(0, n).sort()[Math.min(n - 1, Math.floor(n * (1 - trim)))];
    let m = 0, sp = 0, sv = 0, spp = 0, svv = 0, spv = 0;
    for (let k = 0; k < n; k++) {
      if (cres[k] > cut) continue;
      for (let c = 0; c < 3; c++) { const p = rgb[c * NN + t.idx[k]], v = t.col[c * n + k]; m++; sp += p; sv += v; spp += p * p; svv += v * v; spv += p * v; }
    }
    const vp = spp - sp * sp / m, vv = svv - sv * sv / m;
    if (m < 30 || vp <= 0 || vv <= 0) return 0;
    return (spv - sp * sv / m) / Math.sqrt(vp * vv);
  }
  // The rough comparison: the 24x24 gray and colour patches as 8x8 blocks, against the
  // sprite's own blocks. Half gray, half colour, like the real score.
  const p8 = new Float32Array(CC * 4);
  function rough(patch, rgb) {
    for (let by = 0; by < C; by++) for (let bx = 0; bx < C; bx++) {
      let g = 0, r0 = 0, r1 = 0, r2 = 0;
      for (let y = 0; y < CB; y++) for (let x = 0; x < CB; x++) { const i = (by * CB + y) * N + bx * CB + x; g += patch[i]; r0 += rgb[i]; r1 += rgb[NN + i]; r2 += rgb[2 * NN + i]; }
      const k = by * C + bx; p8[k] = g; p8[CC + k] = r0; p8[2 * CC + k] = r1; p8[3 * CC + k] = r2;
    }
  }
  function roughScore(t) {
    let sum = 0, sq = 0, dot = 0, cs = 0, cq = 0, cd = 0; const m = t.m8, g = t.g8, c = t.c8;
    for (let k = 0; k < CC; k++) if (m[k]) {
      const v = p8[k]; sum += v; sq += v * v; dot += v * g[k];
      const a = p8[CC + k], b = p8[2 * CC + k], e = p8[3 * CC + k]; cs += a + b + e; cq += a * a + b * b + e * e; cd += a * c[k] + b * c[CC + k] + e * c[2 * CC + k];
    }
    const sd = Math.sqrt(Math.max(1e-6, sq - sum * sum / t.n8)), cdv = Math.sqrt(Math.max(1e-6, cq - cs * cs / (3 * t.n8)));
    return 0.5 * dot / sd + 0.5 * cd / cdv;
  }
  // Same as sample(), for the three colour channels of the RGBA image.
  function sampleColour(rgba, W, H, x0, y0, x1, y1, out) {
    const sx = (x1 - x0) / N, sy = (y1 - y0) / N;
    for (let j = 0; j < N; j++) {
      const fy = Math.min(H - 1.001, Math.max(0, y0 + (j + 0.5) * sy - 0.5)), iy = fy | 0, wy = fy - iy;
      for (let i = 0; i < N; i++) {
        const fx = Math.min(W - 1.001, Math.max(0, x0 + (i + 0.5) * sx - 0.5)), ix = fx | 0, wx = fx - ix;
        const p = (iy * W + ix) * 4;
        for (let c = 0; c < 3; c++) out[c * NN + j * N + i] = (rgba[p + c] * (1 - wx) + rgba[p + 4 + c] * wx) * (1 - wy) + (rgba[p + W * 4 + c] * (1 - wx) + rgba[p + W * 4 + 4 + c] * wx) * wy;
      }
    }
  }

  // Samples the box (x0,y0,x1,y1) of the gray image into an NxN patch.
  function sample(gray, W, H, x0, y0, x1, y1, out) {
    const sx = (x1 - x0) / N, sy = (y1 - y0) / N;
    for (let j = 0; j < N; j++) {
      const fy = Math.min(H - 1.001, Math.max(0, y0 + (j + 0.5) * sy - 0.5)), iy = fy | 0, wy = fy - iy;
      for (let i = 0; i < N; i++) {
        const fx = Math.min(W - 1.001, Math.max(0, x0 + (i + 0.5) * sx - 0.5)), ix = fx | 0, wx = fx - ix;
        const p = iy * W + ix;
        out[j * N + i] = (gray[p] * (1 - wx) + gray[p + 1] * wx) * (1 - wy) + (gray[p + W] * (1 - wx) + gray[p + W + 1] * wx) * wy;
      }
    }
  }

  // Rarity colours of the game's item cells, as hues (degrees).
  const RARITY_HUE = { 2: 130, 3: 207, 4: 262, 5: 36, 6: 0 };
  const hueGap = (x, y) => { const d = Math.abs(x - y) % 360; return d > 180 ? 360 - d : d; };

  // Picks the rarity among the ones this sprite can actually have. The cell
  // colour only has to tell those few apart, which is far more reliable than
  // naming a colour outright. Returns 0 when the colour does not settle it.
  function pickRarity(colour, rarities) {
    const set = [...new Set(rarities)];
    if (set.length === 1) return set[0];
    if (!colour) return 0;
    const coloured = set.filter(r => r > 1);
    if (colour.chroma < 16 || colour.sat < 0.16) return set.includes(1) ? 1 : 0;
    const ranked = coloured.map(r => ({ r, d: hueGap(colour.hue, RARITY_HUE[r]) })).sort((x, y) => x.d - y.d);
    if (!ranked.length || ranked[0].d > 48) return 0;
    if (ranked.length > 1 && ranked[1].d - ranked[0].d < 18) return 0;
    return ranked[0].r;
  }

  // ── Working memory, reused from one scan to the next ───────────────────────
  const MEM = {};
  function buf(name, Type, len) { let b = MEM[name]; if (!b || b.length < len) b = MEM[name] = new Type(len); return b; }
  let work = null; // the one canvas a picture is drawn on to get at its pixels
  function pixelsOf(image, W, H) {
    if (!work) { const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(W, H) : document.createElement('canvas'); work = { c, x: c.getContext('2d', { willReadFrequently: true }) }; }
    if (work.c.width !== W || work.c.height !== H) { work.c.width = W; work.c.height = H; }
    work.x.imageSmoothingQuality = 'high';
    work.x.drawImage(image, 0, 0, W, H);
    return work.x.getImageData(0, 0, W, H).data;
  }
  const patch = new Float32Array(NN), colourPatch = new Float32Array(NN * 3);
  const HIST = new Float64Array(444), WSUM = new Float64Array(444), CNT = new Uint32Array(444);
  const jitter = [[0, 0, 0, 0], [-1, -1, 1, 1], [1, 1, -1, -1], [-2, -2, 2, 2]];

  function scan(image, opts) {
    opts = opts || {};
    const minScore = opts.minScore || 0.7;
    const G = opts.grid || null;
    // The picture's pixels. With a grid they are read where they are, at their own size;
    // without one a reduced copy is searched.
    let W, H, f, rgba, gray;
    if (G) {
      f = 1; W = image.width; H = image.height;
      if (image.data && image.stride) {
        // a window on a bigger picture (js/finder-grid.js): its rows are copied side by side
        rgba = buf('rgba', Uint8ClampedArray, W * H * 4);
        const src = image.data, st = image.stride * 4, x0 = (image.x || 0) * 4, y0 = image.y || 0;
        for (let y = 0; y < H; y++) { const o = (y0 + y) * st + x0; rgba.set(src.subarray(o, o + W * 4), y * W * 4); }
      } else rgba = image.data && image.data.length >= W * H * 4 ? image.data : pixelsOf(image, W, H);
      gray = buf('gray', Float32Array, W * H);
    } else {
      f = Math.min(1, WORK_W / image.width);
      W = Math.round(image.width * f); H = Math.round(image.height * f);
      rgba = pixelsOf(image, W, H);
      gray = buf('gray', Float32Array, W * H);
      for (let i = 0, p = 0, n = W * H; i < n; i++, p += 4) gray[i] = rgba[p] * 0.299 + rgba[p + 1] * 0.587 + rgba[p + 2] * 0.114;
    }

    const rejects = [], lookLog = [], dbg = [];
    const prof = opts.prof || null, tick = prof ? () => performance.now() : () => 0, tock = prof ? (k, t) => { prof[k] = (prof[k] || 0) + performance.now() - t; } : () => {};
    // Pixels covered by the mouse cursor (filled in by spriteBox).
    let cursorMap = null, lastCols = null, grown = null;
    // How light "white" is in this picture: the stack counts and the cursor are the whitest
    // things in it, 255 unless the picture is dimmed (a dark monitor setting, a night filter).
    let whiteMin = 205;
    if (G) {
      let top = 0;
      for (let y = 1; y < H; y += 3) for (let x = 1, q = (y * W + 1) * 4; x < W; x += 3, q += 12) { const r = rgba[q], g = rgba[q + 1], b = rgba[q + 2], lo = r < g ? (r < b ? r : b) : (g < b ? g : b); if (lo > top && (r > g ? (r > b ? r : b) : (g > b ? g : b)) - lo < 30) top = lo; }
      if (top < 235) whiteMin = Math.max(150, top * 0.8);
    }
    // Which of the 24x24 grid positions of a box fall on the cursor.
    function skipMask(x0, y0, x1, y1) {
      const m = new Uint8Array(NN), sx = (x1 - x0) / N, sy = (y1 - y0) / N;
      let any = 0;
      for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
        const cx = Math.round(x0 + (i + 0.5) * sx), cy = Math.round(y0 + (j + 0.5) * sy);
        let hit = 0;
        for (let dy = -1; dy <= 1 && !hit; dy++) for (let dx = -1; dx <= 1; dx++) { const x = cx + dx, y = cy + dy; if (x >= 0 && y >= 0 && x < W && y < H && cursorMap[y * W + x]) { hit = 1; break; } }
        if (hit) { m[j * N + i] = 1; any++; }
      }
      return any ? m : null;
    }

    // Look-alikes: among sprites of the same outline, the one whose real colours
    // fit best on the pixels where those sprites differ from each other (a key's
    // head, not its gold body). The worst-fitting pixels are left out.
    // Full-resolution choice: each candidate's icon is drawn at the box size and
    // laid over the screenshot (with a small position search). The pixels where
    // the candidates differ count most, and the worst-fitting 15% are left out.
    // exact: the distances themselves matter to the caller (not only which one is smallest).
    function hiPick(cands, b, exact) {
      if (cands.some(x => !HI.has(x.t.ids[0]))) return null;
      const T0 = tick(); try { return hiPick2(cands, b, exact); } finally { tock('hi', T0); if (prof) prof.hiN = (prof.hiN || 0) + cands.length; }
    }
    function hiPick2(cands, b, exact) {
      const bw = Math.max(8, Math.round(b.x1 - b.x0) + 1), bh = Math.max(8, Math.round(b.y1 - b.y0) + 1), n = bw * bh;
      const R = cands.map(x => render(x.t.ids[0], bw, bh)), nr = R.length;
      // a big sprite has pixels to spare: every other one in each direction is enough
      const st = n > 3600 && !exact ? 2 : 1;
      // How much the candidates differ at each pixel: the mean squared colour distance over
      // every pair of them (3000 for a pair of which one has no pixel there), plus 40.
      // (The sum over all pairs of |a - c|^2 is s * sum|a|^2 - |sum a|^2: no pairs are walked.)
      const w = buf('hiw', Float32Array, n);
      for (let py = 0; py < bh; py += st) for (let px = 0; px < bw; px += st) {
        const p = py * bw + px, q = p * 4; let s = 0, r = 0, g = 0, bl = 0, sq = 0;
        for (let a = 0; a < nr; a++) { const d = R[a]; if (d[q + 3] > 200) { s++; const v0 = d[q], v1 = d[q + 1], v2 = d[q + 2]; r += v0; g += v1; bl += v2; sq += v0 * v0 + v1 * v1 + v2 * v2; } }
        const pairs = s * (s - 1) / 2 + s * (nr - s);
        w[p] = pairs ? (s * (nr - s) * 3000 + s * sq - (r * r + g * g + bl * bl)) / pairs + 40 : (R[0][q + 3] > 200 ? 40 : 0);
      }
      const bx = Math.round(b.x0), by = Math.round(b.y0);
      const hist = HIST, wsum = WSUM, cnt = CNT, least = st > 1 ? 24 : 40;
      // Distance of one candidate at one offset: weighted mean colour distance,
      // leaving out its worst-fitting 15% of pixels (histogram, no sorting).
      const at = (r, dx, dy) => {
        cnt.fill(0); hist.fill(0); wsum.fill(0);
        let m = 0;
        for (let py = 0; py < bh; py += st) {
          const sy = by + dy + py; if (sy < 0 || sy >= H) continue;
          for (let px = 0; px < bw; px += st) {
            const p = py * bw + px; if (r[p * 4 + 3] <= 200) continue;
            const sx = bx + dx + px; if (sx < 0 || sx >= W) continue;
            if (cursorMap && cursorMap[sy * W + sx]) continue;
            const q = (sy * W + sx) * 4;
            const e0 = rgba[q] - r[p * 4], e1 = rgba[q + 1] - r[p * 4 + 1], e2 = rgba[q + 2] - r[p * 4 + 2];
            const d = Math.sqrt(e0 * e0 + e1 * e1 + e2 * e2), k = d | 0;
            cnt[k]++; hist[k] += w[p] * d; wsum[k] += w[p]; m++;
          }
        }
        if (m < least) return Infinity;
        const keep = Math.floor(m * 0.85);
        let seen = 0, num = 0, den = 0;
        for (let k = 0; k < 444 && seen < keep; k++) { seen += cnt[k]; num += hist[k]; den += wsum[k]; }
        return num / (den || 1);
      };
      // First every candidate at the box position, then a small position search
      // for the four that fit best.
      const first = cands.map((x, k) => ({ x, k, d: Math.min(at(R[k], 0, 0), at(R[k], -1, -1), at(R[k], 1, 1)) })).sort((p, q) => p.d - q.d);
      // One that fits far better than the rest stays the best wherever the others are moved to.
      const clear = !exact && first.length > 1 && first[1].d - first[0].d >= 8;
      let best = null;
      first.forEach((fi, rank) => {
        let d = fi.d;
        if (rank < 4 && !clear) for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { if (Math.abs(dx) + Math.abs(dy) === 0 || (dx === dy && Math.abs(dx) === 1)) continue; const v = at(R[fi.k], dx, dy); if (v < d) d = v; }
        if (opts.debug) lookLog.push({ at: [bx, by], id: fi.x.t.ids[0], hi: +d.toFixed(1), shape: +fi.x.shape.toFixed(3), score: +fi.x.score.toFixed(3) });
        if (!best || d < best.dist) { const second = best ? best.dist : Infinity; best = Object.assign({ dist: d, second }, fi.x); }
        else if (d < best.second) best.second = d;
      });
      return best;
    }

    function pickLookalike(cands, b) {
      if (cands.length < 2) return cands[0];
      const hi = hiPick(cands, b);
      if (hi) return hi;
      // Each candidate is judged on its own solid pixels, weighted by how much it
      // differs there from the other candidates: a key's coloured head counts,
      // the gold body they all share hardly does. A pixel only this candidate
      // covers (a different head shape) counts fully.
      let best = null;
      const d = new Float32Array(NN), w = new Float32Array(NN), srt = new Float32Array(NN);
      for (const x of cands) {
        sampleColour(rgba, W, H, b.x0 + x.j[0], b.y0 + x.j[1], b.x1 + x.j[2], b.y1 + x.j[3], colourPatch);
        let n = 0;
        for (let i = 0; i < NN; i++) {
          if (x.t.solid[i * 3] < 0) continue;
          let diff = 0, others = 0;
          for (const o of cands) {
            if (o === x) continue;
            if (o.t.solid[i * 3] < 0) { diff += 3000; others++; continue; }
            let e = 0; for (let ch = 0; ch < 3; ch++) { const q = x.t.solid[i * 3 + ch] - o.t.solid[i * 3 + ch]; e += q * q; }
            diff += e; others++;
          }
          let e = 0; for (let ch = 0; ch < 3; ch++) { const q = colourPatch[ch * NN + i] - x.t.solid[i * 3 + ch]; e += q * q; }
          d[n] = Math.sqrt(e); w[n] = diff / (others || 1) + 40; srt[n] = d[n]; n++;
        }
        if (n < 30) continue;
        const cut = srt.subarray(0, n).sort()[Math.floor(n * 0.85)];
        let num = 0, den = 0;
        for (let k = 0; k < n; k++) if (d[k] <= cut) { num += w[k] * d[k]; den += w[k]; }
        const dist = num / (den || 1);
        if (!best || dist < best.dist) best = Object.assign({ dist }, x);
        if (opts.debug) lookLog.push({ at: [Math.round(b.x0), Math.round(b.y0)], id: x.t.ids[0], dist: +dist.toFixed(1), shape: +x.shape.toFixed(3), score: +x.score.toFixed(3) });
      }
      return best || cands[0];
    }

    // Reads one box: shape first, then colour, then look-alikes. Returns null when nothing fits.
    // robust: also score without the worst-fitting pixels. Only for spots known to be
    // bag cells; elsewhere it would let random clutter pass as an item.
    // slot: { p, cw, ch } when the box is the sprite of a slot of a known grid. The sprites
    // that can be it are then picked by their size on screen, and the rejects carry the slot.
    let why = "";
    function readBox(b, need, robust, slot) {
      why = "";
      const strictNeed = need;
      if (b.cursor) need = Math.min(need, 0.45);
      const ar = b.w / b.h, lar = Math.log(ar);
      // The sprites worth comparing.
      let list = [];
      if (slot) {
        // On screen an icon is its own size times cell / 160. The box found is a little
        // tighter than that (soft edges), never much bigger; under the cursor it can be
        // anything smaller. An item of two cells is not in a slot of one, nor the reverse.
        const k = slot.p / ICON_CELL, lo = b.cursor ? 0.55 : 0.8, hi = b.cursor ? 1.25 : 1.16;
        for (const t of templates) {
          if (t.spanW > slot.cw || t.spanH > slot.ch || (slot.cw > 1 && t.w <= 120) || (slot.ch > 1 && t.h <= 120)) continue;
          // (a pixel or two is lost at each edge whatever the size: that counts for more in a small window)
          const ew = t.w * k, eh = t.h * k;
          if (b.w >= ew * lo - 1.5 && b.w <= ew * hi + 1.5 && b.h >= eh * lo - 1.5 && b.h <= eh * hi + 1.5) list.push(t);
        }
      } else for (const t of templates) if (Math.abs(lar - t.lar) <= 0.22) list.push(t);
      const most = slot ? 16 : 24;
      if (list.length > most) {
        // Too many for a full comparison each: the rough one picks the best, and whatever
        // looks like the best few (the other keys, the other lids) comes along.
        sample(gray, W, H, b.x0, b.y0, b.x1, b.y1, patch); sampleColour(rgba, W, H, b.x0, b.y0, b.x1, b.y1, colourPatch); rough(patch, colourPatch);
        const ranked = list.map(t => ({ t, s: roughScore(t) })).sort((x, y) => y.s - x.s), keep = new Set(ranked.slice(0, most).map(x => x.t));
        for (const x of ranked.slice(0, 4)) for (const t of FAMILY.get(x.t.family) || []) if (list.includes(t)) keep.add(t);
        list = list.filter(t => keep.has(t));
      }
      const shape = new Map(); // template -> { s, j }
      let top = 0, topT = null;
      const skips = b.cursor ? jitter.map(j => skipMask(b.x0 + j[0], b.y0 + j[1], b.x1 + j[2], b.y1 + j[3])) : null;
      for (const [ji, j] of jitter.entries()) {
        sample(gray, W, H, b.x0 + j[0], b.y0 + j[1], b.x1 + j[2], b.y1 + j[3], patch);
        const skip = skips && skips[ji];
        for (const t of list) {
          const s = correlate(patch, t, skip);
          if (s > top) { top = s; topT = t; }
          if (s < need - 0.3) continue;
          const cur = shape.get(t);
          if (!cur || s > cur.s) shape.set(t, { s, j, skip });
        }
      }
      // A small sprite (a ring, an earring) is a few pixels on screen: the box found for it
      // is off by a good part of its size, and it scores poorly however right it is. For
      // the best few, the box the icon would have at the game's scale is tried instead,
      // around the same centre and two pixels to every side.
      if (slot && !b.cursor && shape.size && (top < 0.82 || (b.w < slot.p * 0.58 && b.h < slot.p * 0.62))) {
        const k = slot.p / ICON_CELL, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2;
        for (const [t, m] of [...shape.entries()].sort((x, y) => y[1].s - x[1].s).slice(0, 3)) {
          const hw = t.w * k / 2, hh = t.h * k / 2;
          for (let dy = -2; dy <= 2; dy += 2) for (let dx = -2; dx <= 2; dx += 2) {
            const j = [cx - hw + dx - b.x0, cy - hh + dy - b.y0, cx + hw + dx - b.x1, cy + hh + dy - b.y1];
            sample(gray, W, H, b.x0 + j[0], b.y0 + j[1], b.x1 + j[2], b.y1 + j[3], patch);
            const s = correlate(patch, t, null);
            if (s > m.s) { m.s = s; m.j = j; if (s > top) { top = s; topT = t; } }
          }
        }
      }
      // Rescue: score the best few again without their worst pixels.
      const short = robust ? [...shape.entries()].sort((x, y) => y[1].s - x[1].s).slice(0, 24) : [];
      for (const [t, m] of short) {
        if (m.skip) continue; // the cursor is already left out exactly
        sample(gray, W, H, b.x0 + m.j[0], b.y0 + m.j[1], b.x1 + m.j[2], b.y1 + m.j[3], patch);
        const r = correlateRobust(patch, t, 0.14) - 0.03;
        if (r > m.s) { m.s = r; if (r > top) { top = r; topT = t; } }
      }
      const reject = (id, score) => { const r = { id, score, ar: +ar.toFixed(2), box: [Math.round(b.x0 / f), Math.round(b.y0 / f), Math.round(b.w / f), Math.round(b.h / f)] }; if (slot) r.slot = slot.at; rejects.push(r); };
      if (top < need) { reject(topT ? topT.ids[0] : null, top); return null; }
      // Colour: sprites that share a shape are told apart by their colours.
      const scored = [];
      for (const [t, m] of shape) {
        if (m.s < top - 0.2) continue;
        sampleColour(rgba, W, H, b.x0 + m.j[0], b.y0 + m.j[1], b.x1 + m.j[2], b.y1 + m.j[3], colourPatch);
        const col = m.skip ? correlateColourSkip(colourPatch, t, m.skip) : robust ? Math.max(correlateColour(colourPatch, t), correlateColourRobust(colourPatch, t, 0.14) - 0.03) : correlateColour(colourPatch, t);
        scored.push({ t, j: m.j, shape: m.s, score: 0.5 * m.s + 0.5 * col });
      }
      scored.sort((x, y) => y.score - x.score);
      if (!scored.length) { why = "colour "; return null; }
      // Look-alikes close to the top: let the differing pixels decide.
      const bestShape = Math.max(...scored.map(x => x.shape));
      const family = x => x.shape >= bestShape - 0.08;
      const group = scored[0].t.family;
      const close = () => {
        const out = scored.filter(family).slice(0, 10);
        // Everything of the same group joins in, even what the small descriptors ranked low
        // (the keys are one key with another head). What has another outline altogether
        // stays out: comparing its icon pixel by pixel would only cost time.
        for (const t of FAMILY.get(group) || []) {
          if (out.some(x => x.t === t) || Math.abs(Math.log(t.ar / scored[0].t.ar)) > 0.25) continue;
          const m = shape.get(t); if (!m || m.s < bestShape - 0.25) continue;
          out.push({ t, j: scored[0].j, shape: 0, score: scored[0].score - 0.05 });
        }
        return out;
      };
      if (scored[0].score < need) {
        // A small sprite that still falls short: the real icon, laid over the picture at
        // the game's scale, has the last word. It must fit well and far better than any
        // other item's icon; then the reading is as good as any.
        const small = slot && !b.cursor && b.w < slot.p * 0.58 && b.h < slot.p * 0.62;
        if (small && scored[0].score >= 0.46) {
          const k = slot.p / ICON_CELL, t = scored[0].t, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, eb = { x0: cx - t.w * k / 2, y0: cy - t.h * k / 2, x1: cx + t.w * k / 2, y1: cy + t.h * k / 2 };
          const all = close(); for (const x of scored) if (!all.some(o => o.t === x.t)) { all.push(x); if (all.length >= 12) break; }
          const hi = all.length > 1 ? hiPick(all, eb, true) : null;
          if (opts.debug) dbg.push({ small: t.ids[0], score: +scored[0].score.toFixed(3), hi: hi && [hi.t.ids[0], +hi.dist.toFixed(1), +(hi.second === Infinity ? 999 : hi.second).toFixed(1)] });
          if (hi && hi.t.family === group && hi.dist <= 30 && hi.second - hi.dist >= 6) return { t: hi.t, score: strictNeed, margin: 0, j: scored[0].j };
        }
        why = "colour " + scored[0].t.ids[0] + ":" + scored[0].score.toFixed(3);
        return null;
      }
      // A weak match must at least stand clear of the runner-up, otherwise it is
      // background clutter that happens to resemble several sprites equally.
      const rival = scored.find(x => x.t.family !== group && (!family(x) || Math.abs(Math.log(x.t.ar / scored[0].t.ar)) > 0.12));
      const margin = scored[0].score - (rival ? rival.score : 0);
      if (!b.cursor && scored[0].score < 0.82 && margin < 0.04) { why = "margin " + scored[0].t.ids[0] + ":" + scored[0].score.toFixed(3) + " vs " + (rival ? rival.t.ids[0] + ":" + rival.score.toFixed(3) : ""); return null; }
      const near = close();
      let pick = pickLookalike(near, b);
      if (b.cursor && scored[0].score < strictNeed) {
        const hi = hiPick(near, b, true);
        if (!hi || hi.dist > 27 || (hi.second - hi.dist) < 5) { why = 'cursor ' + (hi ? hi.t.ids[0] + ':' + hi.dist.toFixed(1) + '/' + (hi.second || 0).toFixed(1) : 'no hi'); return null; }
        pick = hi;
        return { t: pick.t, score: strictNeed, margin, j: pick.j || scored[0].j };
      }
      return { t: pick.t, score: Math.max(pick.score, scored[0].score - 0.02), margin, j: pick.j || scored[0].j };
    }

    // Reads a sprite that the window of a scrolling container cuts off (a row half scrolled
    // out): the part that shows is compared with the same part of every icon that can be
    // it. b: the box of the part that shows; edge: 'top' or 'bottom', the side that is cut;
    // lim: the window's pixel row there. The icon is laid at the game's scale against the
    // side that shows whole. More is asked than of a whole picture: most of the icon must
    // show, it must fit well, and nothing else may fit nearly as well.
    function readCut(b, need, slot, edge, lim) {
      const k = slot.p / ICON_CELL, cx = (b.x0 + b.x1) / 2, skip = new Uint8Array(NN);
      // the icon laid against the side that shows whole, moved by (dx, dy): its box, and which
      // of its grid rows fall outside the window (false: too little of it shows)
      const lay = (t, dx, dy) => {
        const ew = t.w * k, eh = t.h * k, x0 = cx - ew / 2 + dx, y0 = edge === 'top' ? b.y1 + dy - eh : b.y0 + dy, sy = eh / N;
        let rows = 0; for (let j = 0; j < N; j++) { const y = y0 + (j + 0.5) * sy, out = edge === 'top' ? y < lim + 1 : y > lim - 2; if (out) rows++; for (let i = 0; i < N; i++) skip[j * N + i] = out ? 1 : 0; }
        if (!rows || rows > N * 0.5) return null;
        let seen = 0; for (let q = 0; q < t.idx.length; q++) if (!skip[t.idx[q]]) seen++;
        return seen < t.idx.length * 0.6 ? null : [x0, y0, x0 + ew, y0 + eh];
      };
      // first every icon of the right size where the box says, by shape alone
      const first = [];
      for (const t of templates) {
        if (t.spanW > slot.cw || t.spanH > slot.ch || (slot.cw > 1 && t.w <= 120) || (slot.ch > 1 && t.h <= 120)) continue;
        const ew = t.w * k, eh = t.h * k;
        if (b.w < ew * 0.8 - 1.5 || b.w > ew * 1.16 + 1.5 || b.h > eh * 1.16 + 1.5 || b.h < eh * 0.5) continue;
        const at = lay(t, 0, 0); if (!at) continue;
        sample(gray, W, H, at[0], at[1], at[2], at[3], patch);
        first.push({ t, g: correlateSkip(patch, t, skip) });
      }
      first.sort((x, y) => y.g - x.g);
      // then the best few, with colour, two pixels to every side
      let best = null, rival = 0;
      for (const { t } of first.slice(0, 5)) {
        let top = 0;
        for (let dy = -2; dy <= 2; dy += 2) for (let dx = -2; dx <= 2; dx += 2) {
          const at = lay(t, dx, dy); if (!at) continue;
          sample(gray, W, H, at[0], at[1], at[2], at[3], patch);
          const g = correlateSkip(patch, t, skip); if (g < need - 0.12) continue;
          sampleColour(rgba, W, H, at[0], at[1], at[2], at[3], colourPatch);
          const sc = 0.5 * g + 0.5 * correlateColourSkip(colourPatch, t, skip);
          if (sc > top) top = sc;
        }
        if (!top) continue;
        if (!best || top > best.score) { if (best && best.t.family !== t.family) rival = Math.max(rival, best.score); best = { t, score: top }; }
        else if (t.family !== best.t.family) rival = Math.max(rival, top);
      }
      if (opts.debug) dbg.push({ cut: edge, box: [b.x0, b.y0, b.w, b.h], best: best && best.t.ids[0] + ':' + best.score.toFixed(3), rival: +rival.toFixed(3) });
      if (!best || best.score < need + 0.06 || best.score - rival < 0.06) return null;
      return { t: best.t, score: best.score, margin: best.score - rival };
    }

    // Cell colour: the ring of pixels around the sprite, ignoring anything with
    // an edge on it (ammo count, durability bar, cell border). The cell is a
    // gradient that is nearly gray at the top, so only its most colourful third
    // is averaged.
    function cellColour(b) {
      const ring = [];
      const X0 = Math.max(1, b.x0 - 10), X1 = Math.min(W - 2, b.x1 + 10), Y0 = Math.max(1, b.y0 - 10), Y1 = Math.min(H - 2, b.y1 + 10);
      for (let y = Y0; y <= Y1; y += 2) for (let x = X0; x <= X1; x += 2) {
        if (x > b.x0 - 3 && x < b.x1 + 3 && y > b.y0 - 3 && y < b.y1 + 3) continue;
        const p = y * W + x;
        if (grown && grown[p]) continue;
        const q = p * 4, r = rgba[q], g = rgba[q + 1], bl = rgba[q + 2];
        ring.push([Math.max(r, g, bl) - Math.min(r, g, bl), r, g, bl]);
      }
      if (ring.length < 12) return null;
      ring.sort((m, n) => n[0] - m[0]);
      const top = ring.slice(0, Math.max(6, Math.round(ring.length * 0.35)));
      let r = 0, g = 0, bl = 0; for (const t of top) { r += t[1]; g += t[2]; bl += t[3]; }
      r /= top.length; g /= top.length; bl /= top.length;
      const max = Math.max(r, g, bl), min = Math.min(r, g, bl), dd = max - min;
      let h = 0;
      if (dd > 0) { h = max === r ? ((g - bl) / dd) % 6 : max === g ? (bl - r) / dd + 2 : (r - g) / dd + 4; h = (h * 60 + 360) % 360; }
      return { hue: Math.round(h), sat: +(dd / (max || 1)).toFixed(2), chroma: Math.round(dd), rgb: [Math.round(r), Math.round(g), Math.round(bl)] };
    }

    // The sprite inside one cell (or one slot of several cells): whatever differs from the
    // cell's own colour, minus the stack count and the mouse cursor (pure white with a dark edge).
    //   cell: { x0, y0, x1, y1 }; unit: the size of one cell (the count sits in the last
    //   cell's lower right corner, the cursor is never bigger than a part of one cell).
    // Returns the sprite's box, or null: nothing there (an empty or a locked cell), or
    // nothing but the cell itself (a border, a highlight).
    function spriteBox(cell, unit) {
      const x0 = Math.round(cell.x0), y0 = Math.round(cell.y0), x1 = Math.round(cell.x1), y1 = Math.round(cell.y1);
      const cw = x1 - x0, ch = y1 - y0, area = cw * ch;
      if (cw < 20 || ch < 20) return null;
      unit = unit || Math.max(cw, ch);
      const band = Math.max(3, Math.round(Math.min(cw, unit) * 0.07)), side = buf('side', Uint8Array, band * 2);
      // An empty cell, and a locked one (its gray cross is faint), have nothing that stands
      // out from the cell's own colour: a look at every fourth pixel of every fourth row tells.
      {
        let seen = 0;
        for (let y = 1; y < ch && seen < 2; y += 4) {
          const row = ((y0 + y) * W + x0) * 4, med = [0, 0, 0];
          for (let k = 0; k < 3; k++) { for (let x = 0; x < band; x++) { side[x * 2] = rgba[row + x * 4 + k]; side[x * 2 + 1] = rgba[row + (cw - 1 - x) * 4 + k]; } med[k] = side.subarray(0, band * 2).sort()[band]; }
          for (let x = 1, q = row + 4; x < cw; x += 4, q += 16) if (Math.abs(rgba[q] - med[0]) > 30 || Math.abs(rgba[q + 1] - med[1]) > 30 || Math.abs(rgba[q + 2] - med[2]) > 30) seen++;
        }
        if (seen < 2) { why = 'nothing'; return null; }
      }
      const fg = buf('fg', Uint8Array, area).fill(0, 0, area), white = buf('white', Uint8Array, area).fill(0, 0, area);
      let strong = 0, whites = 0;
      for (let y = 0; y < ch; y++) {
        // The cell is a vertical gradient: its colour on this row, from both edges.
        const row = ((y0 + y) * W + x0) * 4, med = [0, 0, 0];
        for (let k = 0; k < 3; k++) { for (let x = 0; x < band; x++) { side[x * 2] = rgba[row + x * 4 + k]; side[x * 2 + 1] = rgba[row + (cw - 1 - x) * 4 + k]; } med[k] = side.subarray(0, band * 2).sort()[band]; }
        const m0 = med[0], m1 = med[1], m2 = med[2];
        for (let x = 0, p = row; x < cw; x++, p += 4) {
          const r = rgba[p], g = rgba[p + 1], b = rgba[p + 2];
          let diff = r > m0 ? r - m0 : m0 - r; const dg = g > m1 ? g - m1 : m1 - g, db = b > m2 ? b - m2 : m2 - b; if (dg > diff) diff = dg; if (db > diff) diff = db;
          if (diff > 30) { fg[y * cw + x] = 1; strong++; }
          if (r > whiteMin && g > whiteMin && b > whiteMin && Math.max(r, g, b) - Math.min(r, g, b) < 30) { white[y * cw + x] = 1; whites++; }
        }
      }
      // An empty cell, and a locked one (its gray cross is faint), have next to nothing
      // that stands out from the cell's own colour.
      if (strong < Math.max(12, area * 0.004)) { why = 'nothing'; return null; }
      // White parts touching the cell's lower edge or right side are the count;
      // any white shape with a dark outline is the cursor. Both go, with a margin.
      let hasCursor = false;
      if (whites) {
        const lab = buf('lab', Int32Array, area).fill(0, 0, area), st = buf('st', Int32Array, area), comp = buf('comp', Int32Array, area);
        let id = 0;
        for (let s = 0; s < area; s++) {
          if (!white[s] || lab[s]) continue;
          id++; let top = 0, n = 0; st[top++] = s; lab[s] = id;
          let bx0 = cw, by0 = ch, bx1 = 0, by1 = 0;
          while (top) {
            const p = st[--top], x = p % cw, y = (p / cw) | 0; comp[n++] = p;
            if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
            if (x > 0 && white[p - 1] && !lab[p - 1]) { lab[p - 1] = id; st[top++] = p - 1; }
            if (x < cw - 1 && white[p + 1] && !lab[p + 1]) { lab[p + 1] = id; st[top++] = p + 1; }
            if (y > 0 && white[p - cw] && !lab[p - cw]) { lab[p - cw] = id; st[top++] = p - cw; }
            if (y < ch - 1 && white[p + cw] && !lab[p + cw]) { lab[p + cw] = id; st[top++] = p + cw; }
          }
          // digits in the bottom-right corner of the slot (or a thin horizontal durability bar at the very bottom)
          const bw = bx1 - bx0 + 1, bh = by1 - by0 + 1;
          const isBar = by0 > ch - unit * 0.16 && bh <= Math.max(4, unit * 0.08) && bw >= bh * 2.2;
          const isBadge = by0 > ch - unit * 0.34 && by1 > ch - unit * 0.18 && bx0 < unit * 0.16 && bx1 < unit * 0.34 && bw <= unit * 0.28 && bh <= unit * 0.28;
          const isCount = isBar || (by0 > ch - unit * 0.38 && by1 > ch - unit * 0.18 && bx0 > cw - unit * 0.56 && bx1 > cw - unit * 0.38 && bw <= unit * 0.34 && bh <= unit * 0.28);
          let isCursor = !isCount && !isBadge && n > 25 && n < Math.min(area, unit * unit) * 0.08;
          if (isCursor) {
            // The cursor is white with a dark rim all round. A white part of an item's own
            // picture (a label, a highlight; more of them in a bright picture) has no rim,
            // or one on the side where the picture ends.
            let rim = 0, dark = 0;
            for (let k = 0; k < n; k++) {
              const q = comp[k], x = q % cw, y = (q / cw) | 0;
              for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
                const x1 = x + dx, y1 = y + dy; if (x1 < 0 || y1 < 0 || x1 >= cw || y1 >= ch || white[y1 * cw + x1]) continue;
                const x2 = Math.min(cw - 1, Math.max(0, x + dx * 2)), y2 = Math.min(ch - 1, Math.max(0, y + dy * 2)), i = ((y0 + y2) * W + x0 + x2) * 4;
                rim++; if (rgba[i] < 90 && rgba[i + 1] < 90 && rgba[i + 2] < 90) dark++;
              }
            }
            if (opts.debug) dbg.push({ white: [x0 + bx0, y0 + by0, bw, bh], n, fill: +(n / (bw * bh)).toFixed(2), rim: +(dark / (rim || 1)).toFixed(2) });
            // (the arrow is about a sixth of a cell wide, a fifth tall, and fills half of its box)
            const fill = n / (bw * bh);
            if (dark < rim * 0.8 || bw < unit * 0.1 || bh < unit * 0.1 || bw > unit * 0.36 || bh > unit * 0.36 || fill < 0.25 || fill > 0.8 || n < unit * unit * 0.005) isCursor = false;
          }
          if (!isCount && !isCursor && !isBadge) continue;
          for (let y = Math.max(0, by0 - 3); y <= Math.min(ch - 1, by1 + 3); y++) for (let x = Math.max(0, bx0 - 3); x <= Math.min(cw - 1, bx1 + 3); x++) {
            const own = lab[y * cw + x] === id;
            // the cursor's dark outline: dark pixels right next to its white body
            let outline = false;
            if (!own && !isCount) {
              for (let dy = -3; dy <= 3 && !outline; dy++) for (let dx = -3; dx <= 3; dx++) { const yy = y + dy, xx = x + dx; if (yy >= 0 && xx >= 0 && yy < ch && xx < cw && lab[yy * cw + xx] === id) { outline = true; break; } }
            }
            if (isBadge) {
              const q = ((y0 + y) * W + x0 + x) * 4, mr = rgba[q], mg = rgba[q + 1], mb = rgba[q + 2];
              if (own || (outline && Math.max(mr, mg, mb) - Math.min(mr, mg, mb) < 35)) fg[y * cw + x] = 0;
            } else if (isCount || own || outline) fg[y * cw + x] = 0;
            if (isCursor && (own || outline)) { if (!cursorMap) cursorMap = new Uint8Array(W * H); cursorMap[(y0 + y) * W + x0 + x] = 1; hasCursor = true; }
          }
        }
      }
      // Rows and columns with real content (a few pixels of noise do not count).
      const rows = buf('rows', Uint16Array, ch).fill(0, 0, ch), cols = buf('cols', Uint16Array, cw).fill(0, 0, cw);
      for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (fg[y * cw + x]) { rows[y]++; cols[x]++; }
      // A straight strip right at the edge of the cell is not the item: it is what lies next
      // to the cell (the rim of a tooltip, a dark panel, or this app's own overlay box).
      let rimL = 0, rimR = 0, rimT = 0, rimB = 0;
      const maxRim = Math.max(4, Math.round(unit * 0.065));
      const wipeCol = x => { for (let y = 0; y < ch; y++) if (fg[y * cw + x]) { fg[y * cw + x] = 0; rows[y]--; } cols[x] = 0; };
      const wipeRow = y => { for (let x = 0; x < cw; x++) if (fg[y * cw + x]) { fg[y * cw + x] = 0; cols[x]--; } rows[y] = 0; };
      while (rimL < maxRim && cols[rimL] >= ch * 0.58) wipeCol(rimL++);
      while (rimR < maxRim && cols[cw - 1 - rimR] >= ch * 0.58) wipeCol(cw - 1 - rimR++);
      while (rimT < maxRim && rows[rimT] >= cw * 0.58) wipeRow(rimT++);
      while (rimB < maxRim && rows[ch - 1 - rimB] >= cw * 0.58) wipeRow(ch - 1 - rimB++);
      // Grow outward from the item's heaviest row/column and stop at a real gap, so
      // a few stray pixels at the cell's edge (left over from a count) do not count.
      // Rows/columns crossed by the cursor are bridged, not counted as a gap.
      const curRows = buf('curRows', Uint16Array, ch).fill(0, 0, ch), curCols = buf('curCols', Uint16Array, cw).fill(0, 0, cw);
      if (hasCursor) for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (cursorMap[(y0 + y) * W + x0 + x]) { curRows[y]++; curCols[x]++; }
      const span = (arr, len, bridge) => {
        let peak = 0; for (let i = 1; i < len; i++) if (arr[i] > arr[peak]) peak = i;
        const th = 3, gap = Math.max(4, Math.round(Math.min(len, unit) * 0.1));
        if (arr[peak] < th) return [-1, -1];
        let a0 = peak, a1 = peak, miss = 0;
        for (let i = peak - 1; i >= 0; i--) { if (arr[i] >= th) { a0 = i; miss = 0; } else if (bridge[i]) continue; else if (++miss > gap) break; }
        miss = 0;
        for (let i = peak + 1; i < len; i++) { if (arr[i] >= th) { a1 = i; miss = 0; } else if (bridge[i]) continue; else if (++miss > gap) break; }
        return [a0, a1];
      };
      const [ty, by] = span(rows, ch, curRows), [lx, rx] = span(cols, cw, curCols);
      if (opts.debug) lastCols = { cols: Array.from(cols.subarray(0, cw)), rows: Array.from(rows.subarray(0, ch)) };
      if (ty < 0 || lx < 0 || by - ty < 12 || rx - lx < 12) { why = 'too small ' + [lx, rx, ty, by]; return null; }
      const bx = { x0: x0 + lx, y0: y0 + ty, x1: x0 + rx, y1: y0 + by };
      bx.w = bx.x1 - bx.x0; bx.h = bx.y1 - bx.y0;
      if (bx.w > cw * 0.97 && bx.h > ch * 0.97) { why = 'whole cell'; return null; } // the whole cell: a border or a highlight, not an item
      bx.cursor = hasCursor;
      // for the grid path: where the sprite's own pixels are (cut off by the window?), and how many
      bx.touch = (ty <= rimT ? 1 : 0) | (by >= ch - 1 - rimB ? 2 : 0) | (lx <= rimL ? 4 : 0) | (rx >= cw - 1 - rimR ? 8 : 0);
      return bx;
    }

    // ══ A. The grid is known: slot by slot ═════════════════════════════════════
    if (G) {
      const p = G.p, cols = G.cols, nrows = G.rows, gx = G.x, gy = G.y;
      const clip0 = Math.max(0, Math.ceil(G.clipY0 === undefined ? gy : G.clipY0)), clip1 = Math.min(H, Math.floor(G.clipY1 === undefined ? gy + nrows * p : G.clipY1));
      const dd = Math.max(3, Math.round(p * 0.045)), tol = Math.max(2, Math.round(p * 0.025));
      const farP = (i, k) => { const a = rgba[i] - rgba[k], b = rgba[i + 1] - rgba[k + 1], c = rgba[i + 2] - rgba[k + 2]; return a > 6 || a < -6 || b > 6 || b < -6 || c > 6 || c < -6; };
      // Is there a divider on the stretch [a, b) of the line at `at`? upright: the line
      // between two columns (at = its x; a, b along y). A divider is a thin ridge: its
      // colour is unlike both sides, on one pixel column all the way.
      const ridge = (upright, at, a, b) => {
        a = Math.max(upright ? clip0 : 0, Math.round(a)); b = Math.min(upright ? clip1 : W, Math.round(b));
        const n = b - a; if (n < 3) return -1;
        let best = 0;
        for (let o = -tol; o <= tol; o++) {
          const c = Math.round(at) + o; if (c < dd || c >= (upright ? W : H) - dd) continue;
          let m = 0;
          for (let v = a; v < b; v++) { const i = upright ? (v * W + c) * 4 : (c * W + v) * 4, s = (upright ? dd : dd * W) * 4; if (farP(i, i - s) && farP(i, i + s)) m++; }
          if (m > best) best = m;
        }
        return best / n;
      };
      // An item of several cells covers the dividers inside it, and its picture can have
      // straight lines of its own right there (the band of a pair of headphones, the lid of
      // a case): the middle of a divider says nothing. Its two ends do: the few pixel rows
      // next to the lines it runs between, where the cells' own colour is and no picture
      // reaches. A divider shows at both. (One missed is no harm: see where a slot whose
      // picture keeps to one cell is taken apart. One made up would cut an item in two.)
      // The colour of a small patch (for telling whether two cells are one colour).
      const tone = (x, y) => { x = Math.round(x); y = Math.round(y); if (x < 1 || y < clip0 + 1 || x >= W - 1 || y >= clip1 - 1) return null; let r = 0, g = 0, b = 0; for (let v = -1; v <= 1; v++) for (let u = -1; u <= 1; u++) { const q = ((y + v) * W + x + u) * 4; r += rgba[q]; g += rgba[q + 1]; b += rgba[q + 2]; } return [r / 9, g / 9, b / 9]; };
      const unlike = (a, b) => !!a && !!b && Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2])) > 16;
      // Mean-averaged ridge: catches subtle low-contrast dividers (e.g. bright garage behind a transparent bag).
      const softRidge = (upright, at, a, b) => {
        a = Math.max(upright ? clip0 : 0, Math.round(a)); b = Math.min(upright ? clip1 : W, Math.round(b));
        const n = b - a; if (n < 6) return 0;
        let best = 0;
        for (let o = -tol; o <= tol; o++) {
          const c = Math.round(at) + o; if (c < dd || c >= (upright ? W : H) - dd) continue;
          let sr = 0, sg = 0, sb = 0, lr = 0, lg = 0, lb = 0, rr = 0, rg = 0, rb = 0;
          for (let v = a; v < b; v++) {
            const i = upright ? (v * W + c) * 4 : (c * W + v) * 4, s = (upright ? dd : dd * W) * 4;
            sr += rgba[i]; sg += rgba[i + 1]; sb += rgba[i + 2];
            lr += rgba[i - s]; lg += rgba[i - s + 1]; lb += rgba[i - s + 2];
            rr += rgba[i + s]; rg += rgba[i + s + 1]; rb += rgba[i + s + 2];
          }
          const d0 = Math.max(Math.abs(sr - lr), Math.abs(sg - lg), Math.abs(sb - lb)) / n;
          const d1 = Math.max(Math.abs(sr - rr), Math.abs(sg - rg), Math.abs(sb - rb)) / n;
          const sameSign = ((sr - lr) * (sr - rr) > 0) || ((sg - lg) * (sg - rg) > 0) || ((sb - lb) * (sb - rb) > 0);
          if (sameSign) { const v = Math.min(d0, d1); if (v > best) best = v; }
        }
        return best;
      };
      // Numeric divider score in [0, 1] between two adjacent cells.
      const divScore = (upright, at, from) => {
        const e0 = Math.max(2, p * 0.03), e1 = e0 + Math.max(4, p * 0.065);
        const z0 = ridge(upright, at, from + e0, from + e1), z1 = ridge(upright, at, from + p - e1, from + p - e0);
        const zm = ridge(upright, at, from + p * 0.2, from + p * 0.8);
        if (opts.debug) dbg.push({ div: upright ? 'V' : 'H', at: Math.round(at), from: Math.round(from), z: [+z0.toFixed(2), +z1.toFixed(2), +zm.toFixed(2)] });
        // Different cell colour on the two sides (different rarity, or item next to tooltip/panel): definitely a divider.
        for (const f of [0.06, 0.94]) {
          const a = upright ? tone(at - p * 0.1, from + p * f) : tone(from + p * f, at - p * 0.1), b = upright ? tone(at + p * 0.1, from + p * f) : tone(from + p * f, at + p * 0.1);
          if (unlike(a, b)) return 1;
        }
        if (z0 >= 0 && z1 >= 0) {
          const mn = Math.min(z0, z1), mx = Math.max(z0, z1), avg = (z0 + z1) * 0.5;
          let sc = Math.max(mn, mx >= 0.75 ? avg * 1.08 : avg * 0.88);
          if (zm >= 0.45 && mx >= 0.5) sc = Math.max(sc, 0.72);
          if (sc < 0.55 && zm >= 0.25) {
            const sr = Math.min(softRidge(upright, at, from + e0, from + e1 + 2), softRidge(upright, at, from + p - e1 - 2, from + p - e0));
            if (sr >= 5.5) sc = Math.max(sc, 0.65);
          }
          return Math.min(1, sc);
        }
        if (z0 >= 0 || z1 >= 0) return Math.max(z0, z1);
        return zm < 0 ? 1 : zm;
      };
      // Fast per-cell occupancy check BEFORE union-find: empty/locked cells must never merge with
      // occupied cells (a faint divider above a 1x2 item like the Deity Statue in bright rooms
      // otherwise merges empty cells into it, forming a non-rectangle that shatters the item).
      const T3 = tick();
      const nc = cols * nrows, occ = new Uint8Array(nc);
      const shown = r => Math.min(clip1, gy + (r + 1) * p) - Math.max(clip0, gy + r * p);
      const cellOccupied = (c, r) => {
        const cx0 = Math.max(0, Math.round(gx + c * p) + Math.max(2, Math.round(p * 0.04)));
        const cx1 = Math.min(W, Math.round(gx + (c + 1) * p) - Math.max(2, Math.round(p * 0.04)));
        const cy0 = Math.max(clip0, Math.round(gy + r * p) + Math.max(2, Math.round(p * 0.04)));
        const cy1 = Math.min(clip1, Math.round(gy + (r + 1) * p) - Math.max(2, Math.round(p * 0.04)));
        const cw = cx1 - cx0, ch = cy1 - cy0;
        if (cw < 12 || ch < 12) return 0;
        // Rarity-coloured foot of the cell? (Empty/locked cells are always neutral dark gray.)
        const fy = Math.min(H - 1, cy1 - Math.max(2, Math.round(ch * 0.08)));
        let rr = 0, gg = 0, bb = 0, fn = 0;
        for (let k = 0; k < 5; k++) {
          const fx = Math.min(W - 1, cx0 + Math.round((k + 0.5) * cw / 5)), q = (fy * W + fx) * 4;
          rr += rgba[q]; gg += rgba[q + 1]; bb += rgba[q + 2]; fn++;
        }
        if (fn) {
          rr /= fn; gg /= fn; bb /= fn;
          const mx = Math.max(rr, gg, bb), mn = Math.min(rr, gg, bb);
          if (mx - mn >= 18 && mx > 30) return 1;
        }
        // Interior foreground contrast vs left/right edge of the row?
        const band = Math.max(2, Math.round(cw * 0.07));
        let seen = 0;
        for (let y = 2; y < ch - 2 && seen < 2; y += Math.max(3, (ch / 12) | 0)) {
          const row = ((cy0 + y) * W + cx0) * 4;
          const lq = row + Math.min(band, cw - 1) * 4, rq = row + Math.max(0, cw - 1 - band) * 4;
          const m0 = (rgba[lq] + rgba[rq]) * 0.5, m1 = (rgba[lq + 1] + rgba[rq + 1]) * 0.5, m2 = (rgba[lq + 2] + rgba[rq + 2]) * 0.5;
          for (let x = band + 1; x < cw - band - 1; x += Math.max(3, (cw / 10) | 0)) {
            const q = row + x * 4;
            if (Math.abs(rgba[q] - m0) > 26 || Math.abs(rgba[q + 1] - m1) > 26 || Math.abs(rgba[q + 2] - m2) > 26) { seen++; break; }
          }
        }
        return seen >= 2 ? 1 : 0;
      };
      for (let r = 0; r < nrows; r++) if (shown(r) >= 6) for (let c = 0; c < cols; c++) occ[r * cols + c] = cellOccupied(c, r);
      // Store internal edge scores between adjacent occupied cells so non-rectangular groups or
      // failed multi-cell reads can split cleanly along their strongest internal divider.
      const vScore = new Float32Array(nc).fill(1), hScore = new Float32Array(nc).fill(1);
      const DIV_CUT = 0.55;
      const parent = new Int32Array(nc); for (let i = 0; i < nc; i++) parent[i] = i;
      const find = i => { while (parent[i] !== i) i = parent[i] = parent[parent[i]]; return i; };
      for (let r = 0; r < nrows; r++) {
        if (shown(r) < 6) continue;
        for (let c = 0; c < cols; c++) {
          const idx = r * cols + c;
          if (!occ[idx]) continue;
          if (c + 1 < cols && occ[idx + 1]) {
            const sc = divScore(true, gx + (c + 1) * p, gy + r * p);
            vScore[idx] = sc;
            if (sc < DIV_CUT) parent[find(idx + 1)] = find(idx);
          }
          if (r + 1 < nrows && shown(r + 1) >= 6 && occ[idx + cols]) {
            const y = gy + (r + 1) * p;
            if (y > clip0 + 2 && y < clip1 - 2) {
              const sc = divScore(false, y, gx + c * p);
              hScore[idx] = sc;
              if (sc < DIV_CUT) parent[find(idx + cols)] = find(idx);
            }
          }
        }
      }
      const groups = new Map();
      for (let i = 0; i < nc; i++) {
        if (!occ[i]) continue;
        const k = find(i); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(i);
      }
      const slots = [];
      // Decompose any non-rectangular (or oversized) component by cutting its strongest internal
      // divider edges first, preserving valid 1x2 / 2x1 items instead of shattering all cells.
      const pushComponent = (cells, blockedEdges) => {
        let c0 = cols, c1 = 0, r0 = nrows, r1 = 0;
        for (const i of cells) { const c = i % cols, r = (i / cols) | 0; if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r; }
        const cw = c1 - c0 + 1, ch = r1 - r0 + 1;
        if (cells.length === cw * ch && cw <= 6 && ch <= 4) { slots.push({ c0, r0, cw, ch }); return; }
        const inSet = new Set(cells);
        let bestEdge = null, bestSc = -1;
        for (const i of cells) {
          const c = i % cols, r = (i / cols) | 0;
          if (c + 1 < cols && inSet.has(i + 1)) {
            const ek = 'v' + i;
            if (!blockedEdges.has(ek) && vScore[i] > bestSc) { bestSc = vScore[i]; bestEdge = ek; }
          }
          if (r + 1 < nrows && inSet.has(i + cols)) {
            const ek = 'h' + i;
            if (!blockedEdges.has(ek) && hScore[i] > bestSc) { bestSc = hScore[i]; bestEdge = ek; }
          }
        }
        if (bestEdge && bestSc > 0.02) {
          blockedEdges.add(bestEdge);
          // Recompute connected sub-components without blocked edges.
          const vis = new Set();
          for (const start of cells) {
            if (vis.has(start)) continue;
            const sub = [], q = [start]; vis.add(start);
            while (q.length) {
              const cur = q.pop(); sub.push(cur);
              const cc = cur % cols, rr = (cur / cols) | 0;
              if (cc + 1 < cols && inSet.has(cur + 1) && !vis.has(cur + 1) && vScore[cur] < DIV_CUT && !blockedEdges.has('v' + cur)) { vis.add(cur + 1); q.push(cur + 1); }
              if (cc > 0 && inSet.has(cur - 1) && !vis.has(cur - 1) && vScore[cur - 1] < DIV_CUT && !blockedEdges.has('v' + (cur - 1))) { vis.add(cur - 1); q.push(cur - 1); }
              if (rr + 1 < nrows && inSet.has(cur + cols) && !vis.has(cur + cols) && hScore[cur] < DIV_CUT && !blockedEdges.has('h' + cur)) { vis.add(cur + cols); q.push(cur + cols); }
              if (rr > 0 && inSet.has(cur - cols) && !vis.has(cur - cols) && hScore[cur - cols] < DIV_CUT && !blockedEdges.has('h' + (cur - cols))) { vis.add(cur - cols); q.push(cur - cols); }
            }
            pushComponent(sub, blockedEdges);
          }
          return;
        }
        for (const i of cells) slots.push({ c0: i % cols, r0: (i / cols) | 0, cw: 1, ch: 1, odd: true });
      };
      for (const cells of groups.values()) pushComponent(cells, new Set());
      slots.sort((a, b) => a.r0 - b.r0 || a.c0 - b.c0);
      tock('div', T3);
      // What was read in a slot stays read for as long as the slot looks the same, wherever
      // it scrolls to: opts.cache holds the slots of the last picture with a small copy
      // (6x6 blocks) of each.
      const cache = opts.cache || null, before = cache && cache.hi === HI.size && cache.p === p ? cache.slots || [] : [], after = [];
      // The copy is of the middle of the slot (not its rim, where this app's own box around an
      // item is drawn when the picture includes the overlay), and two copies are the same when
      // one is the other made lighter or darker (the wash of colour inside such a box): each
      // colour is compared after taking out its mean and its spread. A few blocks may differ
      // (a count that changed, a mark in a corner).
      const SG = 6, SN = SG * SG, sig = buf('sig', Float32Array, SN * 3 + 1);
      const signature = (x0, y0, x1, y1) => {
        const mx = (x1 - x0) * 0.14, my = (y1 - y0) * 0.14; x0 += mx; x1 -= mx; y0 += my; y1 -= my;
        const bw = (x1 - x0) / SG, bh = (y1 - y0) / SG; let flat = 1;
        for (let j = 0; j < SG; j++) for (let i = 0; i < SG; i++) {
          let r = 0, g = 0, b = 0, n = 0;
          for (let v = 0; v < 3; v++) for (let u = 0; u < 3; u++) { const q = (Math.min(H - 1, Math.round(y0 + (j + (v + 0.5) / 3) * bh)) * W + Math.min(W - 1, Math.round(x0 + (i + (u + 0.5) / 3) * bw))) * 4; r += rgba[q]; g += rgba[q + 1]; b += rgba[q + 2]; n++; }
          const k = j * SG + i; sig[k] = r / n; sig[SN + k] = g / n; sig[2 * SN + k] = b / n;
        }
        for (let c = 0; c < 3; c++) {
          let m = 0, q = 0; for (let k = 0; k < SN; k++) m += sig[c * SN + k]; m /= SN;
          for (let k = 0; k < SN; k++) { const e = sig[c * SN + k] - m; q += e * e; }
          q = Math.sqrt(q / SN);
          // a slot of one colour all over (an empty cell, a see-through one) has no spread to speak of
          if (q >= 4) flat = 0;
          for (let k = 0; k < SN; k++) sig[c * SN + k] = (sig[c * SN + k] - m) / Math.max(4, q);
        }
        sig[SN * 3] = flat;
      };
      const same = s => {
        if (s[SN * 3] !== sig[SN * 3]) return false;
        let off = 0;
        for (let k = 0; k < SN; k++) { const e = Math.abs(sig[k] - s[k]) + Math.abs(sig[SN + k] - s[SN + k]) + Math.abs(sig[2 * SN + k] - s[2 * SN + k]); if (e > 1.2 && ++off > 4) return false; }
        return true;
      };
      // (gray is made where it is needed, with room around it for the boxes that are tried)
      const room = Math.ceil(p * 0.22);
      const grayOf = (x0, y0, x1, y1) => { x0 = Math.max(0, x0 - room); y0 = Math.max(0, y0 - room); x1 = Math.min(W, x1 + room); y1 = Math.min(H, y1 + room); for (let y = y0; y < y1; y++) for (let x = x0, i = y * W + x0, q = i * 4; x < x1; x++, i++, q += 4) gray[i] = rgba[q] * 0.299 + rgba[q + 1] * 0.587 + rgba[q + 2] * 0.114; };
      const hits = [], inset = Math.max(2, Math.round(p * 0.03));
      const triedSlots = new Set(slots.map(s => s.c0 + ',' + s.r0 + ',' + s.cw + ',' + s.ch));
      // Detects whether a slot's outer rim carries a continuous glowing overlay border (this app's
      // own box drawn on top of the game). When present, retrying spriteBox inside the border lets
      // the scanner keep reading every boxed item cleanly instead of blinding itself.
      const hasOverlayRim = (x0, y0, x1, y1) => {
        const cw = x1 - x0, ch = y1 - y0; if (cw < 24 || ch < 24) return false;
        const maxR = Math.max(4, Math.round(p * 0.075)), inOff = Math.max(maxR + 3, Math.round(p * 0.13));
        // A drawn overlay box puts a continuous bright coloured stroke on ALL 4 sides of the slot
        // (green #5bd24a, purple #c56be8 or gold #f0c020) that is brighter than the cell interior.
        const edgeSide = (vertical, edgeAt, dir, from, to) => {
          const insideAt = edgeAt + dir * inOff;
          let hit = 0, tot = 0;
          for (let v = Math.round(from); v < to; v += 3) {
            const ix = vertical ? insideAt : v, iy = vertical ? v : insideAt;
            if (ix < 0 || iy < 0 || ix >= W || iy >= H) continue;
            const iq = (iy * W + ix) * 4;
            const imx = Math.max(rgba[iq], rgba[iq + 1], rgba[iq + 2]);
            let best = false;
            for (let off = 0; off <= maxR; off++) {
              const px = vertical ? edgeAt + dir * off : v, py = vertical ? v : edgeAt + dir * off;
              if (px < 0 || py < 0 || px >= W || py >= H) continue;
              const q = (py * W + px) * 4;
              const r = rgba[q], g = rgba[q + 1], b = rgba[q + 2];
              const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
              if (mx - mn >= 32 && mx >= 120 && mx > imx + 16) { best = true; break; }
            }
            tot++;
            if (best) hit++;
          }
          return tot >= 4 && hit >= tot * 0.6;
        };
        return edgeSide(true, x0, 1, y0 + inOff, y1 - inOff)
          && edgeSide(true, x1 - 1, -1, y0 + inOff, y1 - inOff)
          && edgeSide(false, y0, 1, x0 + inOff, x1 - inOff)
          && edgeSide(false, y1 - 1, -1, x0 + inOff, x1 - inOff);
      };
      // Measures foreground pixel density right along an internal cut line of a multi-cell slot.
      // Between two separate 1x1 items sitting side by side, there is a clean background gap (< 12%);
      // inside a real multi-cell item (even an unknown one like 2x1 NVGs), the sprite crosses it.
      const lineGap = (s, vertical, cutIdx) => {
        const x0 = Math.max(0, Math.round(gx + s.c0 * p) + inset), x1 = Math.min(W, Math.round(gx + (s.c0 + s.cw) * p) - inset);
        const y0 = Math.max(clip0, Math.round(gy + s.r0 * p) + inset), y1 = Math.min(clip1, Math.round(gy + (s.r0 + s.ch) * p) - inset);
        const at = Math.round(vertical ? gx + cutIdx * p : gy + cutIdx * p);
        const from = vertical ? y0 + Math.round(p * 0.12) : x0 + Math.round(p * 0.12);
        const to = vertical ? y1 - Math.round(p * 0.12) : x1 - Math.round(p * 0.12);
        if (to <= from + 4) return 1;
        // Estimate cell background along the cut using the outer edges of the slot at each step.
        let fgCnt = 0, tot = 0;
        for (let v = from; v < to; v += 2) {
          const refA = vertical ? (v * W + Math.min(W - 1, x0 + 2)) * 4 : (Math.min(H - 1, y0 + 2) * W + v) * 4;
          const refB = vertical ? (v * W + Math.max(0, x1 - 3)) * 4 : (Math.max(0, y1 - 3) * W + v) * 4;
          const m0 = (rgba[refA] + rgba[refB]) * 0.5, m1 = (rgba[refA + 1] + rgba[refB + 1]) * 0.5, m2 = (rgba[refA + 2] + rgba[refB + 2]) * 0.5;
          let hit = 0;
          for (let d = -2; d <= 2; d++) {
            const px = vertical ? at + d : v, py = vertical ? v : at + d;
            if (px < 0 || py < 0 || px >= W || py >= H) continue;
            const q = (py * W + px) * 4;
            if (Math.max(Math.abs(rgba[q] - m0), Math.abs(rgba[q + 1] - m1), Math.abs(rgba[q + 2] - m2)) > 28) { hit = 1; break; }
          }
          tot++; if (hit) fgCnt++;
        }
        return tot ? fgCnt / tot : 1;
      };
      // Attempts to split a multi-cell slot along its best internal cut line when it is actually
      // two separate items that merged (clean gap or divider evidence along the cut).
      const trySplitSlot = (s, force) => {
        if (s.cw * s.ch <= 1) return false;
        let best = null;
        for (let k = 1; k < s.cw; k++) {
          let scSum = 0;
          for (let r = 0; r < s.ch; r++) scSum += vScore[(s.r0 + r) * cols + (s.c0 + k - 1)];
          const sc = scSum / s.ch, gap = lineGap(s, true, s.c0 + k);
          if (force || sc >= 0.28 || gap < 0.14) {
            const rank = sc + (1 - gap) * 0.8;
            if (!best || rank > best.rank) best = { vertical: true, k, rank };
          }
        }
        for (let k = 1; k < s.ch; k++) {
          let scSum = 0;
          for (let c = 0; c < s.cw; c++) scSum += hScore[(s.r0 + k - 1) * cols + (s.c0 + c)];
          const sc = scSum / s.cw, gap = lineGap(s, false, s.r0 + k);
          if (force || sc >= 0.28 || gap < 0.14) {
            const rank = sc + (1 - gap) * 0.8;
            if (!best || rank > best.rank) best = { vertical: false, k, rank };
          }
        }
        if (!best) return false;
        const parts = best.vertical
          ? [{ c0: s.c0, r0: s.r0, cw: best.k, ch: s.ch, odd: true }, { c0: s.c0 + best.k, r0: s.r0, cw: s.cw - best.k, ch: s.ch, odd: true }]
          : [{ c0: s.c0, r0: s.r0, cw: s.cw, ch: best.k, odd: true }, { c0: s.c0, r0: s.r0 + best.k, cw: s.cw, ch: s.ch - best.k, odd: true }];
        let pushed = false;
        for (const pt of parts) {
          const key = pt.c0 + ',' + pt.r0 + ',' + pt.cw + ',' + pt.ch;
          if (!triedSlots.has(key)) { triedSlots.add(key); slots.push(pt); pushed = true; }
        }
        return pushed;
      };
      // Stacked bricks can look like tactical binoculars when the cursor or
      // stack count alters the sprite bounds. Check the wrapper relative to
      // the cell instead, ignoring the pixels most obscured by the cursor.
      function readBrick(cx, cy, x0, y0) {
        if (!winterBrick) return null;
        const at = (x, y) => (Math.round(cy + y * p) * W + Math.round(cx + x * p)) * 4;
        const foot = at(-0.25, 0.30), top = at(-0.15, -0.22);
        // Gray slot, with clear space above the sloping left edge.
        const r = rgba[foot], g = rgba[foot + 1], b = rgba[foot + 2];
        if (Math.max(r, g, b) - Math.min(r, g, b) > 22 || rgba[top] > 80) return null;
        const brown = at(0.14, -0.1);
        if (rgba[brown] - rgba[brown + 2] < 32) return null;
        const w = winterBrick.w * p / ICON_CELL, h = winterBrick.h * p / ICON_CELL;
        let best = 0, bx, by;
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const x = cx - w / 2 + i * p * 0.025, y = cy - h / 2 + j * p * 0.025;
          sampleColour(rgba, W, H, x, y, x + w, y + h, colourPatch);
          const score = correlateColour(colourPatch, winterBrick);
          if (score > best) { best = score; bx = x; by = y; }
        }
        if (best < 0.44) return null;
        sampleColour(rgba, W, H, bx, by, bx + w, by + h, colourPatch);
        // Only tolerate a weaker match when a white pointer actually covers
        // part of the wrapper. Other tan loot shares its average colour.
        let white = 0;
        for (const k of winterBrick.idx) {
          if (Math.min(colourPatch[k], colourPatch[NN + k], colourPatch[2 * NN + k]) > 210) white++;
        }
        const covered = white >= winterBrick.idx.length * 0.04;
        const score = correlateColourRobust(colourPatch, winterBrick, covered ? 0.22 : 0.12);
        if (score < Math.max(covered ? 0.74 : 0.84, minScore)) return null;
        const x = Math.round(bx), y = Math.round(by), bw = Math.round(w), bh = Math.round(h);
        return { ids: winterBrick.ids, score, margin: 0, box: [x - x0, y - y0, bw, bh],
          colour: opts.wantColour ? cellColour({ x0: x, y0: y, x1: x + bw, y1: y + bh }) : null };
      }
      // Digits or a search badge sometimes expand the foreground box into
      // the corner. Each stack descriptor masks those regions and stores
      // its centre offset in the same units as its width and height.
      function readStack(cx, cy, x0, y0, weakHit) {
        const unit = p / ICON_CELL, step = Math.max(1, p * 0.02);
        let best = 0.55, match = null;
        search: for (const t of stacks) {
          const w = t.w * unit, h = t.h * unit;
          const left = cx + t.stack[0] * unit - w / 2, top = cy + t.stack[1] * unit - h / 2;
          for (let o = 0; o < stackOffsets.length; o++) {
            const delta = o < 4 ? 1 : step;
            const x = left + stackOffsets[o][0] * delta, y = top + stackOffsets[o][1] * delta;
            if (x < 0 || y < clip0 || x + w > W || y + h > clip1) continue;
            // Screen a few pixels before the full colour comparison.
            let close = 0;
            for (let a = 0; a < 16; a++) {
              const probe = t.probes[a], u = probe.u;
              const q = (Math.floor(y + probe.y*h) * W + Math.floor(x + probe.x*w)) * 4;
              if (Math.abs(rgba[q] - t.solid[u]) + Math.abs(rgba[q+1] - t.solid[u+1]) + Math.abs(rgba[q+2] - t.solid[u+2]) < 82) close++;
              if (close + 15 - a < 10) break;
            }
            if (close < 10) continue;
            sampleColour(rgba, W, H, x, y, x + w, y + h, colourPatch);
            const v = correlateColour(colourPatch, t);
            if (v > best) { best = v; match = { t, x, y, w, h }; }
            if (v >= 0.92) break search;
          }
        }
        if (!match) return null;
        const { t, x, y, w, h } = match;
        sampleColour(rgba, W, H, x, y, x + w, y + h, colourPatch);
        const score = correlateColourRobust(colourPatch, t, 0.16);
        if (score < Math.max(weakHit ? 0.91 : 0.84, minScore)) return null;
        return { ids: t.ids, score, margin: 0, box: [Math.round(x) - x0, Math.round(y) - y0, Math.round(w), Math.round(h)],
          colour: opts.wantColour ? cellColour({ x0: x, y0: y, x1: x + w, y1: y + h }) : null };
      }
      let read = 0;
      for (let si = 0; si < slots.length; si++) {
        const s = slots[si];
        const fx0 = Math.round(gx + s.c0 * p) + inset, fx1 = Math.round(gx + (s.c0 + s.cw) * p) - inset, fy0 = Math.round(gy + s.r0 * p) + inset, fy1 = Math.round(gy + (s.r0 + s.ch) * p) - inset;
        const x0 = Math.max(0, fx0), x1 = Math.min(W, fx1), y0 = Math.max(clip0, fy0), y1 = Math.min(clip1, fy1);
        // A slot cut off by the window (a row half scrolled out) is read only when most of it shows.
        const vis = (y1 - y0) / (fy1 - fy0);
        if (x1 - x0 < p * 0.5 || vis < 0.55) continue;
        const at = { c0: s.c0, r0: s.r0, cw: s.cw, ch: s.ch }; if (s.odd) at.odd = true;
        signature(x0, y0, x1, y1);
        let res = null;
        const whole = vis >= 0.97, old = before.find(o => o.c0 === s.c0 && o.cw === s.cw && o.ch === s.ch && Math.abs(o.w - (x1 - x0)) <= 2 && (whole ? o.whole && Math.abs(o.h - (y1 - y0)) <= 2 : !o.whole && o.h === y1 - y0) && same(o.sig));
        if (old) res = old.res;
        else {
          read++;
          why = ''; const T1 = tick();
          let b = spriteBox({ x0, y0, x1, y1 }, p), strippedOverlay = false, origB = null;
          // If the slot is framed by this app's own glowing overlay box, spriteBox either
          // hits the box edges ('cut' / 'whole cell') or inflates the box to the whole cell.
          // Re-running spriteBox inset inside the box border recovers the clean item sprite.
          const suspiciousRim = !b || (b.touch & 12) || (b.w > (x1 - x0) * 0.82 && b.h > (y1 - y0) * 0.8);
          if (suspiciousRim && whole && hasOverlayRim(x0, y0, x1, y1)) {
            const pad = Math.max(4, Math.round(p * 0.1));
            if (x1 - x0 > pad * 2 + 16 && y1 - y0 > pad * 2 + 16) {
              const b2 = spriteBox({ x0: x0 + pad, y0: y0 + pad, x1: x1 - pad, y1: y1 - pad }, p);
              if (b2) { origB = b; b = b2; strippedOverlay = true; }
            }
          }
          tock('sprite', T1);
          // The picture of an item of several cells lies across the lines between its cells.
          // One that keeps to a single cell is an item of one cell whose divider was not
          // seen (a faint one between two cells of one colour): split it along its best cut.
          if (b && s.cw * s.ch > 1) {
            let crossX = s.cw === 1, crossY = s.ch === 1;
            for (let k = 1; k < s.cw; k++) { const x = gx + (s.c0 + k) * p; if (b.x0 < x - 3 && b.x1 > x + 3) crossX = true; }
            for (let k = 1; k < s.ch; k++) { const y = gy + (s.r0 + k) * p; if (b.y0 < y - 3 && b.y1 > y + 3) crossY = true; }
            if (!crossX || !crossY) {
              if (trySplitSlot(s, true)) { s.gone = true; read--; continue; }
            }
          }
          // A sprite that touches the edge of the window is cut off there: not a whole
          // picture. So is one that runs into the side of its slot: the rest of it is under
          // something (the picture of an item never reaches the edge of its cells).
          const cutTop = b && vis < 0.97 && b.touch & 1 && y0 > fy0, cutBottom = b && vis < 0.97 && b.touch & 2 && y1 < fy1;
          const cut = cutTop || cutBottom || (!strippedOverlay && b && (b.touch & 12));
          if (b && (cutTop !== cutBottom) && !(b.touch & 12) && !b.cursor) {
            // cut off by the window on one side: read from the part that shows
            grayOf(x0, cutTop ? y0 - Math.ceil(p * s.ch) : y0, x1, cutBottom ? y1 + Math.ceil(p * s.ch) : y1);
            const m = readCut(b, Math.max(0.66, minScore - 0.04), { p, cw: s.cw, ch: s.ch }, cutTop ? 'top' : 'bottom', cutTop ? y0 : y1);
            if (m) res = { ids: m.t.ids, score: m.score, margin: m.margin, box: [b.x0 - x0, b.y0 - y0, b.w, b.h], part: true };
            if (opts.debug) dbg.push({ slot: at, box: [b.x0, b.y0, b.w, b.h], read: m ? 'part ' + m.t.ids[0] + ':' + m.score.toFixed(3) : 'cut' });
          } else if (b && !cut) {
            grayOf(x0, y0, x1, y1);
            const T2 = tick(); const before2 = rejects.length;
            let m = readBox(b, Math.max(0.66, minScore - 0.04), true, { p, cw: s.cw, ch: s.ch, at });
            if (!m && strippedOverlay && origB && !(origB.touch & 12)) {
              if (rejects.length > before2) rejects.pop();
              b = origB;
              m = readBox(b, Math.max(0.66, minScore - 0.04), true, { p, cw: s.cw, ch: s.ch, at });
            }
            tock('read', T2);
            if (m) res = { ids: m.t.ids, score: m.score, margin: m.margin, box: [b.x0 - x0, b.y0 - y0, b.w, b.h], colour: opts.wantColour ? cellColour(b) : null };
            else if (s.cw * s.ch > 1 && trySplitSlot(s, false)) {
              // Two adjacent items of the same colour merged into one multi-cell slot that matched
              // nothing: split cleanly at the internal gap/divider and scan the sub-slots instead.
              if (rejects.length > before2) rejects.pop();
              s.gone = true; read--;
              continue;
            }
            else if (rejects.length > before2) { const j = rejects.pop(); res = { id: j.id, score: j.score, reject: true, box: [b.x0 - x0, b.y0 - y0, b.w, b.h] }; }
            if (opts.debug) dbg.push({ slot: at, box: [b.x0, b.y0, b.w, b.h], read: m ? m.t.ids[0] + ':' + m.score.toFixed(3) : res ? 'reject ' + res.id + ':' + res.score.toFixed(3) : why || 'none' });
          } else {
            if (s.cw * s.ch > 1 && trySplitSlot(s, false)) { s.gone = true; read--; continue; }
            if (opts.debug) dbg.push({ slot: at, box: b && [b.x0, b.y0, b.w, b.h], read: b ? 'cut' : 'empty (' + why + ')' });
          }
        }
        if (!old && whole && s.cw === 1 && s.ch === 1) {
          const cx = gx + (s.c0 + 0.5) * p, cy = gy + (s.r0 + 0.5) * p;
          if (!res || res.reject || res.ids[0] === 'equipment_7' || (res.ids[0] === 'police_badge_1' && res.score < 0.7))
            res = readBrick(cx, cy, x0, y0) || res;
          // Small stack art can resemble a trinket. A weak hit needs a
          // stronger replacement than an unclaimed cell.
          if (!res || res.reject || res.score < 0.8)
            res = readStack(cx, cy, x0, y0, res && !res.reject) || res;
        }
        if (cache) after.push({ c0: s.c0, cw: s.cw, ch: s.ch, w: x1 - x0, h: y1 - y0, whole, sig: sig.slice(0, SN * 3 + 1), res });
        if (!res) continue;
        const box = { x: res.box[0] + x0, y: res.box[1] + y0, w: res.box[2], h: res.box[3] };
        if (res.reject) { if (res.id) rejects.push({ id: res.id, score: res.score, box: [box.x, box.y, box.w, box.h], slot: at }); }
        else hits.push({ ids: res.ids, score: res.score, margin: res.margin, colour: res.colour || null, via: res.part ? 'part' : 'slot', box, slot: at });
      }
      // Retry specific icons, anchored to the inventory cells rather than
      // the foreground bounds. A count, search badge or highlight can enlarge
      // those bounds. This also works before the full-size images have loaded.
      function retryIcon(t, col, row, span) {
        if (!t) return;
        const cx = gx + (col + span / 2) * p, cy = gy + (row + 0.5) * p;
        // Include the soft edge lost when trimming these descriptors.
        const scale = p * 1.02 / ICON_CELL, w = t.w * scale, h = t.h * scale;
        if (cx - w / 2 < 0 || cx + w / 2 > W || cy - h / 2 < clip0 || cy + h / 2 > clip1) return;
        // Cheap colour checks before sampling a whole icon. The pale strip
        // across the bag and the yellow logo on the left earcup are distinct.
        const bag = t.ids[0] === 'electronics_box_1', med = t === medBag;
        let markers = 0;
        if (med) {
          // A pointer over the left edge can obscure the wrapper. Look for
          // the orange shield around the cross before trying a cell match.
          for (let i = 0; i < 4; i++) {
            const dx = i & 1 ? 0.1 : 0.02, dy = i & 2 ? 0.08 : 0.01;
            const k = (Math.round(cy + dy * p) * W + Math.round(cx + dx * p)) * 4;
            if (rgba[k] > 125 && rgba[k] - rgba[k + 1] > 55 && rgba[k + 1] - rgba[k + 2] > 15) markers++;
          }
        } else for (let j = -1; j <= 1 && markers < 2; j++) for (let i = -1; i <= 1; i++) {
          const x = cx + p * (bag ? i * 0.21 : -0.15 + i * 0.045);
          const y = cy + p * ((bag ? -0.18 : 0.12) + j * 0.055);
          const q = (Math.round(y) * W + Math.round(x)) * 4;
          const r = rgba[q], g = rgba[q + 1], b = rgba[q + 2];
          if (bag ? Math.min(r, g, b) > 90 && Math.max(r, g, b) - Math.min(r, g, b) < 40
                  : Math.min(r, g) > 90 && Math.min(r, g) - b > 65) markers++;
        }
        if (markers < 2) return;
        const overlaps = s => s.r0 <= row && s.r0 + s.ch > row && s.c0 < col + span && s.c0 + s.cw > col;
        const priorIndex = hits.findIndex(h => overlaps(h.slot)), prior = hits[priorIndex];
        // The headset needs two unclaimed cells. The bag was excluded from
        // the one-cell shortlist, sometimes leaving a weak false match there.
        if (prior && (!bag || prior.score >= 0.72 || prior.ids.includes(t.ids[0]) ||
            prior.slot.cw !== 1 || prior.slot.ch !== 1)) return;
        let best = 0, x0, y0;
        // The grid can drift vertically when its first row is partly clipped.
        const step = Math.max(1, p * 0.025);
        for (let j = -4; j <= 4; j++) for (let i = -2; i <= 2; i++) {
          const x = cx - w / 2 + i * step, y = cy - h / 2 + j * step;
          if (x < 0 || x + w > W || y < clip0 || y + h > clip1) continue;
          sampleColour(rgba, W, H, x, y, x + w, y + h, colourPatch);
          const v = correlateColour(colourPatch, t);
          if (v > best) { best = v; x0 = x; y0 = y; }
        }
        if (best < (med ? 0.6 : prior ? 0.8 : 0.7)) return;
        sampleColour(rgba, W, H, x0, y0, x0 + w, y0 + h, colourPatch);
        const robust = correlateColourRobust(colourPatch, t, med ? 0.22 : 0.12);
        if (med && robust < 0.9) return;
        const score = med ? robust : (best + robust) / 2;
        if (robust < (prior ? 0.91 : 0.84) || score < Math.max(0.8, minScore)) return;
        const box = { x: Math.round(x0), y: Math.round(y0), w: Math.round(w), h: Math.round(h) };
        const slot = { c0: col, r0: row, cw: span, ch: 1 };
        const colour = opts.wantColour ? cellColour({ x0: box.x, y0: box.y, x1: box.x + box.w, y1: box.y + box.h }) : null;
        const hit = { ids: t.ids, score, margin: score - (prior ? prior.score : 0), colour, via: 'slot', box, slot };
        if (prior) hits[priorIndex] = hit;
        else hits.push(hit);
        for (let i = rejects.length - 1; i >= 0; i--) if (overlaps(rejects[i].slot)) rejects.splice(i, 1);
        if (opts.debug) dbg.push({ slot, read: 'retry ' + t.ids[0] + ':' + score.toFixed(3) });
      }
      for (let i = 0; i < nc; i++) {
        if (!occ[i]) continue;
        const col = i % cols, row = (i / cols) | 0;
        for (const bag of electronics) retryIcon(bag, col, row, 1);
        if (col + 1 < cols && occ[i + 1]) retryIcon(msMic, col, row, 2);
        retryIcon(medBag, col, row, 1);
      }
      if (cache) { cache.slots = after; cache.hi = HI.size; cache.p = p; }
      return { hits, rejects, slots: slots.filter(s => !s.gone), candidates: read, cells: slots.length, gridReads: hits.length, grid: [], dbg, lookLog, size: [W, H] };
    }

    // ══ B. No grid: blobs first, then the cells of the grid the blobs give away ═════
    // Edge map, then grow it by 1 px so the parts of one sprite join up without
    // swallowing the ammo count or durability bar drawn next to it.
    const area = W * H;
    const edge = buf('edge', Uint8Array, area).fill(0, 0, area);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const p = y * W + x;
      if (Math.abs(gray[p + 1] - gray[p - 1]) + Math.abs(gray[p + W] - gray[p - W]) > 34) edge[p] = 1;
    }
    grown = buf('grown', Uint8Array, area).fill(0, 0, area);
    for (let y = 2; y < H - 2; y++) for (let x = 2; x < W - 2; x++) {
      const p = y * W + x;
      if (edge[p]) { for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) grown[p + dy * W + dx] = 1; }
    }
    // Integral image of the raw edges, to measure how busy an area is.
    const integ = buf('integ', Uint32Array, (W + 1) * (H + 1)).fill(0, 0, (W + 1) * (H + 1));
    for (let y = 0; y < H; y++) { let row = 0; for (let x = 0; x < W; x++) { row += edge[y * W + x]; integ[(y + 1) * (W + 1) + x + 1] = integ[y * (W + 1) + x + 1] + row; } }
    const busy = (x0, y0, x1, y1) => {
      x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(W, x1); y1 = Math.min(H, y1);
      return integ[y1 * (W + 1) + x1] - integ[y0 * (W + 1) + x1] - integ[y1 * (W + 1) + x0] + integ[y0 * (W + 1) + x0];
    };

    // Connected blobs.
    const label = buf('label', Uint8Array, area).fill(0, 0, area), stack = buf('stack', Int32Array, area), boxes = [], parts = [];
    for (let s = 0; s < area; s++) {
      if (!grown[s] || label[s]) continue;
      let top = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
      stack[top++] = s; label[s] = 1;
      while (top) {
        const p = stack[--top], x = p % W, y = (p / W) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && grown[p - 1] && !label[p - 1]) { label[p - 1] = 1; stack[top++] = p - 1; }
        if (x < W - 1 && grown[p + 1] && !label[p + 1]) { label[p + 1] = 1; stack[top++] = p + 1; }
        if (y > 0 && grown[p - W] && !label[p - W]) { label[p - W] = 1; stack[top++] = p - W; }
        if (y < H - 1 && grown[p + W] && !label[p + W]) { label[p + W] = 1; stack[top++] = p + W; }
      }
      // Undo the growth so the box hugs the sprite.
      x0 += 1; y0 += 1;
      const w = x1 - x0, h = y1 - y0;
      if (w < 4 || h < 4 || w > 330 || h > 260) continue;
      parts.push({ x0, y0, x1, y1, w, h });
    }

    // A dark gun on a dark cell has stretches with no visible edge, so it comes
    // out as two or three pieces. Pieces that nearly touch are also tried joined
    // together; the match score decides which reading was right.
    const cands = parts.slice();
    if (parts.length <= 3000) {
      const seen = new Set(parts.map(p => p.x0 + ',' + p.y0 + ',' + p.x1 + ',' + p.y1));
      let layer = parts;
      for (let pass = 0; pass < 2 && layer.length; pass++) {
        const next = [];
        for (const a of layer) {
          for (const b of parts) {
            if (a === b) continue;
            const gx = Math.max(a.x0, b.x0) - Math.min(a.x1, b.x1), gy = Math.max(a.y0, b.y0) - Math.min(a.y1, b.y1);
            if (gx > 10 || gy > 10) continue;
            const u = { x0: Math.min(a.x0, b.x0), y0: Math.min(a.y0, b.y0), x1: Math.max(a.x1, b.x1), y1: Math.max(a.y1, b.y1) };
            u.w = u.x1 - u.x0; u.h = u.y1 - u.y0;
            if (u.w > 330 || u.h > 260) continue;
            const k = u.x0 + ',' + u.y0 + ',' + u.x1 + ',' + u.y1;
            if (seen.has(k)) continue;
            seen.add(k); next.push(u);
            if (next.length > 4000) break;
          }
          if (next.length > 4000) break;
        }
        for (const u of next) cands.push(u);
        layer = next;
      }
    }
    for (const { x0, y0, x1, y1, w, h } of cands) {
      if (w < 14 || h < 14 || w / h > 5.5 || h / w > 5.5) continue;
      // The sprite must sit on a calm background: little edge activity in the ring around it.
      const m = 5, ring = busy(x0 - m, y0 - m, x1 + m, y1 + m) - busy(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
      const ringArea = (w + 2 * m) * (h + 2 * m) - (w + 2) * (h + 2);
      if (ring / ringArea > 0.07) continue;
      boxes.push({ x0, y0, x1, y1, w, h });
    }

    const all = [];
    for (const b of boxes) {
      const m = readBox(b, minScore);
      if (m) all.push({ ids: m.t.ids, score: m.score, margin: m.margin, colour: cellColour(b), area: b.w * b.h, b, box: { x: b.x0 / f, y: b.y0 / f, w: b.w / f, h: b.h / f } });
    }

    // One sprite can match as a piece and as a whole: keep the best reading of each spot.
    const nms = list => {
      const out = [];
      list.sort((p, q) => q.score - p.score);
      for (const h of list) {
        const clash = out.some(k => {
          const ix = Math.min(h.b.x1, k.b.x1) - Math.max(h.b.x0, k.b.x0), iy = Math.min(h.b.y1, k.b.y1) - Math.max(h.b.y0, k.b.y0);
          return ix > 0 && iy > 0 && ix * iy > 0.4 * Math.min(h.area, k.area);
        });
        if (!clash) out.push(h);
      }
      return out;
    };
    let hits = nms(all);

    // ── Grid pass ──────────────────────────────────────────────────────────
    // The items read with confidence sit on the bag's grid: their spacing gives
    // the cell size, their positions the grid. Each cell with nothing read in it
    // (or only a weak reading) is then looked at on its own.
    // Repeated: cells found in one round extend the grid for the next.
    let gridReads = 0, cellCount = 0; const done = new Set(), gridSeen = [];
    for (let round = 0; round < 4; round++) {
    const cells = gridCells(hits.filter(h => h.score >= 0.8 || h.via === 'cell'));
    let added = 0;
    for (const cell of cells) {
      const key = Math.round((cell.x0 + cell.x1) / 8) + ',' + Math.round((cell.y0 + cell.y1) / 8);
      if (done.has(key)) continue;
      done.add(key); cellCount++; gridSeen.push(cell);
      const inside = hits.filter(h => { const cx = (h.b.x0 + h.b.x1) / 2, cy = (h.b.y0 + h.b.y1) / 2; return cx > cell.x0 && cx < cell.x1 && cy > cell.y0 && cy < cell.y1; });
      if (inside.some(h => h.score >= 0.84)) continue;
      const b = spriteBox(cell);
      if (opts.debug) dbg.push({ cell: [cell.x0, cell.y0, cell.x1, cell.y1].map(Math.round), box: b && [b.x0, b.y0, b.w, b.h], inside: inside.map(h => h.ids[0] + ":" + h.score.toFixed(2)), cols: lastCols && lastCols.cols.join(','), rows: lastCols && lastCols.rows.join(',') });
      if (!b) continue;
      const rj = rejects.length;
      const m = readBox(b, Math.max(0.66, minScore - 0.04), true);
      if (opts.debug) dbg[dbg.length - 1].read = m ? m.t.ids[0] + ":" + m.score.toFixed(3) : (rejects[rj] ? "reject " + rejects[rj].id + ":" + rejects[rj].score.toFixed(3) : why || "none");
      if (!m) continue;
      const weak = inside.filter(h => h.score < m.score);
      if (inside.length && !weak.length) continue;
      hits = hits.filter(h => !weak.includes(h));
      hits.push({ ids: m.t.ids, score: m.score, margin: m.margin, colour: cellColour(b), area: b.w * b.h, b, via: 'cell', box: { x: b.x0 / f, y: b.y0 / f, w: b.w / f, h: b.h / f } });
      gridReads++; added++;
    }
    if (!added) break;
    }

    function gridCells(good) {
      if (good.length < 3) return [];
      let cs = good.map(h => ({ x: (h.b.x0 + h.b.x1) / 2, y: (h.b.y0 + h.b.y1) / 2, w: h.b.x1 - h.b.x0, h: h.b.y1 - h.b.y0 }));
      const pitchOf = (along, across) => {
        const ds = [];
        for (let i = 0; i < cs.length; i++) for (let k = i + 1; k < cs.length; k++) {
          if (Math.abs(cs[i][across] - cs[k][across]) > 14) continue;
          const d = Math.abs(cs[i][along] - cs[k][along]);
          if (d > 30 && d < 600) ds.push(d);
        }
        let best = null;
        for (const p of ds) {
          if (p > 260) continue;
          let n = 0, sum = 0;
          for (const d of ds) { const k = Math.round(d / p); if (k >= 1 && Math.abs(d - k * p) < 7) { n++; sum += d / k; } }
          if (!best || n > best.n || (n === best.n && p < best.p)) best = { p, n, avg: sum / n };
        }
        return best && best.n >= 2 ? best.avg : 0;
      };
      const px = pitchOf('x', 'y'), py = pitchOf('y', 'x') || px;
      if (!px) return [];
      // An item two cells wide (or tall) has its middle on the line between two cells. It is moved
      // half a cell, so every item counts as sitting in a cell and the grid does not end up shifted.
      const even = (size, p) => Math.max(1, Math.ceil(size / p - 0.02)) % 2 === 0;
      cs = cs.map(c => ({ x: c.x - (even(c.w, px) ? px / 2 : 0), y: c.y - (even(c.h, py) ? py / 2 : 0) }));
      // Grid origin from the items that fit it; items off the grid (the equipment panel) are ignored.
      const offs = a => { const r = cs.map(c => ((c[a] % (a === 'x' ? px : py)) + (a === 'x' ? px : py)) % (a === 'x' ? px : py)).sort((m, n) => m - n); return r[r.length >> 1]; };
      const ox = offs('x'), oy = offs('y');
      const on = cs.map(c => ({ i: Math.round((c.x - ox) / px), j: Math.round((c.y - oy) / py), c })).filter(g => Math.abs(g.c.x - (ox + g.i * px)) < px * 0.22 && Math.abs(g.c.y - (oy + g.j * py)) < py * 0.22);
      if (on.length < 3) return [];
      // The bag is one block of cells: keep the biggest group of items that are
      // neighbours on the grid (items elsewhere that happen to line up are left out).
      const groups = [];
      for (const g of on) {
        const near = groups.filter(gr => gr.some(o => Math.abs(o.i - g.i) <= 2 && Math.abs(o.j - g.j) <= 1));
        const merged = [g].concat(...near);
        near.forEach(gr => groups.splice(groups.indexOf(gr), 1));
        groups.push(merged);
      }
      const bag = groups.sort((a, b) => b.length - a.length)[0];
      if (bag.length < 3) return [];
      const i0 = Math.min(...bag.map(g => g.i)), i1 = Math.max(...bag.map(g => g.i));
      const j0 = Math.min(...bag.map(g => g.j)), j1 = Math.max(...bag.map(g => g.j));
      const box = (i, j) => { const cx = ox + i * px, cy = oy + j * py, hw = px * 0.46, hh = py * 0.46; return { x0: cx - hw, y0: cy - hh, x1: cx + hw, y1: cy + hh }; };
      // What a bag cell looks like at its top corners (nearly gray in every rarity).
      const corner = b => {
        const pick = (x, y) => { let r = 0, g = 0, bl = 0, n = 0; for (let dy = 0; dy < 5; dy++) for (let dx = 0; dx < 5; dx++) { const q = ((Math.round(y) + dy) * W + Math.round(x) + dx) * 4; r += rgba[q]; g += rgba[q + 1]; bl += rgba[q + 2]; n++; } return [r / n, g / n, bl / n]; };
        return [pick(b.x0 + 3, b.y0 + 3), pick(b.x1 - 8, b.y0 + 3)];
      };
      const ref = bag.map(g => corner(box(g.i, g.j)));
      const like = (a, b) => Math.max(...a.map((v, k) => Math.abs(v - b[k])));
      const looksLikeCell = b => { const c = corner(b); return like(c[0], c[1]) < 22 && ref.some(r => like(c[0], r[0]) < 28 && like(c[1], r[1]) < 28); };
      const out = [];
      for (let j = j0 - 1; j <= j1 + 1; j++) for (let i = i0 - 1; i <= i1 + 1; i++) {
        const b = box(i, j);
        if (b.x0 < 0 || b.y0 < 0 || b.x1 >= W || b.y1 >= H) continue;
        const edgeCell = i < i0 || i > i1 || j < j0 || j > j1;
        if (edgeCell && !looksLikeCell(b)) continue;
        out.push(b);
      }
      return out;
    }

    hits.forEach(h => { delete h.b; delete h.area; });
    const grid = gridSeen.map(c => ({ x: c.x0 / f, y: c.y0 / f, w: (c.x1 - c.x0) / f, h: (c.y1 - c.y0) / f }));
    return { hits, rejects, candidates: boxes.length, cells: cellCount, gridReads, grid, dbg, lookLog, size: [W, H] };
  }

  return { scan, pickRarity, templates: allTemplates.length, hiLoaded: () => HI.size };
})();
