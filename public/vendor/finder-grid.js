// Finds the inventory grids in a picture of the game (bag, storage, car trunk) without
// reading any item: an inventory is the one place on screen where thin straight lines
// repeat at the same distance both across and down. Works at any resolution or UI scale.
//
//   RRGrid.lattice(px, W, H, n) -> [{ x, y, p, cols, rows, clipY0, clipY1 }]
//     px: the picture's pixels, n values per pixel (3 for RGB, 4 for RGBA)
//     p: the size of one cell, lines included
//     y: the top line of row 0. In a container whose rows scroll (a large safe) row 0 can be
//        half scrolled out: y is then above clipY0.
//     clipY0, clipY1: the window of the grid, the first and one past the last pixel row that
//        shows cells. Nothing of the grid is ever drawn outside it (the title above, the
//        "TAKE ALL" bar below).
//
//   RRGrid.read(source, scan, memo) -> { panels, hits, rejects }
//     reads a whole picture: finds the grids, then has the icon scanner read each one.
//     With a memo (one object kept between the pictures of one video) a grid that scrolls
//     is followed from one picture to the next (panel.scrollDy: how far its rows moved, in
//     pixels) and only what changed is read again.
//
// Used by the app's Collections tab (js/collect-core.js) and the website's collection tool
// (site/src/finder.js and its worker, which get a copy at build time). Also runs in Node for tests.
(function (root) {
  // ── Version 1 helpers, kept as they were for whoever calls them ────────────
  // Marks the pixels of thin lines: a pixel whose colour differs from the pixels a few steps to
  // both sides, where both sides are plain. Colour, not brightness: between two purple cells the divider is as bright as
  // the cells and only grayer.
  // dx, dy: the direction across the line. Returns, for each pixel, the length of the straight
  // run it belongs to along the line (0 when the run is too short to be a cell divider).
  function lines(g, W, H, n, across, d, t, minRun) {
    const out = new Uint16Array(W * H);
    const vertical = across === 'x'; // a vertical line is thin across x and runs along y
    const A = vertical ? W : H, B = vertical ? H : W; // A: across, B: along
    const at = (a, b) => vertical ? b * W + a : a * W + b;
    const far = (i, k) => Math.max(Math.abs(g[i] - g[k]), Math.abs(g[i + 1] - g[k + 1]), Math.abs(g[i + 2] - g[k + 2]));
    for (let a = d * 2; a < A - d * 2; a++) {
      let start = -1;
      for (let b = 0; b <= B; b++) {
        let on = false;
        if (b < B) {
          const i = at(a, b) * n, l = at(a - d, b) * n, r = at(a + d, b) * n;
          on = far(i, l) > t && far(i, r) > t && far(l, at(a - d * 2, b) * n) <= t && far(r, at(a + d * 2, b) * n) <= t;
        }
        if (on) { if (start < 0) start = b; }
        else if (start >= 0) { const len = b - start; if (len >= minRun) for (let k = start; k < b; k++) out[at(a, k)] = Math.min(65535, len); start = -1; }
      }
    }
    return out;
  }
  // Positions where a profile peaks, strongest first.
  function peaks(prof, min, gap) {
    const out = [];
    for (let i = 1; i < prof.length - 1; i++) {
      if (prof[i] < min) continue;
      let top = true; for (let k = Math.max(0, i - gap); k <= Math.min(prof.length - 1, i + gap); k++) if (prof[k] > prof[i] || (prof[k] === prof[i] && k < i)) { top = false; break; }
      if (top) out.push({ at: i, v: prof[i] });
    }
    return out;
  }
  // The distance most pairs of lines agree on.
  function pitch(ps, lo, hi) { const c = pitches(ps, lo, hi, 1); return c.length ? c[0] : 0; }
  // The few distances most pairs of lines agree on, the best first. A pair counts by the
  // weaker of its two lines: the dividers of an inventory run down the whole grid, the lines
  // of a tooltip's graph or of a fence in the game world are short, so a crowd of those does
  // not outvote a real grid. Several answers, because the first is not always the grid
  // (a weapon tooltip's damage graph has more lines than a half-covered bag).
  function pitches(ps, lo, hi, most) {
    const xs = ps.map(p => p.at), vs = ps.map(p => p.v || 1), seen = new Set(), all = [];
    for (let i = 0; i < xs.length; i++) for (let k = i + 1; k < xs.length; k++) {
      const d = Math.abs(xs[k] - xs[i]); if (d < lo || d > hi || seen.has(d)) continue;
      seen.add(d);
      const tol = Math.max(1.5, d * 0.035); let n = 0, sum = 0, w = 0;
      for (let a = 0; a < xs.length; a++) for (let b = a + 1; b < xs.length; b++) { const e = Math.abs(xs[b] - xs[a]), m = Math.round(e / d); if (m >= 1 && m <= 12 && Math.abs(e - m * d) <= tol) { n++; sum += e / m; w += Math.min(vs[a], vs[b]); } }
      if (n >= 3) all.push({ n, w, p: sum / n });
    }
    all.sort((a, b) => b.w - a.w || b.n - a.n || a.p - b.p);
    const out = [];
    for (const c of all) { if (out.some(o => Math.abs(o - c.p) < o * 0.03)) continue; out.push(c.p); if (out.length >= most) break; }
    return out;
  }
  // Groups of lines one cell apart. A gap of up to `gap` cells is bridged (2 when not given):
  // a wide item hides one line, a tooltip two or three. Lines that belong to something else
  // and stand between the lines of a grid (the bars of a tooltip's graph) do not break its
  // group: two lines are tied together when they are a whole number of cells apart, whatever
  // stands between them.
  function chains(ps, p, gap) {
    gap = gap || 2;
    const tol = Math.max(2, p * 0.06), xs = ps.map(q => q.at).sort((a, b) => a - b), n = xs.length, group = xs.map((x, i) => i);
    const find = i => { while (group[i] !== i) i = group[i] = group[group[i]]; return i; };
    for (let i = 0; i < n; i++) for (let k = i + 1; k < n; k++) {
      const e = xs[k] - xs[i]; if (e > gap * p + tol) break;
      const m = Math.round(e / p); if (m >= 1 && m <= gap && Math.abs(e - m * p) <= tol) group[find(k)] = find(i);
    }
    const by = new Map();
    for (let i = 0; i < n; i++) { const r = find(i); if (!by.has(r)) by.set(r, []); by.get(r).push(xs[i]); }
    // A line with no other line a few cells away is not part of a grid.
    return [...by.values()].filter(c => c.length > 1).sort((a, b) => a[0] - b[0]);
  }

  // ── Working memory, reused from one picture to the next ────────────────────
  // Nothing below allocates per picture apart from the picture's own pixels.
  const MEM = {};
  function buf(name, Type, len) { let b = MEM[name]; if (!b || b.length < len) b = MEM[name] = new Type(len); return b; }
  const CANVAS = {};
  // One canvas per purpose, made once and resized only when the picture's size changes.
  function sheet(name, w, h) {
    let c = CANVAS[name];
    if (!c) {
      if (typeof OffscreenCanvas !== 'undefined') c = new OffscreenCanvas(w, h); else { c = document.createElement('canvas'); c.width = w; c.height = h; }
      c = CANVAS[name] = { c, x: c.getContext('2d', { willReadFrequently: true }) };
    }
    if (c.c.width !== w || c.c.height !== h) { c.c.width = w; c.c.height = h; }
    return c.x;
  }
  // The picture's pixels: read back once, at the picture's own size (cheaper than a reduced
  // copy, and the icon scanner then reads its cells from the same pixels).
  function grab(source, W, H) {
    if (source.data && source.data.length >= W * H * 4) return source.data; // already pixels (ImageData)
    const x = sheet('frame', W, H);
    x.drawImage(source, 0, 0);
    return x.getImageData(0, 0, W, H).data;
  }

  // A small copy of the picture (TW pixels wide), to tell whether anything changed.
  const TW = 240;
  function thumb(source, W, H) {
    const th = Math.max(8, Math.round(TW * H / W));
    if (source.data && source.data.length >= W * H * 4) {
      const out = buf('thumbPx', Uint8ClampedArray, TW * th * 4), d = source.data;
      for (let y = 0; y < th; y++) { const sy = Math.min(H - 1, Math.floor((y + 0.5) * H / th)); for (let x = 0; x < TW; x++) { const i = (sy * W + Math.min(W - 1, Math.floor((x + 0.5) * W / TW))) * 4, o = (y * TW + x) * 4; out[o] = d[i]; out[o + 1] = d[i + 1]; out[o + 2] = d[i + 2]; out[o + 3] = 255; } }
      return { d: out.slice(0, TW * th * 4), th };
    }
    const tx = sheet('thumb', TW, th);
    tx.imageSmoothingQuality = 'low'; tx.drawImage(source, 0, 0, TW, th);
    return { d: tx.getImageData(0, 0, TW, th).data, th };
  }

  // ── Line maps ──────────────────────────────────────────────────────────────
  // The pixels of thin lines inside the rectangle (rx, ry, rw, rh) of the picture.
  // A pixel is on a thin line when its colour differs from the pixels d steps to both sides
  // and at least one of those sides is plain (an item that touches a divider makes the other
  // side busy; the divider is still there). Only runs of at least minRun pixels count.
  // To be quick, upright lines are looked for on every s-th row and level lines on every
  // s-th column: a line that long is hit many times anyway.
  //   V[j * w + x]: an upright line passes (x, j * s)      H[y * ws + i]: a level line passes (i * s, y)
  //   col[x]: how many pixels of upright lines column x holds
  //   I: running sums of H along each row, to count the level-line pixels of a row between two columns
  function lineMaps(g, W, n, rx, ry, rw, rh, d, t, minRun, s) {
    const w = rw, h = rh, hs = Math.ceil(h / s), ws = Math.ceil(w / s), dn = d * n;
    const V = buf('V', Uint8Array, w * hs).fill(0, 0, w * hs), col = buf('col', Float32Array, w).fill(0, 0, w);
    const B = buf('B', Uint8Array, w), run = buf('run', Uint16Array, w).fill(0, 0, w), need = Math.max(2, Math.ceil(minRun / s));
    for (let x = w - d; x < w; x++) B[x] = 0;
    const end = (x, j, len) => { if (len >= need) { for (let k = 1; k <= len; k++) V[(j - k) * w + x] = 1; col[x] += len * s; } };
    // RGBA pixels are compared a whole pixel at a time: the three colours halved, side by side
    // in one number, so "differs by more than t in some colour" is one subtraction and one
    // mask (t = 7 becomes "by 4 or more of 127").
    const P = n === 4 && g.byteOffset % 4 === 0 && t === 7 ? new Uint32Array(g.buffer, g.byteOffset, g.byteLength >> 2) : null;
    for (let j = 0; j < hs; j++) {
      if (P) {
        let i = (ry + j * s) * W + rx;
        for (let x = 0; x < w - d; x++, i++) B[x] = (((((P[i] >>> 1) & 0x7F7F7F) | 0x808080) - ((P[i + d] >>> 1) & 0x7F7F7F) + 0x030303) & 0xF8F8F8) !== 0x808080 ? 1 : 0;
      } else {
        let i = ((ry + j * s) * W + rx) * n;
        for (let x = 0; x < w - d; x++, i += n) {
          const k = i + dn; let a = g[i] - g[k], b = g[i + 1] - g[k + 1], c = g[i + 2] - g[k + 2];
          B[x] = (a > t || a < -t || b > t || b < -t || c > t || c < -t) ? 1 : 0;
        }
      }
      for (let x = 2 * d; x < w - 2 * d; x++) {
        if (B[x - d] && B[x] && !(B[x - 2 * d] && B[x + d])) run[x]++;
        else if (run[x]) { end(x, j, run[x]); run[x] = 0; }
      }
    }
    for (let x = 0; x < w; x++) if (run[x]) end(x, hs, run[x]);
    const Hm = buf('H', Uint8Array, ws * h).fill(0, 0, ws * h), B2 = buf('B2', Uint8Array, ws * h), needH = Math.max(2, Math.ceil(minRun / s));
    for (let y = 0; y < h; y++) {
      const r = y * ws;
      if (y >= h - d) { B2.fill(0, r, r + ws); continue; }
      if (P) {
        let i = (ry + y) * W + rx; const down = d * W;
        for (let q = 0; q < ws; q++, i += s) B2[r + q] = (((((P[i] >>> 1) & 0x7F7F7F) | 0x808080) - ((P[i + down] >>> 1) & 0x7F7F7F) + 0x030303) & 0xF8F8F8) !== 0x808080 ? 1 : 0;
        continue;
      }
      let i = ((ry + y) * W + rx) * n; const down = d * W * n, step = s * n;
      for (let q = 0; q < ws; q++, i += step) {
        const k = i + down; let a = g[i] - g[k], b = g[i + 1] - g[k + 1], c = g[i + 2] - g[k + 2];
        B2[r + q] = (a > t || a < -t || b > t || b < -t || c > t || c < -t) ? 1 : 0;
      }
    }
    for (let y = 2 * d; y < h - 2 * d; y++) {
      const r = y * ws, a = r - d * ws, b = r - 2 * d * ws, c = r + d * ws; let len = 0;
      for (let q = 0; q <= ws; q++) {
        if (q < ws && B2[a + q] && B2[r + q] && !(B2[b + q] && B2[c + q])) len++;
        else if (len) { if (len >= needH) for (let k = q - len; k < q; k++) Hm[r + k] = 1; len = 0; }
      }
    }
    const I = buf('I', Uint16Array, (ws + 1) * h);
    for (let y = 0; y < h; y++) { const r = y * ws, o = y * (ws + 1); let sum = 0; I[o] = 0; for (let q = 0; q < ws; q++) { sum += Hm[r + q]; I[o + q + 1] = sum; } }
    return { V, H: Hm, I, col, w, h, ws, hs, s };
  }

  // ── The lattice ────────────────────────────────────────────────────────────
  // The grids inside the rectangle R of the picture (the whole picture when R is not given).
  // pHint: the cell size, when it is already known (a grid that is being followed).
  function latticeIn(g, W, H, n, R, pHint) {
    const d = Math.max(2, Math.round(W / 640)), t = 7, minRun = Math.max(10, Math.round(H * 0.018)), s = Math.max(1, Math.round(W / 640));
    const rx = R ? R.x : 0, ry = R ? R.y : 0, rw = R ? R.w : W, rh = R ? R.h : H;
    if (rw < 8 * d || rh < 8 * d) return [];
    const T0 = DBG ? performance.now() : 0;
    const M = lineMaps(g, W, n, rx, ry, rw, rh, d, t, minRun, s), w = M.w, h = M.h, ws = M.ws, V = M.V, Hm = M.H, I = M.I;
    const vp = peaks(M.col.subarray(0, w), H * 0.07, d + 1);
    if (vp.length < 2) return [];
    const cand = pHint ? [pHint] : pitches(vp.slice().sort((a, b) => b.v - a.v).slice(0, 40), H * 0.04, H * 0.14, 4);
    const tolK = Math.max(2, Math.round(d * 0.75)), out = [];
    if (DBG) DBG.push({ maps: +(performance.now() - T0).toFixed(2), peaks: vp.length, cand: cand.map(v => +v.toFixed(2)), T1: performance.now() });
    // The straight line through a group of lattice lines: where the first one is and how far
    // apart they are. A line that does not fit (a stray one a few cells away) is left out.
    // When overlay boxes sit next to real dividers, two or three peaks appear within ~10 px of
    // one lattice line: collapse clusters within 0.22 * p0 to their median position first so
    // the fit locks onto the real divider instead of getting pulled off by a box edge.
    const dedup = (list, p0) => {
      if (list.length < 2) return list;
      const s = list.slice().sort((a, b) => a - b), lim = Math.max(4, p0 * 0.14), out = [];
      let i = 0;
      while (i < s.length) {
        let j = i + 1, sum = s[i];
        while (j < s.length && s[j] - s[i] <= lim) { sum += s[j]; j++; }
        out.push(sum / (j - i));
        i = j;
      }
      return out;
    };
    const line = (list, p0) => {
      let use = dedup(list, p0);
      for (let pass = 0; pass < 2; pass++) {
        const ks = use.map(v => Math.round((v - use[0]) / p0)), nn = use.length, mk = ks.reduce((q, v) => q + v, 0) / nn, mv = use.reduce((q, v) => q + v, 0) / nn; let a = 0, b = 0;
        ks.forEach((k, i) => { a += (k - mk) * (use[i] - mv); b += (k - mk) * (k - mk); });
        const step = b ? a / b : p0, at = mv - mk * step, fit = { step, at: at - Math.round((use[0] - list[0]) / p0) * step, span: Math.max(1, ks[nn - 1]), use };
        if (pass) return fit;
        const good = use.filter((v, i) => Math.abs(v - (at + ks[i] * step)) <= Math.max(1.5, p0 * 0.025));
        if (good.length === use.length || good.length < 3) return fit;
        use = good;
      }
    };
    // Is the side of a cell drawn? (x, y): where the side starts, in the rectangle's own pixels.
    const side = (x, y, p, upright) => {
      const from = (upright ? y : x) + p * 0.18, to = (upright ? y : x) + p * 0.82, c = Math.round(upright ? x : y); let best = 0, len = 0;
      if (upright) {
        const j0 = Math.max(0, Math.ceil(from / s)), j1 = Math.min(M.hs - 1, Math.floor(to / s)); len = Math.floor(to / s) - Math.ceil(from / s) + 1;
        for (let k = -tolK; k <= tolK; k++) { const xx = c + k; if (xx < 0 || xx >= w) continue; let m = 0; for (let j = j0; j <= j1; j++) if (V[j * w + xx]) m++; if (m > best) best = m; }
      } else {
        const q0 = Math.max(0, Math.ceil(from / s)), q1 = Math.min(ws - 1, Math.floor(to / s)); len = Math.floor(to / s) - Math.ceil(from / s) + 1;
        for (let k = -tolK; k <= tolK; k++) { const yy = c + k; if (yy < 0 || yy >= h) continue; const o = yy * (ws + 1), m = q1 >= q0 ? I[o + q1 + 1] - I[o + q0] : 0; if (m > best) best = m; }
      }
      return len > 0 && best >= len * 0.5 ? 1 : 0;
    };
    // The same question for a line too faint for the line maps (a divider seen through a dark
    // see-through panel has a seventh of its contrast): the colours along the side, added up.
    // Noise cancels out, a line does not. Every stretch of the side must show it, so a line
    // that only starts somewhere along the side (the grid next door) does not count.
    const faint = (x, y, p, upright, step) => {
      const c = Math.round(upright ? x : y), from = Math.round((upright ? y : x) + p * 0.18), to = Math.round((upright ? y : x) + p * 0.82), seg = Math.max(4, Math.floor((to - from) / 5));
      let bestOk = 0;
      for (let k = -1; k <= 1; k++) {
        const cc = c + k; if (cc < 2 * d || cc >= (upright ? w : h) - 2 * d) continue;
        let ok = 0, sign = 0;
        for (let q = 0; q < 5; q++) {
          const a = [0, 0, 0], b = [0, 0, 0]; let cnt = 0;
          for (let v = from + q * seg; v < from + (q + 1) * seg; v += 2) {
            if (v < 0 || v >= (upright ? h : w)) continue;
            const px = upright ? cc : v, py = upright ? v : cc, i = ((ry + py) * W + rx + px) * n, o = (upright ? d : d * W) * n;
            for (let e = 0; e < 3; e++) { a[e] += g[i + e] - g[i + e - o]; b[e] += g[i + e] - g[i + e + o]; }
            cnt++;
          }
          if (!cnt) continue;
          let top = 0;
          for (let e = 0; e < 3; e++) {
            const u = a[e] / cnt, v = b[e] / cnt;
            // a line stands out from both sides the same way (a step, the edge of a JPEG block
            // or of a panel, stands out from one side only); the outer edge of a grid is such
            // a step: what is before it is unlike what is behind it
            const m = step ? v - u : u * v > 0 ? Math.min(Math.abs(u), Math.abs(v)) * (u > 0 ? 1 : -1) : 0;
            if (Math.abs(m) > Math.abs(top)) top = m;
          }
          if (Math.abs(top) >= (step ? 5 : 1) && (!sign || (top > 0) === (sign > 0))) { ok++; sign = top; }
        }
        if (ok > bestOk) bestOk = ok;
      }
      return bestOk >= (step ? 5 : 4) ? 1 : 0;
    };
    // The rows between two columns of the picture: level lines one cell apart.
    const rowsOf = (xa, xb, p) => {
      const row = buf('row', Float32Array, h), qa = Math.max(0, Math.ceil(xa / s)), qb = Math.min(ws - 1, Math.floor(xb / s));
      for (let y = 0; y < h; y++) { const o = y * (ws + 1); row[y] = (I[o + qb + 1] - I[o + qa]) * s; }
      const groups = chains(peaks(row.subarray(0, h), Math.min(p * 0.9, (xb - xa) * 0.7), d + 1), p, 3);
      groups.sort((a, b) => b.length - a.length);
      const longest = groups[0];
      if (!longest) return null;
      // Repeated icons can create one more horizontal line than the actual
      // dividers. Prefer nearly continuous dividers over short fragments.
      if (groups.length > 1 && longest.length >= 4) {
        const coverage = lines => lines.reduce((sum, y) => sum + row[y], 0) / lines.length;
        const required = Math.max(0.8 * (xb - xa), 1.5 * coverage(longest));
        for (const lines of groups) {
          if (lines.length < Math.max(4, longest.length - 1)) break;
          if (coverage(lines) >= required) return lines;
        }
      }
      return longest;
    };
    // A group of upright lines can run through two inventories side by side (a line of
    // something else ties them together): where its lines are three cells or more apart, the
    // two parts are one grid only if their rows are the same rows. A container whose rows
    // are scrolled next to one whose rows are not has other rows.
    const blocks = p0 => {
      const out = [];
      for (const ch of chains(vp, p0, 4)) {
        const runs = [[ch[0]]];
        for (let k = 1; k < ch.length; k++) { if (Math.round((ch[k] - ch[k - 1]) / p0) >= 3) runs.push([]); runs[runs.length - 1].push(ch[k]); }
        if (runs.length === 1) { out.push(ch); continue; }
        const rows = runs.map(r => rowsOf(r[0] - p0 * 0.5, r[r.length - 1] + p0 * 0.5, p0)), same = (a, b) => { if (!a || !b) return true; const e = (a[0] - b[0]) / p0; return Math.abs(e - Math.round(e)) * p0 <= Math.max(3, p0 * 0.04); };
        let cur = runs[0], ref = rows[0];
        for (let k = 1; k < runs.length; k++) { if (same(ref, rows[k])) { cur = cur.concat(runs[k]); ref = ref || rows[k]; } else { out.push(cur); cur = runs[k]; ref = rows[k]; } }
        out.push(cur);
      }
      return out;
    };
    let sure = false;
    for (const p0 of cand) { if (sure) break; for (const ch of blocks(p0)) {
      if (ch.length < 2) continue;
      // (A line of something else a few cells away is not counted in: see line().)
      const lx = line(ch, p0);
      let p = p0; const xa = Math.max(0, Math.round(lx.use[0] - p * 0.5)), xb = Math.min(w - 1, Math.round(lx.use[lx.use.length - 1] + p * 0.5));
      // The rows of this block: level lines between xa and xb.
      const rc = rowsOf(xa, xb, p);
      if (DBG) DBG.push({ p0: +p0.toFixed(2), ch: ch.join(','), rc: rc ? rc.join(',') : null });
      if (!rc) continue;
      // The lattice of this block: lines at gx + k * p and gy + k * p.
      // Cells are square: a block whose rows are not as far apart as its columns is not a grid
      // (the lines of a graph, a fence, a bookshelf). Both give the cell size together.
      const ly = line(rc, p0);
      if (Math.abs(lx.step - ly.step) > p0 * 0.04) continue;
      p = (lx.step * lx.span + ly.step * ly.span) / (lx.span + ly.span); let gx = lx.at, gy = ly.at;
      // A cell belongs to the grid when at least two of its four sides are drawn (an item that
      // fills several cells hides the lines inside it, never the ones around it).
      const iLo = Math.max(Math.floor(-gx / p), Math.round((ch[0] - gx) / p) - 8), iHi = Math.min(Math.ceil((w - gx) / p), Math.round((ch[ch.length - 1] - gx) / p) + 8);
      const jLo = Math.floor(-gy / p), jHi = Math.ceil((h - gy) / p), ni = iHi - iLo + 2, nj = jHi - jLo + 2;
      const vs = new Int8Array(ni * nj).fill(-1), hz = new Int8Array(ni * nj).fill(-1);
      const sv = (i, j) => { const k = (j - jLo) * ni + i - iLo; if (i < iLo || j < jLo || i - iLo >= ni || j - jLo >= nj) return 0; return vs[k] < 0 ? (vs[k] = side(gx + i * p, gy + j * p, p, true)) : vs[k]; };
      const sh = (i, j) => { const k = (j - jLo) * ni + i - iLo; if (i < iLo || j < jLo || i - iLo >= ni || j - jLo >= nj) return 0; return hz[k] < 0 ? (hz[k] = side(gx + i * p, gy + j * p, p, false)) : hz[k]; };
      const cells = [];
      for (let j = jLo; j <= jHi; j++) for (let i = iLo; i <= iHi; i++) {
        // One of them must be an upright side: the rows of a grid next to this one line up with it,
        // its columns do not.
        const up = sv(i, j) + sv(i + 1, j);
        if (up && up + sh(i, j) + sh(i, j + 1) >= 2) cells.push({ i, j });
      }
      // The grid is the biggest group of such cells that touch. A gap is bridged: a row of
      // wide items, a column or two under something dark. But not a column in which a long
      // upright line stands that is not one of the lattice's: that is the edge of a panel,
      // where one inventory ends and the next begins.
      const wall = new Map(), walled = i => {
        if (!wall.has(i)) { let on = false; for (let x = Math.max(0, Math.round(gx + i * p) + tolK + 2); x < Math.min(w, Math.round(gx + (i + 1) * p) - tolK - 1) && !on; x++) if (M.col[x] >= p * 3) on = true; wall.set(i, on); }
        return wall.get(i);
      };
      const tied = (o, c) => { const di = Math.abs(o.i - c.i); if (di > 3 || Math.abs(o.j - c.j) > 2) return false; for (let k = Math.min(o.i, c.i) + 1; k < Math.max(o.i, c.i); k++) if (walled(k)) return false; return true; };
      const groups = [];
      for (const c of cells) {
        const near = groups.filter(gr => gr.some(o => tied(o, c)));
        const merged = [c].concat(...near); near.forEach(gr => groups.splice(groups.indexOf(gr), 1)); groups.push(merged);
      }
      const big = groups.sort((m, k) => k.length - m.length)[0];
      if (DBG) DBG.push({ cells: cells.length, big: big ? big.length : 0, gx: +gx.toFixed(1), gy: +gy.toFixed(1), p: +p.toFixed(2), sq: +(lx.step - ly.step).toFixed(2) });
      if (!big || big.length < 6) continue;
      let i0 = Math.min(...big.map(c => c.i)), i1 = Math.max(...big.map(c => c.i)), j0 = Math.min(...big.map(c => c.j)), j1 = Math.max(...big.map(c => c.j));
      // An edge row or column must be well filled: a few cells that happen to fit are not part of it.
      for (let pass = 0; pass < 3; pass++) {
        const inBox = (key, v) => big.filter(c => c[key] === v && c.i >= i0 && c.i <= i1 && c.j >= j0 && c.j <= j1).length;
        while (i1 > i0 && inBox('i', i0) < Math.max(2, (j1 - j0 + 1) * 0.4)) i0++; while (i1 > i0 && inBox('i', i1) < Math.max(2, (j1 - j0 + 1) * 0.4)) i1--;
        while (j1 > j0 && inBox('j', j0) < Math.max(2, (i1 - i0 + 1) * 0.4)) j0++; while (j1 > j0 && inBox('j', j1) < Math.max(2, (i1 - i0 + 1) * 0.4)) j1--;
      }
      if (DBG) DBG.push({ trim: [i0, i1, j0, j1] });
      if (i1 - i0 < 1 || j1 - j0 < 1) continue;
      // The lattice once more, now from the lines of these cells only: the group of lines it
      // was first laid through can hold a line of something else a few cells away (the edge of
      // the next panel, of a tooltip), which pulls it off by a few pixels.
      {
        const own = (list, g0, a, b) => { const pts = []; for (const v of list) { const k = Math.round((v - g0) / p); if (k >= a && k <= b && Math.abs(v - (g0 + k * p)) <= Math.max(2, p * 0.03)) pts.push([k, v]); } return pts; };
        // (The outer edges are not lines but steps, seen a pixel or two inside the grid: they
        // are left out when the dividers alone will do.)
        let px = own(ch, gx, i0 + 1, i1), py = own(rc, gy, j0 + 1, j1);
        if (px.length < 3) px = own(ch, gx, i0, i1 + 1); if (py.length < 3) py = own(rc, gy, j0, j1 + 1);
        const fit = pts => { const nn = pts.length, mk = pts.reduce((q, e) => q + e[0], 0) / nn, mv = pts.reduce((q, e) => q + e[1], 0) / nn; let a = 0, b = 0; for (const e of pts) { a += (e[0] - mk) * (e[1] - mv); b += (e[0] - mk) * (e[0] - mk); } return { step: b ? a / b : p, mk, mv, span: pts[nn - 1][0] - pts[0][0] }; };
        if (px.length >= 2 && py.length >= 2) {
          const fx = fit(px), fy = fit(py);
          if (fx.span && fy.span && Math.abs(fx.step - fy.step) <= p * 0.04) {
            p = (fx.step * fx.span + fy.step * fy.span) / (fx.span + fy.span); gx = fx.mv - fx.mk * p; gy = fy.mv - fy.mk * p;
            vs.fill(-1); hz.fill(-1);
          }
        }
      }
      // The dividers of an inventory are a see-through gray over darker cells: lighter than
      // what is beside them, except next to a green or gold item. The wires of a fence and the
      // joints of a tiled wall, which make as fine a lattice, are darker. A lattice of dark
      // lines is not an inventory.
      {
        let lighter = 0, all = 0;
        const tone = (x, y, upright) => {
          for (const f of [0.3, 0.5, 0.7]) {
            const px = Math.round(upright ? x : x + f * p), py = Math.round(upright ? y + f * p : y); if (px < 2 * d || py < 2 * d || px >= w - 2 * d || py >= h - 2 * d) continue;
            const i = ((ry + py) * W + rx + px) * n, o = (upright ? d : d * W) * n;
            let best = -1e9; for (let k = -1; k <= 1; k++) { const q = i + (upright ? k : k * W) * n, v = (g[q] + g[q + 1] + g[q + 2]) * 2 - (g[q - o] + g[q - o + 1] + g[q - o + 2]) - (g[q + o] + g[q + o + 1] + g[q + o + 2]); if (v > best) best = v; }
            all++; if (best > 0) lighter++;
          }
        };
        for (let j = j0; j <= j1; j++) for (let i = i0 + 1; i <= i1; i++) if (sv(i, j)) tone(gx + i * p, gy + j * p, true);
        for (let j = j0 + 1; j <= j1; j++) for (let i = i0; i <= i1; i++) if (sh(i, j)) tone(gx + i * p, gy + j * p, false);
        if (DBG) DBG.push({ lighter, all });
        if (all >= 6 && lighter < all * 0.3) continue;
      }
      // And its cells are calm inside: an item's picture has few long straight lines, the mesh
      // of a fence or the bricks of a wall behind the bars are nothing but lines.
      {
        let on = 0, all = 0;
        for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
          const xa = Math.round(gx + (i + 0.16) * p), xb = Math.round(gx + (i + 0.84) * p), ya = Math.ceil((gy + (j + 0.16) * p) / s), yb = Math.floor((gy + (j + 0.84) * p) / s);
          for (let y = Math.max(0, ya); y <= yb && y < M.hs; y++) for (let x = Math.max(0, xa); x <= xb && x < w; x += 2) { all++; if (V[y * w + x]) on++; }
        }
        if (DBG) DBG.push({ busy: all ? +(on / all).toFixed(4) : 0 });
        if (all && on > all * 0.05) continue;
      }
      const gapTol = Math.max(3 * d, p * 0.14);
      // How far the grid really goes, sideways: an inventory is a rectangle, and the level
      // dividers between its rows run through every column, whatever hides the upright ones
      // (a column of wide items, a tooltip). They are followed outward from the cells found
      // so far until they stop.
      {
        const ys = []; for (let j = j0 + 1; j <= j1; j++) ys.push(Math.round(gy + j * p));
        const need = ys.length >= 6 ? 2 : 1;
        const on = q => { let m = 0; for (const y of ys) { let hit = 0; for (let k = -tolK; k <= tolK && !hit; k++) { const yy = y + k; if (yy >= 0 && yy < h && Hm[yy * ws + q]) hit = 1; } m += hit; } return m >= need; };
        let last = Math.round((gx + (i0 + 0.5) * p) / s), q = last;
        for (; q >= 0 && (last - q) * s <= gapTol; q--) if (on(q)) last = q;
        const xl = last * s; last = q = Math.round((gx + (i1 + 0.5) * p) / s);
        for (; q < ws && (q - last) * s <= gapTol; q++) if (on(q)) last = q;
        const xr = last * s;
        i0 = Math.min(i0, Math.floor((xl - gx) / p + 0.7)); i1 = Math.max(i1, Math.ceil((xr - gx) / p - 0.7) - 1);
        if (DBG) DBG.push({ walkX: [xl, xr], i: [i0, i1] });
      }
      // A column whose lines are too faint for that (under a dark see-through panel) still
      // belongs to the grid when most of its cells show a line on some side, however faintly.
      // The side it shares with the grid does not count: the grid's own edge is drawn there anyway.
      const any = (i, j, skip, covered) => {
        const x = gx + i * p, y = gy + j * p;
        if ((skip !== 'l' && sv(i, j)) || (skip !== 'r' && sv(i + 1, j)) || (skip !== 't' && sh(i, j)) || (skip !== 'b' && sh(i, j + 1))) return true;
        return covered && !!(faint(x, y, p, false) || faint(x, y + p, p, false));
      };
      // (Only there: in plain sight a faint line is noise, the grain of a JPEG or the game world.)
      const light = i => { let sum = 0, cnt = 0; for (let j = j0; j <= j1; j++) for (const [fx, fy] of [[0.3, 0.3], [0.7, 0.3], [0.5, 0.5], [0.3, 0.7], [0.7, 0.7]]) { const x = Math.round(gx + (i + fx) * p), y = Math.round(gy + (j + fy) * p); if (x < 0 || y < 0 || x >= w || y >= h) continue; const k = ((ry + y) * W + rx + x) * n; sum += g[k] + g[k + 1] + g[k + 2]; cnt++; } return cnt ? sum / cnt : 1e9; };
      const colOk = (i, skip) => {
        if (gx + i * p < -p * 0.1 || gx + (i + 1) * p > w + p * 0.1) return false;
        const covered = light(i) < light(skip === 'r' ? i + 1 : i - 1) * 0.6; let c = 0;
        for (let j = j0; j <= j1; j++) if (any(i, j, skip, covered)) c++;
        return c >= (j1 - j0 + 1) * 0.6;
      };
      for (let k = 0; k < 4 && colOk(i0 - 1, 'r'); k++) i0--; for (let k = 0; k < 4 && colOk(i1 + 1, 'l'); k++) i1++;
      const cols = i1 - i0 + 1;
      if (DBG) DBG.push({ colOk: [i0, i1] });
      if (cols < 3 || cols > 14) continue;
      // Up and down. The upright dividers between the columns run from the first pixel row of
      // the grid's window to the last one, and nowhere else: the title above and the bar below
      // are plain.
      const xs = []; for (let i = i0 + 1; i <= i1; i++) { const x = Math.round(gx + i * p); if (x >= 2 * d + tolK && x < w - 2 * d - tolK) xs.push(x); }
      if (!xs.length) continue;
      // First by whole rows: a row above (below) the cells found so far belongs to the grid
      // when one of its dividers is drawn and the row is closed on its far side next to it:
      // by a level line, or by the edge of the grid itself (the first and last rows have no
      // line beyond them, but the cells are darker than the panel around them). That takes
      // in the rows of which a tooltip leaves one column to see, and leaves out the edge of
      // a tooltip that happens to stand on a divider.
      const far = (i, k) => { const a = g[i] - g[k], b = g[i + 1] - g[k + 1], c = g[i + 2] - g[k + 2]; return a > t || a < -t || b > t || b < -t || c > t || c < -t; };
      const rawAt = (x, y) => { const o = ((ry + y) * W + rx) * n; for (let k = -tolK; k <= tolK; k++) { const i = o + (x + k) * n; if (far(i, i - d * n) && far(i, i + d * n) && !(far(i - d * n, i - 2 * d * n) && far(i + d * n, i + 2 * d * n))) return true; } return false; };
      const count = y => { let m = 0; for (const x of xs) if (rawAt(x, y)) m++; return m; };
      const gap = Math.max(2 * d + 3, p * 0.12);
      const dividers = j => { const D = []; for (let i = i0 + 1; i <= i1; i++) if (sv(i, j)) D.push(i); return D; };
      // Is cell (c, j) the last of its column, with the edge of the grid on its far side?
      // Then the line on its near side is a divider, what lies beyond its far side is the
      // panel, of the same gray as the place where two dividers cross, and the cell itself is
      // another colour.
      const mean = (x0, x1, y) => { const o = [0, 0, 0]; let m = 0; y = Math.round(y); if (y < 0 || y >= h) return null; for (let x = Math.max(0, Math.round(x0)); x <= Math.min(w - 1, Math.round(x1)); x += 2) { const k = ((ry + y) * W + rx + x) * n; o[0] += g[k]; o[1] += g[k + 1]; o[2] += g[k + 2]; m++; } return m ? [o[0] / m, o[1] / m, o[2] / m] : null; };
      const gapOf = (a, b) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]));
      const grayAt = (x, y, like) => { // is there a pixel of that colour where the lines at x and y cross?
        x = Math.round(x); y = Math.round(y);
        for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) { const xx = x + u, yy = y + v; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; const k = ((ry + yy) * W + rx + xx) * n; if (Math.abs(g[k] - like[0]) <= 8 && Math.abs(g[k + 1] - like[1]) <= 8 && Math.abs(g[k + 2] - like[2]) <= 8) return true; }
        return false;
      };
      const capped = (c, j, dir) => {
        if (c < i0 || c > i1) return false;
        const near = dir < 0 ? j + 1 : j, far = dir < 0 ? j : j + 1; if (!sh(c, near)) return false;
        const xa = gx + (c + 0.3) * p, xb = gx + (c + 0.7) * p, yn = gy + near * p, yf = gy + far * p;
        const outside = mean(xa, xb, yf + dir * (d + 3)), inside = mean(xa, xb, yf - dir * (d + 3));
        if (DBG) DBG.push({ capped: [c, j, dir], outside: outside && outside.map(Math.round), inside: inside && inside.map(Math.round) });
        return !!outside && !!inside && gapOf(inside, outside) >= 6 && (grayAt(gx + c * p, yn, outside) || grayAt(gx + (c + 1) * p, yn, outside));
      };
      const grow = dir => {
        for (let k = 0; k < 14; k++) {
          const j = dir < 0 ? j0 - 1 : j1 + 1, near = dividers(dir < 0 ? j0 : j1).length, out = dir < 0 ? j : j + 1;
          if (gy + j * p < -p * 0.5 || gy + (j + 1) * p > h + p * 0.5) return;
          const D = dividers(j);
          if (!D.length) return;
          // a level line on the far side of the row, next to one of its dividers, or the edge
          // of the grid itself there (the first and last rows have no line beyond them)
          const closed = D.some(i => sh(i - 1, out) || sh(i, out) || capped(i - 1, j, dir) || capped(i, j, dir));
          if (DBG) DBG.push({ grow: dir, j, D, near, closed });
          // Fewer dividers than the row next to it shows: under a tooltip, when what is left
          // is a whole cell; otherwise the game world behind a see-through panel.
          if (D.length < Math.max(1, Math.ceil(near * 0.4)) && !closed) return;
          if (!closed) return;
          if (dir < 0) j0 = j; else j1 = j;
        }
      };
      grow(-1); grow(1);
      // Then to the pixel: from inside the outermost row to where the dividers stop. In a
      // container whose rows scroll that is anywhere in a row, and one more row, cut off by the
      // window, can show beyond the last whole one: it counts when at least two dividers say so.
      // (Letters of a tooltip stand upright on a divider's place too. What tells the window's
      // end from them: there the whole width of the grid changes at one pixel row, from the
      // panel's own gray to cells.)
      const across = y => {
        if (y < d + 1 || y >= h - d - 1) return 0;
        let m = 0, cnt = 0; const a = ((ry + y - d) * W + rx) * n, b = ((ry + y + d) * W + rx) * n;
        for (let x = Math.round(gx + i0 * p) + d; x < gx + (i1 + 1) * p - d; x += 3) { const f = (x - gx) / p, r = f - Math.round(f); if (r > -0.08 && r < 0.08) continue; cnt++; if (far(a + x * n, b + x * n)) m++; }
        return cnt ? m / cnt : 0;
      };
      const edge = (j, dir) => {
        const lineY = gy + (dir < 0 ? j : j + 1) * p, start = Math.round(gy + (j + 0.5 - dir * 0.3) * p); let last = null, inner = null, most = 0;
        for (let y = start; y >= 0 && y < h && Math.abs(y - start) <= p * 1.8; y += dir) {
          const beyond = dir < 0 ? y < lineY - 2 : y > lineY + 2, c = count(y);
          if (!beyond && c > most) most = c;
          // beyond the row's own line: most of the dividers seen inside it, and never just one
          if (c >= (beyond ? Math.min(xs.length, Math.max(2, Math.ceil(most * 0.6))) : 1)) { last = y; if (!beyond) inner = y; }
          else if (last !== null ? Math.abs(y - last) > gap : Math.abs(y - start) > p * 0.6) break;
        }
        if (last !== null && last !== inner) {
          let best = 0; for (let k = -3; k <= 3; k++) best = Math.max(best, across(last + k - dir * 2));
          if (DBG) DBG.push({ edge: dir, beyond: last, inner, across: +best.toFixed(2) });
          if (best < 0.55 || Math.abs(last - lineY) < p * 0.06) last = inner;
        }
        if (DBG) DBG.push({ edge: dir, j, start, last, lineY: +lineY.toFixed(1), most });
        return last;
      };
      let top = edge(j0, -1), bot = edge(j1, 1);
      if (top === null) top = gy + j0 * p; if (bot === null) bot = gy + (j1 + 1) * p - 1;
      // On a grid line (a container that does not scroll, or one scrolled to a whole row) the
      // window starts right under the line: the rounded corners of the cells hide the first rows.
      let clip0 = top, clip1 = bot + 1; const half = Math.max(1, p * 0.013);
      { const f = (clip0 - gy) / p, k = Math.round(f); if (f - k >= -0.03 && f - k <= 0.09) clip0 = gy + k * p + half; }
      { const f = (clip1 - gy) / p, k = Math.round(f); if (k - f >= -0.03 && k - f <= 0.09) clip1 = gy + k * p - half + 1; }
      // The rows: every row that shows in the window, the half scrolled ones at its ends too
      // (a sliver of a few pixels is not a row).
      const jt = Math.floor((clip0 - gy) / p + 0.06), jb = Math.ceil((clip1 - gy) / p - 0.06) - 1, rows = jb - jt + 1;
      if (rows < 2 || rows > 14) continue;
      const inside = big.filter(c => c.i >= i0 && c.i <= i1 && c.j >= jt && c.j <= jb).length;
      if (DBG) DBG.push({ top, bot, clip0, clip1, jt, jb, inside });
      // Dense chests packed with multi-cell items or overlay boxes can show fewer internal dividers
      // than sparse ones; when at least 12 verified cells form the grid, allow 28% fill.
      if (inside < 6 || (inside < cols * rows * 0.4 && !(inside >= 12 && inside >= cols * rows * 0.28))) continue;
      const g2 = { x: rx + gx + i0 * p, y: ry + gy + jt * p, p, cols, rows, clipY0: ry + clip0, clipY1: ry + clip1, sure: inside };
      // Two answers for the same place: the one with more cells behind it stays.
      const clash = out.findIndex(o => o.x < g2.x + cols * p && g2.x < o.x + o.cols * o.p && o.y < g2.y + rows * p && g2.y < o.y + o.rows * o.p);
      if (clash < 0) out.push(g2); else if (out[clash].sure < g2.sure) out[clash] = g2;
      // A grid this full leaves no doubt about the cell size: the other sizes are not tried
      // (they are there for when the first one is the bars of a graph or a fence).
      if (inside >= 12 && inside >= cols * rows * 0.7) sure = true;
    } }
    if (DBG) DBG.push({ rest: +(performance.now() - DBG.find(e => e.T1).T1).toFixed(2) });
    // Every inventory on screen has cells of one size. What was found with another cell size
    // is something in the game world that looks like a grid (a wire fence, a tiled wall).
    if (out.length > 1) { const best = out.reduce((a, b) => (b.sure > a.sure ? b : a)); return out.filter(o => Math.abs(o.p - best.p) <= best.p * 0.03); }
    return out;
  }
  function lattice(g, W, H, n) { return latticeIn(g, W, H, n, null, 0); }
  let DBG = null; // tests: RRGrid.debug(list) collects what the finder decided

  // ── Following a grid from one picture to the next ──────────────────────────
  // A thin copy of a grid's window: for every pixel row, the brightness of BINS stretches
  // across it. Two of them, from two pictures, tell how far the rows moved in between.
  const BINS = 24;
  // like: the strip of the picture before. The same window is cut out when the grid's own
  // window is within a few pixels of it, so the two can be laid over each other.
  function strip(F, W, g, like) {
    let y0 = Math.ceil(g.clipY0), h = Math.max(0, Math.floor(g.clipY1) - y0);
    if (like && Math.abs(like.y0 - y0) <= 3 && Math.abs(like.y0 + like.h - (y0 + h)) <= 3) { y0 = like.y0; h = like.h; }
    const x0 = g.x + g.p * 0.06, bw = (g.cols * g.p - g.p * 0.12) / BINS;
    const out = new Uint8Array(h * BINS);
    for (let y = 0; y < h; y++) {
      const o = (y0 + y) * W;
      for (let b = 0; b < BINS; b++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) { const i = (o + Math.round(x0 + (b + (k + 0.5) / 4) * bw)) * 4; sum += F[i] * 2 + F[i + 1] * 5 + F[i + 2]; }
        out[y * BINS + b] = sum >> 5;
      }
    }
    return { d: out, y0, h };
  }
  // How far the rows moved between two strips of the same window (down is positive), or null
  // when the second is not the first one moved. Rough first (every other row, every fourth
  // stretch), then exact around the best answer.
  function shift(a, b, p) {
    if (!a || !b || a.h !== b.h || a.y0 !== b.y0 || a.h < p * 1.5) return null;
    const h = a.h, max = Math.min(Math.round(p * 2.5), h - Math.round(p * 0.8));
    const sad = (dy, stepY, stepB) => {
      // rows y of the old strip against rows y + dy of the new one
      const from = Math.max(0, -dy), to = Math.min(h, h - dy); let sum = 0, cnt = 0;
      for (let y = from; y < to; y += stepY) { const o = y * BINS, q = (y + dy) * BINS; for (let k = 0; k < BINS; k += stepB) { const e = a.d[o + k] - b.d[q + k]; sum += e < 0 ? -e : e; cnt++; } }
      return cnt ? sum / cnt : 1e9;
    };
    let best = 0, bv = sad(0, 2, 4), worst = bv, total = bv, cnt = 1;
    for (let dy = -max; dy <= max; dy += 2) { if (!dy) continue; const v = sad(dy, 2, 4); total += v; cnt++; if (v > worst) worst = v; if (v < bv) { bv = v; best = dy; } }
    let fine = best, fv = 1e9;
    for (let dy = best - 2; dy <= best + 2; dy++) { if (Math.abs(dy) > max) continue; const v = sad(dy, 1, 1); if (v < fv) { fv = v; fine = dy; } }
    const still = sad(0, 1, 1), mean = total / cnt;
    // A clear answer: the moved strips fit far better than strips at a wrong offset do.
    return { dy: fine, fit: fv, still, mean, sure: fv < Math.max(2.2, mean * 0.34) };
  }

  // How much of a known grid's lattice shows in the picture: the share of the places along
  // its level dividers (h) and its upright ones (v) where a thin line is. Cheap (a few
  // thousand pixels), and it does not mind what is drawn inside the cells or along their
  // edges: so it tells "the cells changed" (an item moved, a tooltip, the boxes this app
  // itself draws around items) from "the lines moved" (the rows scrolled) and "the grid is gone".
  function grip(F, W, H, g) {
    const p = g.p, d = Math.max(3, Math.round(p * 0.045)), t = 6, y0 = Math.max(g.y, g.clipY0), y1 = Math.min(g.y + g.rows * p, g.clipY1);
    const far = (i, k) => { const a = F[i] - F[k], b = F[i + 1] - F[k + 1], c = F[i + 2] - F[k + 2]; return a > t || a < -t || b > t || b < -t || c > t || c < -t; };
    const line = (upright, at, from, to) => { // the best share over the pixel columns (rows) right at the line
      let best = 0, n = 0;
      for (let o = -1; o <= 1; o++) {
        const c = Math.round(at) + o; if (c < d || c >= (upright ? W : H) - d) continue;
        let m = 0; n = 0;
        for (let v = Math.round(from); v < to; v += 3) { if (v < 0 || v >= (upright ? H : W)) continue; const i = (upright ? v * W + c : c * W + v) * 4, st = (upright ? d : d * W) * 4; n++; if (far(i, i - st) && far(i, i + st)) m++; }
        if (m > best) best = m;
      }
      return n ? best / n : 0;
    };
    let h = 0, hn = 0, v = 0, vn = 0;
    for (let r = 1; r < g.rows; r++) { const y = g.y + r * p; if (y < y0 + d + 2 || y > y1 - d - 2) continue; for (let c = 0; c < g.cols; c++) { h += line(false, y, g.x + (c + 0.2) * p, g.x + (c + 0.8) * p); hn++; } }
    for (let c = 1; c < g.cols; c++) for (let r = 0; r < g.rows; r++) { const a = Math.max(y0, g.y + (r + 0.2) * p), b = Math.min(y1, g.y + (r + 0.8) * p); if (b - a < p * 0.3) continue; v += line(true, g.x + c * p, a, b); vn++; }
    return { h: hn ? h / hn : 0, v: vn ? v / vn : 0 };
  }
  const holds = (q, was) => !!was && q.h >= 0.2 && q.h >= was.h * 0.75 && q.v >= was.v * 0.6;

  // ── The previous grid finder (scanner 1.1.3), kept as a second opinion ─────────────
  // The finder above loses a grid whose cells are mostly big items: a safe full of bottles,
  // knives and headphones shows few of its lines, and it came back with the bag only, so
  // nothing in the safe was boxed (recording of 7 Dec 2026). The previous finder grows a
  // grid from the cells that have two sides drawn and reads that safe whole. It is asked
  // only when the finder above returns fewer than two grids, and only adds grids where
  // there is none yet. Its code is unchanged.
  const OLD = (function () {
  // Marks the pixels of thin lines: a pixel whose colour differs from the pixels a few steps to
  // both sides, where both sides are plain. Colour, not brightness: between two purple cells the divider is as bright as
  // the cells and only grayer.
  // dx, dy: the direction across the line. Returns, for each pixel, the length of the straight
  // run it belongs to along the line (0 when the run is too short to be a cell divider).
  function lines(g, W, H, n, across, d, t, minRun) {
    const out = new Uint16Array(W * H);
    const vertical = across === 'x'; // a vertical line is thin across x and runs along y
    const A = vertical ? W : H, B = vertical ? H : W; // A: across, B: along
    const at = (a, b) => vertical ? b * W + a : a * W + b;
    const far = (i, k) => Math.max(Math.abs(g[i] - g[k]), Math.abs(g[i + 1] - g[k + 1]), Math.abs(g[i + 2] - g[k + 2]));
    for (let a = d * 2; a < A - d * 2; a++) {
      let start = -1;
      for (let b = 0; b <= B; b++) {
        let on = false;
        if (b < B) {
          const i = at(a, b) * n, l = at(a - d, b) * n, r = at(a + d, b) * n;
          // A divider: its colour is unlike both sides, and each side is plain cell colour
          // (an item's artwork also differs from its surroundings, but it is not plain next to it).
          on = far(i, l) > t && far(i, r) > t && far(l, at(a - d * 2, b) * n) <= t && far(r, at(a + d * 2, b) * n) <= t;
        }
        if (on) { if (start < 0) start = b; }
        else if (start >= 0) { const len = b - start; if (len >= minRun) for (let k = start; k < b; k++) out[at(a, k)] = Math.min(65535, len); start = -1; }
      }
    }
    return out;
  }
  // Positions where a profile peaks, strongest first.
  function peaks(prof, min, gap) {
    const out = [];
    for (let i = 1; i < prof.length - 1; i++) {
      if (prof[i] < min) continue;
      let top = true; for (let k = Math.max(0, i - gap); k <= Math.min(prof.length - 1, i + gap); k++) if (prof[k] > prof[i] || (prof[k] === prof[i] && k < i)) { top = false; break; }
      if (top) out.push({ at: i, v: prof[i] });
    }
    return out;
  }
  // The distance most pairs of lines agree on.
  function pitch(ps, lo, hi) {
    const xs = ps.map(p => p.at); let best = null;
    for (let i = 0; i < xs.length; i++) for (let k = i + 1; k < xs.length; k++) {
      const d = Math.abs(xs[k] - xs[i]); if (d < lo || d > hi) continue;
      let n = 0, sum = 0;
      for (let a = 0; a < xs.length; a++) for (let b = a + 1; b < xs.length; b++) { const e = Math.abs(xs[b] - xs[a]), m = Math.round(e / d); if (m >= 1 && m <= 12 && Math.abs(e - m * d) <= Math.max(1.5, d * 0.035)) { n++; sum += e / m; } }
      if (!best || n > best.n) best = { n, p: sum / n };
    }
    return best && best.n >= 3 ? best.p : 0;
  }
  // Groups of lines one cell apart (a gap of two cells is allowed: a wide item can hide a line).
  function chains(ps, p) {
    // A line with no other line one or two cells away is not part of a grid.
    const tol = Math.max(2, p * 0.06), all = ps.map(q => q.at);
    const xs = all.filter(x => all.some(o => { const e = Math.abs(o - x), m = Math.round(e / p); return o !== x && m >= 1 && m <= 2 && Math.abs(e - m * p) <= tol; })).sort((a, b) => a - b), out = []; let cur = [];
    for (const x of xs) {
      if (cur.length) { const e = x - cur[cur.length - 1], m = Math.round(e / p); if (m < 1 || m > 2 || Math.abs(e - m * p) > Math.max(2, p * 0.06)) { out.push(cur); cur = []; } }
      cur.push(x);
    }
    if (cur.length) out.push(cur);
    return out;
  }

  function lattice(g, W, H, n) {
    const d = Math.max(2, Math.round(W / 640)), t = 7, minRun = Math.max(10, Math.round(H * 0.018));
    const V = lines(g, W, H, n, 'x', d, t, minRun), col = new Float32Array(W);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (V[y * W + x]) col[x]++;
    const vp = peaks(col, H * 0.07, d + 1);
    const p = pitch(vp.slice().sort((a, b) => b.v - a.v).slice(0, 40), H * 0.035, H * 0.16);
    if (!p) return [];
    const Hh = lines(g, W, H, n, 'y', d, t, minRun), out = [], p0 = p;
    // The straight line through a group of lattice lines: where the first one is and how far apart they are.
    const line = list => { const ks = list.map(v => Math.round((v - list[0]) / p0)), nn = list.length, mk = ks.reduce((q, v) => q + v, 0) / nn, mv = list.reduce((q, v) => q + v, 0) / nn; let a = 0, b = 0; ks.forEach((k, i) => { a += (k - mk) * (list[i] - mv); b += (k - mk) * (k - mk); }); const step = b ? a / b : p0; return { step, at: mv - mk * step, span: ks[nn - 1] }; };
    for (const ch of chains(vp, p0)) {
      if (ch.length < 2) continue;
      let p = p0; const xa = Math.max(0, Math.round(ch[0] - p * 1.15)), xb = Math.min(W - 1, Math.round(ch[ch.length - 1] + p * 1.15));
      // The rows of this block: horizontal lines between xa and xb.
      const row = new Float32Array(H);
      for (let y = 0; y < H; y++) { let n = 0; for (let x = xa; x <= xb; x++) if (Hh[y * W + x]) n++; row[y] = n; }
      const rp = peaks(row, p * 0.9, d + 1), rc = chains(rp, p).filter(c => c.length >= 2).sort((a, b) => b.length - a.length)[0];
      if (!rc) continue;
      // The lattice of this block: lines at gx + k * p and gy + k * p.
      // Cells are square, so the columns and the rows give the cell size together (the longer group counts more).
      const lx = line(ch), ly = line(rc); p = (lx.step * lx.span + ly.step * ly.span) / (lx.span + ly.span), gx = lx.at, gy = ly.at;
      // A cell belongs to the grid when at least two of its four sides are drawn (an item that
      // fills several cells hides the lines inside it, never the ones around it).
      const side = (x, y, vertical) => {
        const from = Math.round((vertical ? y : x) + p * 0.18), to = Math.round((vertical ? y : x) + p * 0.82), c = Math.round(vertical ? x : y); let best = 0;
        for (let k = -2; k <= 2; k++) { let n = 0; for (let q = from; q <= to; q++) { const xx = vertical ? c + k : q, yy = vertical ? q : c + k; if (xx >= 0 && yy >= 0 && xx < W && yy < H && (vertical ? V : Hh)[yy * W + xx]) n++; } if (n > best) best = n; }
        return best >= (to - from) * 0.5 ? 1 : 0;
      };
      const iMin = Math.floor(-gx / p), iMax = Math.ceil((W - gx) / p), jMin = Math.floor(-gy / p), jMax = Math.ceil((H - gy) / p);
      const cells = [];
      for (let j = jMin; j <= jMax; j++) for (let i = Math.max(iMin, Math.round((ch[0] - gx) / p) - 8); i <= Math.min(iMax, Math.round((ch[ch.length - 1] - gx) / p) + 8); i++) {
        const x = gx + i * p, y = gy + j * p;
        // One of them must be an upright side: the rows of a grid next to this one line up with it,
        // its columns do not.
        const up = side(x, y, true) + side(x + p, y, true);
        if (up && up + side(x, y, false) + side(x, y + p, false) >= 2) cells.push({ i, j });
      }
      // The grid is the biggest group of such cells that touch (a gap of one cell is bridged).
      const groups = [];
      for (const c of cells) {
        const near = groups.filter(gr => gr.some(o => Math.abs(o.i - c.i) <= 2 && Math.abs(o.j - c.j) <= 2));
        const merged = [c].concat(...near); near.forEach(gr => groups.splice(groups.indexOf(gr), 1)); groups.push(merged);
      }
      const big = groups.sort((m, n) => n.length - m.length)[0];
      if (!big || big.length < 6) continue;
      // Rows and columns with only a stray cell are cut off.
      const count = (key, v) => big.filter(c => c[key] === v).length;
      let i0 = Math.min(...big.map(c => c.i)), i1 = Math.max(...big.map(c => c.i)), j0 = Math.min(...big.map(c => c.j)), j1 = Math.max(...big.map(c => c.j));
      // An edge row or column must be well filled: a few cells that happen to fit are not part of it.
      for (let pass = 0; pass < 3; pass++) {
        const inBox = (key, v) => big.filter(c => c[key] === v && c.i >= i0 && c.i <= i1 && c.j >= j0 && c.j <= j1).length;
        while (i1 > i0 && inBox('i', i0) < Math.max(2, (j1 - j0 + 1) * 0.4)) i0++; while (i1 > i0 && inBox('i', i1) < Math.max(2, (j1 - j0 + 1) * 0.4)) i1--;
        while (j1 > j0 && inBox('j', j0) < Math.max(2, (i1 - i0 + 1) * 0.4)) j0++; while (j1 > j0 && inBox('j', j1) < Math.max(2, (i1 - i0 + 1) * 0.4)) j1--;
      }
      // A row or column of wide items shows few lines of its own. It still belongs to the grid when
      // most of its cells have a line on some side.
      // The side it shares with the grid does not count: the grid's own edge is drawn there anyway.
      const any = (i, j, skip) => { const x = gx + i * p, y = gy + j * p; return (skip !== 'l' && side(x, y, true)) + (skip !== 'r' && side(x + p, y, true)) + (skip !== 't' && side(x, y, false)) + (skip !== 'b' && side(x, y + p, false)) > 0; };
      const colOk = (i, skip) => { let c = 0; for (let j = j0; j <= j1; j++) if (any(i, j, skip)) c++; return c >= (j1 - j0 + 1) * 0.6; };
      const rowOk = (j, skip) => { let c = 0; for (let i = i0; i <= i1; i++) if (any(i, j, skip)) c++; return c >= (i1 - i0 + 1) * 0.5; };
      for (let k = 0; k < 4 && colOk(i0 - 1, 'r'); k++) i0--; for (let k = 0; k < 4 && colOk(i1 + 1, 'l'); k++) i1++;
      for (let k = 0; k < 4 && rowOk(j0 - 1, 'b'); k++) j0--; for (let k = 0; k < 4 && rowOk(j1 + 1, 't'); k++) j1++;
      const cols = i1 - i0 + 1, rows = j1 - j0 + 1;
      if (cols < 3 || cols > 14 || rows < 2 || rows > 14) continue;
      const inside = big.filter(c => c.i >= i0 && c.i <= i1 && c.j >= j0 && c.j <= j1).length;
      if (inside < cols * rows * 0.4) continue; // mostly holes: lines that only look like a grid
      const g2 = { x: gx + i0 * p, y: gy + j0 * p, p, cols, rows, sure: inside };
      // Two answers for the same place: the one with more cells behind it stays.
      const clash = out.findIndex(o => o.x < g2.x + cols * p && g2.x < o.x + o.cols * o.p && o.y < g2.y + rows * p && g2.y < o.y + o.rows * o.p);
      if (clash < 0) out.push(g2); else if (out[clash].sure < g2.sure) out[clash] = g2;
    }
    return out;
  }
    return { lattice };
  })();
  // Grids the previous finder sees and the new one does not. F: the picture's pixels (RGBA).
  function rescue(F, W0, H0, panels) {
    if (panels.length >= 2) return panels;
    // The previous finder was tuned on a picture about 1,900 pixels wide (it was always given
    // one): a bigger or smaller frame is brought to that width first, as before.
    const k = W0 > 2100 ? 1920 / W0 : W0 < 1500 ? Math.min(2, 1760 / W0) : 1;
    let px = F, W = W0, H = H0;
    if (k !== 1) {
      W = Math.round(W0 * k); H = Math.round(H0 * k); px = new Uint8ClampedArray(W * H * 4);
      for (let y = 0; y < H; y++) {
        const sy = Math.min(H0 - 1.001, (y + 0.5) / k - 0.5), y0 = Math.max(0, Math.floor(sy)), fy = Math.max(0, sy - y0), r0 = y0 * W0 * 4, r1 = Math.min(H0 - 1, y0 + 1) * W0 * 4;
        for (let x = 0; x < W; x++) {
          const sx = Math.min(W0 - 1.001, (x + 0.5) / k - 0.5), x0 = Math.max(0, Math.floor(sx)), fx = Math.max(0, sx - x0), c0 = x0 * 4, c1 = Math.min(W0 - 1, x0 + 1) * 4, o = (y * W + x) * 4;
          for (let c = 0; c < 3; c++) px[o + c] = (F[r0 + c0 + c] * (1 - fx) + F[r0 + c1 + c] * fx) * (1 - fy) + (F[r1 + c0 + c] * (1 - fx) + F[r1 + c1 + c] * fx) * fy;
          px[o + 3] = 255;
        }
      }
    }
    let found; try { found = OLD.lattice(px, W, H, 4).map(o => ({ x: o.x / k, y: o.y / k, p: o.p / k, cols: o.cols, rows: o.rows })); } catch (e) { return panels; }
    for (const o of found) {
      const y1 = o.y + o.rows * o.p;
      if (panels.some(g => g.x < o.x + o.cols * o.p && o.x < g.x + g.cols * g.p && g.clipY0 < y1 && o.y < g.clipY1)) continue;
      panels.push({ x: o.x, y: o.y, p: o.p, cols: o.cols, rows: o.rows, clipY0: o.y, clipY1: y1, old: true });
    }
    // Dense green Alt+F frames can hide all the faint dividers of the
    // container beside the bag. Only recover a second grid when repeated
    // strokes on both axes agree with the visible bag's cell size.
    if (panels.length === 1 && panels[0].x > W0 / 2) {
      const bag = panels[0], p = bag.p, y = Math.max(0, bag.clipY0 - 1);
      const rows = Math.round((bag.clipY1 - y) / p);
      const green = (x, y) => {
        const k = (Math.round(y) * W0 + Math.round(x)) * 4;
        return F[k+1] > 155 && F[k+1] - F[k] > 75 && F[k+1] - F[k+2] > 82;
      };
      const edges = [];
      for (let x = Math.max(0, Math.round(bag.x - 8*p)); x < bag.x - p*0.2; x++) {
        let n = 0;
        for (let j = 0; j < rows; j++) if (green(x,y+(j+0.33)*p) && green(x,y+(j+0.67)*p)) n++;
        if (n >= 3) edges.push(x);
      }
      if (edges.length && edges.length < p * 1.25) {
        const cols = Math.round((edges[edges.length-1] - edges[0]) / p);
        const x = (edges[0] + edges[edges.length-1] + 1 - cols*p) / 2;
        if (cols < 4 || x < 0 || x + cols*p >= bag.x) return panels;
        for (let i = 0; i <= cols; i++) {
          if (!edges.some(v => Math.abs(v - (x + i*p)) <= p*0.09)) return panels;
        }
        let crossbars = 0;
        for (let j = 1; j < rows; j++) {
          let n = 0;
          for (let i = 0; i < cols; i++) {
            const cx = x + (i+0.5)*p, cy = y + j*p;
            if (green(cx,cy-p*0.04) || green(cx,cy+p*0.04)) n++;
          }
          if (n >= 3) crossbars++;
        }
        if (crossbars >= 3) panels.unshift({ x, y, p, cols, rows, clipY0:y, clipY1:Math.min(H0,y+rows*p) });
      }
    }
    return panels;
  }
  // ── Reading a whole picture ────────────────────────────────────────────────
  //   source: an image, canvas or bitmap (or ImageData); scan: RRIcons.scan
  // Returns { panels, hits, rejects } in the picture's own pixels. Only what sits inside a grid
  // is returned, so the equipment panel and the hotbar never count.
  // scan(part, opts) gets one grid at a time:
  //   part: { width, height, data, stride, x, y }: the grid's part of the picture, as a window
  //         on the picture's own pixels (data: RGBA, stride pixels per row, starting at x, y)
  //   opts: { minScore, grid: { x, y, p, cols, rows, clipY0, clipY1 } (in the part's pixels),
  //           cache: an object kept for this grid between pictures, or undefined }
  // memo: an object the caller keeps between pictures of one video. With it:
  //   - a picture that looks like the last one is not read at all;
  //   - the grids are looked for on the whole picture only when the screen changed or once a
  //     second; in between, a grid that changed is found again inside its own panel, which
  //     also follows it while its rows scroll (panel.scrollDy);
  //   - the icon scanner gets a cache per grid, so only cells that changed are matched again.
  function read(source, scan, memo) {
    const W0 = source.width, H0 = source.height, now = Date.now();
    let F = null; const pixels = () => F || (F = grab(source, W0, H0));
    let panels = null, parts = null, small = null, changed = true, touched = null;
    if (memo) {
      // A small copy of the picture tells whether the screen changed (a storage opened, the
      // bag closed), and which grids did.
      const tb = thumb(source, W0, H0), th = tb.th; small = tb.d;
      const same = memo.small && memo.w === W0 && memo.h === H0 && memo.small.length === small.length && memo.panels;
      if (same) {
        const old = memo.small, k = TW / W0; let sum = 0;
        for (let i = 0; i < small.length; i += 4) sum += Math.abs(small[i] - old[i]) + Math.abs(small[i + 1] - old[i + 1]) + Math.abs(small[i + 2] - old[i + 2]);
        changed = sum / (TW * th * 3) > 5;
        // Something changed in one part of the screen only, outside the grids that are known
        // (a container opened next to the bag): the grids are looked for again, a few times a
        // second at most (the game world moves all the time).
        if (!changed && now - memo.t >= 250) {
          const B = 20, bw = Math.ceil(TW / B), bh = Math.ceil(th / B), acc = new Float32Array(bw * bh), cnt = new Uint16Array(bw * bh);
          for (let y = 0; y < th; y++) for (let x = 0; x < TW; x++) { const i = (y * TW + x) * 4, b = ((y / B) | 0) * bw + ((x / B) | 0); acc[b] += Math.abs(small[i] - old[i]) + Math.abs(small[i + 1] - old[i + 1]) + Math.abs(small[i + 2] - old[i + 2]); cnt[b]++; }
          for (let b = 0; b < acc.length && !changed; b++) {
            if (acc[b] / (cnt[b] * 3) <= 9) continue;
            const cx = ((b % bw) + 0.5) * B / k, cy = (((b / bw) | 0) + 0.5) * B / k;
            if (!memo.panels.some(g => cx > g.x - g.p && cx < g.x + (g.cols + 1) * g.p && cy > g.clipY0 - g.p && cy < g.clipY1 + g.p)) changed = true;
          }
        }
        touched = memo.panels.map(g => {
          const x0 = Math.max(0, Math.floor(g.x * k)), x1 = Math.min(TW, Math.ceil((g.x + g.cols * g.p) * k)), y0 = Math.max(0, Math.floor(g.clipY0 * k)), y1 = Math.min(th, Math.ceil(g.clipY1 * k)); let m = 0;
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * TW + x) * 4; if (Math.abs(small[i] - old[i]) > 10 || Math.abs(small[i + 1] - old[i + 1]) > 10 || Math.abs(small[i + 2] - old[i + 2]) > 10) m++; }
          return m >= 2;
        });
        if (!changed && now - memo.t < 1100) { panels = memo.panels; parts = memo.parts; }
      }
    }
    const fresh = !panels; // the grids are looked for on the whole picture
    if (fresh) {
      pixels();
      panels = rescue(F, W0, H0, latticeIn(F, W0, H0, 4, null, 0).map(g => ({ x: g.x, y: g.y, p: g.p, cols: g.cols, rows: g.rows, clipY0: g.clipY0, clipY1: g.clipY1 })));
      // A grid that was known and whose lines are all still where they were stays as it was
      // known, whatever this look made of it: something drawn over the grid (a tooltip, this
      // app's own boxes) can throw the finder off by a few pixels, or hide the grid from it.
      // (Not after the whole screen changed: then it is another screen, and another grid.)
      if (memo && memo.parts && memo.w === W0 && memo.h === H0 && !changed) for (const o of memo.parts) {
        const g = o.g; if (!o.q || !holds(grip(F, W0, H0, g), o.q)) continue;
        const k = panels.findIndex(n => n.x < g.x + g.cols * g.p && g.x < n.x + n.cols * n.p && n.clipY0 < g.clipY1 && g.clipY0 < n.clipY1);
        if (k < 0) { panels.push(g); continue; }
        const n = panels[k], off = v => Math.abs(v / g.p - Math.round(v / g.p)) * g.p;
        // the same lattice (then the new look counts: it may show more of the grid), or one a few pixels off
        if (Math.abs(n.p - g.p) > g.p * 0.01 || off(n.x - g.x) > 2 || off(n.y - g.y) > 2) panels[k] = g;
      }
    } else if (touched.some(Boolean)) {
      // A grid that changed is looked for again inside its own panel: its rows may have
      // scrolled, a tooltip may have opened over it, or it is gone.
      pixels();
      panels = panels.map((g, i) => {
        if (!touched[i]) return g;
        // the lines are where they were: only what is in the cells changed
        if (parts[i] && holds(grip(F, W0, H0, g), parts[i].q)) return g;
        const m = g.p * 0.6, R = { x: Math.max(0, Math.round(g.x - m)), y: Math.max(0, Math.round(g.clipY0 - g.p * 1.2)) };
        R.w = Math.min(W0, Math.round(g.x + g.cols * g.p + m)) - R.x; R.h = Math.min(H0, Math.round(g.clipY1 + g.p * 1.2)) - R.y;
        const found = latticeIn(F, W0, H0, 4, R, g.p).filter(o => o.x < g.x + g.cols * g.p && g.x < o.x + o.cols * o.p).sort((a, b) => b.sure - a.sure)[0];
        if (!found) return null;
        return { x: found.x, y: found.y, p: found.p, cols: found.cols, rows: found.rows, clipY0: found.clipY0, clipY1: found.clipY1 };
      });
      if (panels.some(g => !g)) { panels = rescue(F, W0, H0, latticeIn(F, W0, H0, 4, null, 0).map(g => ({ x: g.x, y: g.y, p: g.p, cols: g.cols, rows: g.rows, clipY0: g.clipY0, clipY1: g.clipY1 }))); parts = null; memo.t = now; }
    }
    if (memo && (fresh || F)) {
      // The widest a grid was seen is remembered for 3 seconds. A column or a few rows under a
      // tooltip show no line at all and are left out for as long as the tooltip is there; a
      // container does not get smaller while it is open, so a grid found again on the same
      // lines (same cell size, lines on the same places) keeps the widest span and the
      // tallest window seen.
      // (Another screen, another container: nothing is carried over.)
      const spans = changed ? [] : (memo.spans || []).filter(o => now - o.t < 3000 && memo.w === W0 && memo.h === H0);
      for (const g of panels) {
        const x1 = g.x + g.cols * g.p;
        const o = spans.find(q => Math.abs(q.p - g.p) < g.p * 0.02 && q.x0 < x1 && g.x < q.x1 && Math.abs((g.x - q.x0) / g.p - Math.round((g.x - q.x0) / g.p)) < 0.1);
        if (!o) { spans.push({ x0: g.x, x1, y0: g.clipY0, y1: g.clipY1, p: g.p, t: now }); continue; }
        const left = Math.max(0, Math.round((g.x - o.x0) / g.p)), right = Math.max(0, Math.round((o.x1 - x1) / g.p));
        if (g.cols + left + right <= 14) { g.x -= left * g.p; g.cols += left + right; }
        // The window: the same while the container is open, whatever its rows do inside it.
        if (o.y0 < g.clipY0 - 2 || o.y1 > g.clipY1 + 2) {
          const c0 = Math.min(g.clipY0, o.y0), c1 = Math.max(g.clipY1, o.y1), jt = Math.floor((c0 - g.y) / g.p + 0.06), jb = Math.ceil((c1 - g.y) / g.p - 0.06) - 1;
          if (jb - jt + 1 <= 14) { g.y += jt * g.p; g.rows = jb - jt + 1; g.clipY0 = c0; g.clipY1 = c1; }
        }
        o.x0 = Math.min(o.x0, g.x); o.x1 = Math.max(o.x1, g.x + g.cols * g.p); o.y0 = Math.min(o.y0, g.clipY0); o.y1 = Math.max(o.y1, g.clipY1); o.p = g.p; o.t = now;
      }
      memo.spans = spans;
    }
    // Each grid keeps what was read in it. A grid found again on the same place keeps its
    // own object too, so nothing downstream sees a change where there is none.
    const olds = (memo && memo.parts) || [], mine = [];
    panels = panels.map((g, i) => {
      const old = parts ? parts[i] : olds.find(o => Math.abs(o.g.p - g.p) < g.p * 0.02 && o.g.x < g.x + g.cols * g.p && g.x < o.g.x + o.g.cols * o.g.p && o.g.clipY0 < g.clipY1 && g.clipY0 < o.g.clipY1);
      const part = { g, old: old || null, was: old ? olds.indexOf(old) : -1, hits: null, rejects: null, cache: old ? old.cache : {}, strip: null, q: null };
      if (old && !old.g.scrollDy && old.g.cols === g.cols && old.g.rows === g.rows && Math.abs(old.g.x - g.x) < 1.5 && Math.abs(old.g.y - g.y) < 1.5 && Math.abs(old.g.p - g.p) < g.p * 0.004
        && Math.abs(old.g.clipY0 - g.clipY0) < 2.5 && Math.abs(old.g.clipY1 - g.clipY1) < 2.5) part.g = old.g;
      mine.push(part); return part.g;
    });
    const hits = [], rejects = [];
    const hiNow = (root.RRIcons && root.RRIcons.hiLoaded) ? root.RRIcons.hiLoaded() : 0;
    mine.forEach((part, i) => {
      let g = part.g; const old = part.old;
      // Nothing changed in this grid: what was read in it last time still stands, unless full-res
      // icons finished loading since then or a previous read had rejects with zero hits.
      const hiChanged = old && old.hi !== hiNow;
      const retryRejects = old && old.hits && !old.hits.length && old.rejects && old.rejects.length > 0 && now - (old.scanT || 0) > 1500;
      if (old && old.g === g && old.hits && touched && part.was >= 0 && !touched[part.was] && !hiChanged && !retryRejects) { part.hits = old.hits; part.rejects = old.rejects; part.strip = old.strip; part.q = old.q; part.hi = old.hi; part.scanT = old.scanT; }
      else {
        pixels();
        part.hi = hiNow; part.scanT = now;
        // how well the grid's lines show now (the most ever seen counts: a tooltip hides some for a while)
        part.q = grip(F, W0, H0, g);
        if (old && old.q && old.g === g) part.q = { h: Math.max(part.q.h, old.q.h * 0.9), v: Math.max(part.q.v, old.q.v * 0.9) };
        // How far the rows moved since the last picture.
        part.strip = strip(F, W0, g, old && old.strip);
        if (old && old.strip && old.g.cols === g.cols && Math.abs(old.g.x - g.x) < 3) {
          const m = shift(old.strip, part.strip, g.p);
          if (m && m.sure && Math.abs(m.dy) >= 3) { if (g === old.g) g = Object.assign({}, g); g.scrollDy = m.dy; part.g = panels[i] = g; }
        }
        const pad = g.p * 0.1, cx = Math.max(0, Math.round(g.x - pad)), cy = Math.max(0, Math.round(Math.max(g.y, g.clipY0 - pad) - pad));
        const cw = Math.min(W0, Math.round(g.x + g.cols * g.p + pad)) - cx, ch = Math.min(H0, Math.round(Math.min(g.y + g.rows * g.p, g.clipY1 + pad) + pad)) - cy;
        const view = { width: cw, height: ch, data: F, stride: W0, x: cx, y: cy };
        const r = scan(view, { minScore: 0.7, grid: { x: g.x - cx, y: g.y - cy, p: g.p, cols: g.cols, rows: g.rows, clipY0: g.clipY0 - cy, clipY1: g.clipY1 - cy }, cache: memo ? part.cache : undefined });
        const inside = b => { const mx = b.x + b.w / 2, my = b.y + b.h / 2; return mx > g.x && mx < g.x + g.cols * g.p && my > Math.max(g.y, g.clipY0) && my < Math.min(g.y + g.rows * g.p, g.clipY1); };
        part.hits = []; part.rejects = [];
        for (const h of r.hits) {
          const box = { x: h.box.x + cx, y: h.box.y + cy, w: h.box.w, h: h.box.h }; if (!inside(box)) continue;
          const one = { ids: h.ids, score: h.score, box }; if (h.slot) { one.slot = { c0: h.slot.c0, r0: h.slot.r0, cw: h.slot.cw, ch: h.slot.ch, panel: i }; if (h.slot.odd) one.slot.odd = true; }
          part.hits.push(one);
        }
        for (const j of r.rejects || []) {
          const b = j.box, box = Array.isArray(b) ? { x: b[0] + cx, y: b[1] + cy, w: b[2], h: b[3] } : { x: b.x + cx, y: b.y + cy, w: b.w, h: b.h };
          if (!j.id || !inside(box)) continue;
          const one = { id: j.id, score: j.score, box }; if (j.slot) { one.slot = { c0: j.slot.c0, r0: j.slot.r0, cw: j.slot.cw, ch: j.slot.ch, panel: i }; if (j.slot.odd) one.slot.odd = true; }
          part.rejects.push(one);
        }
      }
      // A move is told once: the next picture starts from where this one is.
      if (part.g.scrollDy && old && old.g === part.g) { part.g = panels[i] = Object.assign({}, part.g); delete part.g.scrollDy; }
      for (const h of part.hits) { if (h.slot) h.slot.panel = i; hits.push(h); }
      for (const j of part.rejects) { if (j.slot) j.slot.panel = i; rejects.push(j); }
      part.old = null;
    });
    if (memo) {
      if (fresh) memo.t = now;
      memo.panels = panels; memo.parts = mine; memo.w = W0; memo.h = H0; memo.small = small; memo.found = hits.length > 0;
    }
    return { panels, hits, rejects };
  }
  root.RRGrid = { lattice, lines, peaks, pitch, pitches, chains, read, debug(list) { DBG = list || null; } };
  if (typeof module !== 'undefined') module.exports = root.RRGrid;
})(typeof self !== 'undefined' ? self : globalThis);
