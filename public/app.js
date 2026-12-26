'use strict';
/* LOOTFENCE — frontend. Vanilla JS SPA + SSE. */

const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const state = {
  user: null, players: null, status: null, reviews: null,
  squads: [], feed: [], run: null, runsDone: [], gameLive: false,
  ccuRange: '24h', es: null,
  items: null, itemMap: {}, errors: null, reports: null, gd: null,
  timers: [], profile: null,
  myServer: JSON.parse(localStorage.getItem('lf_myserver') || 'null'),
  alerts: JSON.parse(localStorage.getItem('lf_alerts') || '{}'),
  colHave: JSON.parse(localStorage.getItem('lf_col') || '{}'),
  haul: JSON.parse(localStorage.getItem('lf_haul') || '[]'),
  vaultTab: 'items', vaultGroup: 'all', vaultQ: '', vaultRarity: 'all',
  toolTab: 'haul', plan: 'free', license: null, xp: null
};
const isPro = () => state.plan === 'pro';
const proLock = () => isPro() ? '' : '<i class="pro-tag inline">PRO</i>';

/* Community lives on the central hub — crews, sign-in and identity are global.
   Everything else (license, timers, scan, vault) stays on the local install. */
const HUB = 'https://api.lootfence.com';
const isHub = (p, opt) => {
  const base = p.split('?')[0];
  if (/^\/api\/(squads|me|leaderboard|crew)/.test(base)) return true;
  if (base === '/api/reports' && (p.includes('hub=1') || (opt && opt.method === 'POST'))) return true;
  return (base === '/api/profile' || base === '/api/stats/report') && opt && opt.method === 'POST';
};
const api = (p, opt) => {
  const hub = isHub(p, opt);
  return fetch(hub ? HUB + p : p, hub ? { credentials: 'include', ...opt } : opt).then(r => r.json()).catch(() => ({}));
};
const steamHref = () => `${HUB}/auth/steam?return=${encodeURIComponent(location.origin)}`;
const logoutHref = () => `${HUB}/auth/logout?return=${encodeURIComponent(location.origin + '/')}`;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const fmt = n => n == null ? '—' : Number(n).toLocaleString('en-US');
const usd = n => n == null ? '—' : '$' + Number(n).toLocaleString('en-US');
const ago = t => { const d = (Date.now() - t) / 1e3; if (d < 60) return 'just now'; if (d < 3600) return `${d/60|0}m ago`; if (d < 86400) return `${d/3600|0}h ago`; return `${d/86400|0}d ago`; };
const hhmmss = s => { s|=0; const h=s/3600|0,m=s%3600/60|0,x=s%60; return (h?h+'h ':'')+String(m).padStart(2,'0')+'m '+String(x).padStart(2,'0')+'s'; };
const shortT = s => s >= 3600 ? `${s/3600|0}h ${s%3600/60|0}m` : s >= 60 ? `${s/60|0}m ${s%60|0}s` : `${s|0}s`;
const clock = ts => new Date(ts).toLocaleTimeString('en-GB');
const ic = n => `<svg><use href="#i-${n}"/></svg>`;
const RARITY_C = { Common:'#9aa3b2', Uncommon:'#5dd39e', Epic:'#b07dff', Legendary:'#ffc44d', Exotic:'#ff3b47' };
const iconImg = (code, size = 34) => code
  ? `<img class="iicon" src="/icons/${esc(code)}.webp" width="${size}" height="${size}" loading="lazy" alt="" onerror="this.style.visibility='hidden'">`
  : `<span class="iicon noicon" style="width:${size}px;height:${size}px"></span>`;

function toast(msg, cls='ok') {
  const el = document.createElement('div');
  el.className = 'toast ' + cls; el.textContent = msg;
  $('#toasts').appendChild(el);
  setTimeout(() => { el.style.opacity = '0'; el.style.transition = 'opacity .4s'; setTimeout(() => el.remove(), 400); }, 3200);
}
/* ================= sounds — tiny synth, one signature per event ================= */
let AC = null;
function sfx(kind) {
  try {
    AC = AC || new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === 'suspended') AC.resume();
    const ctx = AC, t0 = ctx.currentTime;
    const SCORES = {
      done:    { w: 'sine',     vol: .12, notes: [[659, 0, .22], [880, .14, .22], [1319, .28, .34]] },        // timer finished — rising chime
      badge:   { w: 'triangle', vol: .10, notes: [[523, 0, .14], [659, .11, .14], [784, .22, .14], [1047, .33, .4]] }, // fanfare arpeggio
      levelup: { w: 'sawtooth', vol: .07, notes: [[392, 0, .12], [523, .1, .12], [659, .2, .12], [784, .3, .28]] },
      warn:    { w: 'square',   vol: .06, notes: [[233, 0, .2], [196, .24, .3]] },                            // low two-tone — status flips
      blip:    { w: 'sine',     vol: .05, notes: [[1175, 0, .09]] },                                          // scan hint ping
      tick:    { w: 'triangle', vol: .04, notes: [[880, 0, .06]] },                                           // role change
      start:   { w: 'triangle', vol: .08, notes: [[440, 0, .12], [554, .12, .12], [659, .24, .2]] },          // run started
      error:   { w: 'sawtooth', vol: .05, notes: [[185, 0, .14], [147, .15, .22]] },
      swoosh:  { w: 'sine',     vol: .04, notes: [[190, 0, .2], [340, .1, .22], [520, .2, .18]] },                // report card slides in
      stamp:   { w: 'triangle', vol: .08, notes: [[95, 0, .14], [142, .03, .1]] },                                 // verdict stamp lands
      comm:    { w: 'triangle', vol: .05, notes: [[880, 0, .07], [1175, .07, .1]] },                               // commendation chip pops
    };
    const s = SCORES[kind] || SCORES.tick;
    for (const [f, dt, dur] of s.notes) {
      const o = ctx.createOscillator(), g = ctx.createGain();
      o.connect(g); g.connect(ctx.destination);
      o.frequency.value = f; o.type = s.w;
      g.gain.setValueAtTime(s.vol, t0 + dt);
      g.gain.exponentialRampToValueAtTime(.001, t0 + dt + dur);
      o.start(t0 + dt); o.stop(t0 + dt + dur + .02);
    }
  } catch {}
}
const beep = () => sfx('done');

/* ================= router ================= */
const routes = ['city', 'crews', 'vault', 'tools', 'wire', 'rank', 'stats', 'profile'];
const RENDER = { city: renderCity, crews: renderCrews, vault: renderVault, tools: renderTools, wire: renderWire, rank: renderGlobalRank, stats: renderStats, profile: renderProfilePage };
function route() {
  let r = (location.hash.replace('#/', '') || 'city').split('?')[0];
  if (r === 'run') r = 'city'; // merged: the run lives on the city page now
  const name = routes.includes(r) ? r : 'city';
  document.body.dataset.view = name;
  $$('.nav-links a').forEach(a => a.classList.toggle('active', a.dataset.route === name));
  $$('.view').forEach(v => v.classList.remove('on'));
  $('#view-' + name).classList.add('on');
  RENDER[name]();
}
window.addEventListener('hashchange', route);

/* ================= topbar ================= */
// bootstrap the header independently of any view — if a view render stalls,
// the header still fills. Retries every minute as a natural refresh too.
async function bootstrapTopbar() {
  const [pl, st] = await Promise.all([api('/api/players'), api('/api/status')]);
  if (pl.count != null) state.players = pl.count;
  if (st.status) state.status = st;
  tickTopbar();
}
function tickTopbar() {
  $('#tb-players').textContent = fmt(state.players);
  if (state.status) {
    const st = $('#tb-status');
    st.textContent = (state.status.status?.label || 'Unknown').toUpperCase();
    st.className = 'pill ' + (state.status.status?.cls === 'ok' ? 'ok' : 'warn');
    for (const [key, el] of [['eu', '#tb-wipe-eu'], ['us', '#tb-wipe-us']]) {
      const ts = state.status.nextWipe?.[key];
      if (ts) {
        const left = new Date(ts) - Date.now();
        $(el).textContent = left > 0 ? 'T-' + shortT(left / 1e3) : 'wiping…';
      } else $(el).textContent = '—';
    }
  }
  const g = $('#tb-game');
  if (state.gameLive) { g.textContent = 'LIVE'; g.className = 'pill live'; }
  else { g.textContent = 'OFFLINE'; g.className = 'pill dim'; }
  if (!state.status) { const st = $('#tb-status'); st.textContent = '…'; st.className = 'pill dim'; }
}
setInterval(tickTopbar, 1000);

/* ================= SSE ================= */
function connectStream() {
  if (state.es) state.es.close();
  const es = state.es = new EventSource('/api/stream');
  es.addEventListener('init', e => {
    const d = JSON.parse(e.data);
    state.feed = d.feed || []; state.run = d.run; state.gameLive = d.gameLive;
    tickTopbar();
    if (location.hash.includes('city') || !location.hash) renderCity();
  });
  es.addEventListener('live', e => {
    const ev = JSON.parse(e.data);
    state.feed.unshift(ev); if (state.feed.length > 300) state.feed.pop();
    applyEventToRun(ev);
    pushFeedEl(ev);
    if (ev.type === 'scan_hint') { sfx('blip'); toast(`🔍 ${ev.text}`); }
    if (ev.type === 'badge') { sfx('badge'); toast(`🏅 ${ev.text}`); state.xp = null; renderRank(); }
    if (ev.type === 'role') { sfx(ev.init ? 'start' : 'tick'); renderRank(); }
    if (ev.type === 'role' || ev.type === 'state' || ev.type === 'run' || ev.type === 'shard') updateRunCard();
  });
  es.addEventListener('players', e => { state.players = JSON.parse(e.data).count; tickTopbar(); });
  es.addEventListener('game', e => { state.gameLive = !!JSON.parse(e.data).live; tickTopbar(); updateRunCard(); });
  es.addEventListener('live', e => { if (!state.gameLive) { state.gameLive = true; tickTopbar(); } });
  es.addEventListener('squads', e => {
    state.squads = markMine(JSON.parse(e.data));
    if ($('#view-crews').classList.contains('on')) renderSquadGrid();
  });
  es.addEventListener('timers', e => {
    const next = JSON.parse(e.data);
    const fresh = next.filter(t => t.auto && !state.timers.some(o => o.id === t.id));
    state.timers = next; renderTimerList();
    fresh.forEach(t => toast(`⏱ Auto-timer: ${t.label}`));
  });
  es.addEventListener('timer-done', e => {
    const t = JSON.parse(e.data);
    beep(); toast(`⏰ ${t.label} — done`, 'ok');
    notify('Timer done', t.label, 'timers');
  });
  es.addEventListener('status', e => {
    const d = JSON.parse(e.data);
    sfx('warn');
    toast(`Server status: ${d.from} → ${d.to}`, d.to === 'online' ? 'ok' : 'err');
    notify('Server status changed', `${d.from} → ${d.to}`, 'status');
    api('/api/status').then(st => { state.status = st.status ? st : state.status; tickTopbar(); });
  });
  es.addEventListener('run_end', e => {
    const d = JSON.parse(e.data);
    state.xp = null; renderRank(); updateRunCard();
    lastStatsPush = 0; setTimeout(reportStats, 2500); // fresh stats → the board
    setTimeout(() => reportModal(d), 900);
  });
  es.addEventListener('reports', e => { state.reports = JSON.parse(e.data); });
  es.addEventListener('announce', e => {
    const d = JSON.parse(e.data);
    sfx('warn'); toast(`📢 ${d.text}`, 'ok');
    notify('LOOTFENCE', d.text);
  });
  es.addEventListener('config', e => { applyConfig(JSON.parse(e.data)); });
}
// admin broadcast banner — /api/config feeds it at boot, 'config' SSE live-updates it
function applyConfig(c) {
  let el = $('#admin-banner');
  if (c && (c.banner || c.maintenance)) {
    if (!el) {
      el = document.createElement('div'); el.id = 'admin-banner';
      document.body.prepend(el);
    }
    el.innerHTML = `<span>${c.maintenance ? '🔧 MAINTENANCE — ' : '📢 '}${esc(c.banner || 'The admin is working on LOOTFENCE — some features may pause.')}</span>`;
    document.body.classList.add('has-banner');
  } else if (el) { el.remove(); document.body.classList.remove('has-banner'); }
  let up = $('#update-chip');
  if (c && c.update) {
    if (!up) { up = document.createElement('a'); up.id = 'update-chip'; up.target = '_blank'; up.rel = 'noopener'; document.body.appendChild(up); }
    up.href = c.update.url;
    up.textContent = `⬆ ${c.update.version} available`;
  } else if (up) up.remove();
}

/* ================= run report card + profile ================= */
const OUTCOME_META = {
  escaped:  ['CLEAN GETAWAY', 'var(--green)', 'You made it out.'],
  arrested: ['ARRESTED', 'var(--red)', 'The bay kept its cut — in years.'],
  'left the bay': ['LEFT THE BAY', 'var(--cyan)', 'Session over — loot is safe.'],
  downed:   ['KILLED ON DUTY', 'var(--red)', 'Downed while carrying the badge — shift over.'],
  offline:  ['WENT DARK', 'var(--txt-dim)', 'Signal lost — game closed or crashed.'],
  wiped:    ['WIPED OUT', 'var(--red)', 'They carried you out.']
};
// number count-up with a subtle tick trail — odometer feel
function countUp(el, to, ms, { prefix = '', suffix = '', ticks = true } = {}) {
  const t0 = performance.now();
  let lastTick = 0;
  (function step(t) {
    const k = Math.min(1, (t - t0) / ms), ease = 1 - Math.pow(1 - k, 3);
    el.textContent = prefix + Math.round(to * ease).toLocaleString() + suffix;
    if (ticks && t - lastTick > 110 && k < 1) { lastTick = t; sfx('tick'); }
    if (k < 1) requestAnimationFrame(step);
  })(t0);
}
// activity chart — events over the run, bars colored by the role in effect then
function runChart(r) {
  const feed = (state.feed || []).slice().sort((a, b) => a.t - b.t);
  const t0 = r.startTs, t1 = Math.max(r.endTs || 0, t0 + (r.duration || 1) * 1000);
  const N = 36, W = 520, H = 92, PH = 5;
  const act = new Array(N).fill(0), rl = new Array(N).fill(null);
  let cur = r.role || 'citizen';
  for (const ev of feed) {
    if (ev.t < t0 || ev.t > t1) continue;
    if (ev.type === 'role' && ev.role) cur = ev.role;
    const i = Math.min(N - 1, Math.max(0, Math.floor((ev.t - t0) / (t1 - t0) * N)));
    rl[i] = cur;
    if (ev.type === 'item' || (ev.type === 'target' && LOOT_RE2.test(ev.target || ''))) act[i]++;
  }
  for (let i = 0; i < N; i++) if (!rl[i]) rl[i] = i ? rl[i - 1] : cur;
  const mx = Math.max(1, ...act);
  const RC = { robber: '#ff3b47', cop: '#7da4ff', citizen: '#5dd39e', prisoner: '#ffc44d' };
  const bw = W / N;
  let bars = '', ph = '';
  for (let i = 0; i < N; i++) {
    const c = RC[rl[i]] || '#8b93a7';
    const h = Math.max(2, act[i] / mx * (H - 22));
    bars += `<rect x="${(i * bw + 1).toFixed(1)}" y="${(H - PH - 8 - h).toFixed(1)}" width="${(bw - 2).toFixed(1)}" height="${h.toFixed(1)}" rx="1.5" fill="${c}" opacity="${act[i] ? .9 : .16}"/>`;
    ph += `<rect x="${(i * bw).toFixed(1)}" y="${H - PH}" width="${bw.toFixed(1)}" height="${PH}" fill="${c}" opacity=".5"/>`;
  }
  const legend = [['robber', '#ff3b47'], ['cop', '#7da4ff'], ['citizen', '#5dd39e'], ['other', '#8b93a7']]
    .map(([l, c]) => `<span class="rc-lg"><i style="background:${c}"></i>${l}</span>`).join('');
  return `<div class="rc-chart"><div class="rc-chart-h"><span>ACTIVITY</span><span class="rc-lgs">${legend}</span></div>
    <svg viewBox="0 0 ${W} ${H}" class="rc-svg" preserveAspectRatio="none">${bars}${ph}</svg>
    <div class="rc-axis"><span>${new Date(t0).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
    <span>${new Date(t1).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span></div></div>`;
}
const LOOT_RE2 = /loot|cash|safe|dumpster|container|jewelry|alcohol|shelving|laptop|shippingbox|trunk|vase|glass|cargo_bush/i; // mirror server LOOT_RE

function reportModal(d) {
  const r = d.rec || {}, x = d.xp || {};
  const [title, color, sub] = OUTCOME_META[r.outcome] || ['RUN OVER', 'var(--txt)', ''];
  const frac = x.nextAt ? Math.max(0, Math.min(1, (x.xp - x.base) / (x.nextAt - x.base))) : 1;
  const gain = r.xpGain || 0;
  // xp breakdown — mirrors the server's gain formula
  const parts = [['base', 100, 'var(--gold)'], ['loot', (r.loot || 0) * 10, 'var(--cyan)'], ['items', (r.items || 0) * 5, 'var(--purple)']]
    .filter(p => p[1] > 0);
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-bg"><div class="modal report-modal rpt">
      <div class="rep-hero" style="--oc:${color}">
        <div class="rep-stamp"><span>${title}</span></div>
        <div class="rep-s">${sub}</div>
        <div class="rep-dur">${ic('clock')} ${hhmmss(r.duration || 0)} in the bay</div>
        <svg id="m-close"><use href="#i-close"/></svg>
      </div>
      ${r.leveledUp ? `<div class="rep-rankup">${ic('bolt')} RANK UP — ${esc(r.rankBefore || '')} → <b>${esc(x.rank || r.rank || '')}</b></div>` : ''}
      <div class="rep-xp">
        <div class="rep-xp-top"><b id="rxn">+0 XP</b><span>${esc(x.rank || '')} — LV ${x.level ?? ''}</span></div>
        <div class="rank-track"><i id="rxbar" style="width:0%"></i></div>
        <div class="rep-xp-foot">${x.nextAt ? `${x.nextAt - x.xp} XP to next rank` : 'Max rank'}</div>
        <div class="xp-split">${parts.map(([l, v, c]) =>
          `<div class="xp-seg" style="--w:${gain ? (v / gain * 100) : 0}%;--c:${c}"><i></i><span>${l} +${v}</span></div>`).join('')}</div>
      </div>
      <div class="rep-stats page rpt-stats">
        <div style="--d:.1s"><b data-cu="${r.loot || 0}">0</b><span>loot nodes</span></div>
        <div style="--d:.2s"><b data-cu="${r.items || 0}">0</b><span>items</span></div>
        <div style="--d:.3s"><b data-cu="${r.knockouts || 0}">0</b><span>downs</span></div>
        <div style="--d:.4s"><b>${hhmmss(r.hotS || 0)}</b><span>hot</span></div>
        <div style="--d:.5s"><b>${hhmmss(r.cleanS || 0)}</b><span>clean</span></div>
      </div>
      ${runChart(r)}
      ${(r.commends && r.commends.length) ? `<div class="rep-comms">${r.commends.map((c, i) =>
        `<i class="rc-comm" style="--d:${.8 + i * .14}s">${esc(c)}</i>`).join('')}</div>` : ''}
      ${(r.newBadges && r.newBadges.length) ? `<div class="rep-badges">${r.newBadges.map((b, i) =>
        `<div class="rep-badge" style="--d:${1.2 + i * .18}s"><b>🏅 ${esc(b.name)}</b><span>${esc(b.desc)}</span></div>`).join('')}</div>` : ''}
      <div class="rep-role">${esc((r.role || '').toUpperCase())} · ${r.commends?.length || 0} commendations</div>
    </div></div>`;
  const close = () => root.innerHTML = '';
  $('#m-close').onclick = close;
  root.querySelector('.modal-bg').onclick = e => { if (e.target.classList.contains('modal-bg')) close(); };

  // — sound choreography + animations —
  sfx('swoosh');
  setTimeout(() => sfx('stamp'), 340);                                    // verdict lands
  setTimeout(() => {                                                     // xp odometer
    const n = $('#rxn'); if (n) countUp(n, gain, 1100, { prefix: '+' , suffix: ' XP'});
    const bar = $('#rxbar'); if (bar) requestAnimationFrame(() => bar.style.width = (frac * 100) + '%');
  }, 420);
  $$('.rpt-stats b[data-cu]').forEach((el, i) =>                          // stat tiles count up
    setTimeout(() => countUp(el, +el.dataset.cu, 700, { ticks: false }), 550 + i * 110));
  (r.commends || []).forEach((c, i) =>                                    // chip chimes, capped
    i < 6 && setTimeout(() => sfx('comm'), 800 + i * 140));
  if (r.leveledUp) setTimeout(() => sfx('levelup'), 1500);                // fanfare after the odometer
}

async function renderProfilePage() {
  const v = $('#view-profile');
  const [xj, rj, lic] = await Promise.all([api('/api/xp'), api('/api/run'), api('/api/license')]);
  const u = state.user || {};
  const p = state.profile || {};
  const frac = xj.nextAt ? (xj.xp - xj.base) / (xj.nextAt - xj.base) : 1;
  const badgeEarned = (xj.badges || []).filter(b => b.earned).length;
  v.innerHTML = `
    <div class="view-head"><h2>PROFILE</h2><span class="sub">Your record — rank, badges, every run on file</span></div>

    <div class="card prof-hero">
      <div class="prof-id">
        <div class="prof-avw">
          ${u.avatar ? `<img class="prof-av" src="${esc(u.avatar)}">` : `<div class="prof-av ph">${ic('mask')}</div>`}
          <span class="prof-lv">LV ${xj.level}</span>
        </div>
        <div class="prof-id-t">
          <div class="prof-name">${esc(u.name || 'Unknown runner')}</div>
          <div class="prof-chips">
            <span class="pchip">${u.steamid ? 'steam ' + u.steamid : 'not signed in'}</span>
            <span class="pchip ${lic.plan === 'pro' ? 'gold' : ''}">${(lic.plan || 'free').toUpperCase()}</span>
            <span class="pchip ref" id="prof-ref" title="click to copy">ref ${esc(lic.refCode || '—')}</span>
            ${lic.refUsed ? `<span class="pchip">used ${esc(lic.refUsed)}</span>` : ''}
          </div>
          <div class="prof-actions">
            ${state.user ? `<button class="btn small" id="prof-rename">${ic('tool')} Rename</button><a class="btn small ghost" href="${logoutHref()}">${ic('door')} Sign out</a>` : `<a class="btn small" href="${steamHref()}">${ic('steam')} Steam login — imports your name &amp; avatar</a>`}
          </div>
        </div>
      </div>
      <div class="prof-rank">
        <div class="prof-rank-top"><span class="rank-name">${xj.rank}</span><span class="rank-xp">${xj.xp} XP</span></div>
        <div class="rank-track big"><i style="width:${Math.min(100, frac * 100)}%"></i></div>
        <div class="rep-xp-foot">${xj.nextAt ? `${xj.nextAt - xj.xp} XP to next rank` : 'Max rank — Legend of the Bay'}</div>
      </div>
    </div>

    <div class="rep-stats page">
      <div><b>${xj.stats.runs}</b><span>runs</span></div>
      <div><b>${xj.stats.loot}</b><span>loot nodes</span></div>
      <div><b>${xj.stats.items}</b><span>items</span></div>
      <div><b>${xj.stats.knockouts}</b><span>downs</span></div>
      <div><b>${badgeEarned}/${(xj.badges || []).length}</b><span>badges</span></div>
    </div>

    ${rj.bests && rj.bests.totalRuns ? `<div class="card"><h3>PERSONAL BESTS</h3>
      <div class="rep-stats page">
        <div><b>${hhmmss(rj.bests.longest)}</b><span>longest run</span></div>
        <div><b>${rj.bests.mostLoot}</b><span>best haul</span></div>
        <div><b>${rj.bests.mostItems}</b><span>most items</span></div>
        <div><b>×${rj.bests.bestStreak}</b><span>best escape streak</span></div>
      </div></div>` : ''}

    ${(p.jailYears != null || p.clan || p.realm) ? `<div class="card"><h3>FROM THE SAVE FILE</h3>
      <div class="prof-save">
        ${p.jailYears != null ? `<div><b>${p.jailYears}</b><span>jail years</span></div>` : ''}
        ${p.clan ? `<div><b>${esc(p.clan)}</b><span>clan tag</span></div>` : ''}
        ${p.realm ? `<div><b>${esc(p.realm)}</b><span>last realm</span></div>` : ''}
        ${p.accountAge ? `<div><b>${new Date(p.accountAge * 1000).toLocaleDateString()}</b><span>account made</span></div>` : ''}
        ${p.inParty != null ? `<div><b>${p.inParty ? 'yes' : 'no'}</b><span>was in party</span></div>` : ''}
      </div></div>` : ''}

    <div class="card"><h3>BADGES <span class="dim">${badgeEarned}/${(xj.badges || []).length} earned</span></h3>
      <div class="badge-grid">${(xj.badges || []).slice().sort((a, b) => (b.earned ? 1 : 0) - (a.earned ? 1 : 0)).map(b =>
        `<div class="pbdg ${b.earned ? 'on' : ''}" title="${esc(b.desc)}"><b>${esc(b.name)}</b><span>${b.earned ? esc(b.desc) : 'locked'}</span></div>`).join('')}</div></div>

    <div class="card"><h3>RUN HISTORY <span class="dim">${(rj.history || []).length} on record</span></h3>
      <div class="run-list">${(rj.history || []).slice(0, 30).map(r => {
        const [t, c] = OUTCOME_META[r.outcome] ? [OUTCOME_META[r.outcome][0], OUTCOME_META[r.outcome][1]] : ['RUN', 'var(--txt-dim)'];
        return `<div class="run-row"><b style="color:${c}">${t}</b><span>${new Date(r.startTs).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
          <span>${hhmmss(r.duration)}</span><span>${r.loot} loot · ${r.items} items · ${r.knockouts} downs</span><b>${r.xpGain != null ? '+' + r.xpGain + ' XP' : ''}</b></div>`;
      }).join('') || '<div class="empty">No runs yet — go touch the city.</div>'}</div></div>`;

  const ref = $('#prof-ref');
  if (ref) ref.onclick = () => { navigator.clipboard?.writeText(lic.refCode || ''); toast('Referral code copied'); };
  const rn = $('#prof-rename');
  if (rn) rn.onclick = () => {
    const name = prompt('New display name (max 24 chars):', u.name || '');
    if (!name || !name.trim()) return;
    api('/api/profile', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: name.trim() }) })
      .then(d => { if (d.user) { state.user = d.user; const cn = $('#chip-name'); if (cn) cn.textContent = d.user.name; toast('Name updated'); renderProfilePage(); } else toast(d.error || 'Failed', 'err'); });
  };
}

/* ================= global rank ================= */
let lastStatsPush = 0;
async function reportStats() {
  if (!state.user || Date.now() - lastStatsPush < 3 * 60e3) return;
  lastStatsPush = Date.now();
  const x = await api('/api/xp');
  if (!x || x.xp == null) return;
  api('/api/stats/report', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
    xp: x.xp, runs: x.stats?.runs || 0, loot: x.stats?.loot || 0, items: x.stats?.items || 0,
    downs: x.stats?.knockouts || 0, badges: (x.badges || []).filter(b => b.earned).length
  }) });
}

const POS_MEDAL = ['🥇', '🥈', '🥉'];
async function renderGlobalRank() {
  const v = $('#view-rank');
  v.innerHTML = `<div class="view-head"><h2>GLOBAL RANK</h2><span class="sub">Every signed-in runner, one board — top 100 by XP</span></div>
    <div class="card"><div class="empty">Loading the board…</div></div>`;
  const d = await api('/api/leaderboard');
  if (!d.ok) { v.innerHTML = `<div class="view-head"><h2>GLOBAL RANK</h2></div><div class="card"><div class="empty">The board is unreachable right now — the hub may be down.</div></div>`; return; }
  const row = e => `<div class="lb-row ${state.user && e.steamid === state.user.steamid ? 'me' : ''}">
    <span class="lb-pos">${POS_MEDAL[e.pos - 1] || '#' + e.pos}</span>
    ${e.avatar ? `<img class="lb-av" src="${esc(e.avatar)}">` : `<span class="lb-av ph">${ic('mask')}</span>`}
    <span class="lb-name">${esc(e.name)}${state.user && e.steamid === state.user.steamid ? ' <em>— you</em>' : ''}</span>
    <span class="lb-rank">${esc(e.rank || 'Runner')}</span>
    <b class="lb-xp">${e.xp.toLocaleString()} XP</b>
    <span class="lb-sub">${e.runs} runs · ${e.loot} loot · ${e.downs} downs</span>
  </div>`;
  v.innerHTML = `<div class="view-head"><h2>GLOBAL RANK</h2><span class="sub">${d.total} runners on the board${state.user ? ' · updated as you play' : ''}</span></div>
    ${d.me ? `<div class="card lb-mine"><div class="lb-mine-t">YOUR POSITION</div>${row(d.me)}</div>` : `<div class="card"><div class="empty">${state.user ? 'Play a run and your stats hit the board automatically.' : 'Sign in through Steam (Profile tab) to appear on the board.'}</div></div>`}
    <div class="card"><h3>TOP RUNNERS</h3><div class="lb-list">${d.board.map(row).join('') || '<div class="empty">No runners yet — be the first on the board.</div>'}</div></div>`;
}

/* ================= stats ================= */
let statsRange = 'all';
const RC = { robber: '#ff3b47', cop: '#7da4ff', citizen: '#5dd39e', prisoner: '#ffc44d' };
const OC_C = { escaped: 'var(--green)', 'left the bay': 'var(--cyan)', arrested: 'var(--gold)', downed: 'var(--red)', wiped: 'var(--red)', offline: 'var(--txt-dim)' };
const fmtH = s => { s |= 0; const h = s / 3600 | 0, m = s % 3600 / 60 | 0; return h ? h + 'h ' + String(m).padStart(2, '0') + 'm' : m + 'm ' + (s % 60) + 's'; };
async function renderStats() {
  const v = $('#view-stats');
  const ranges = [['1', 'TODAY'], ['7', '7 DAYS'], ['all', 'ALL TIME']];
  v.innerHTML = `<div class="view-head"><h2>STATS</h2>
    <div class="seg">${ranges.map(([k, l]) => `<button data-r="${k}" class="${statsRange === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="card"><div class="empty">Counting bodies…</div></div>`;
  v.querySelectorAll('.seg a').forEach(a => a.onclick = () => { statsRange = a.dataset.r; renderStats(); });
  const d = await api('/api/stats?days=' + statsRange);
  if (!d || !d.totals) { v.innerHTML += `<div class="card"><div class="empty">Stats feed unreachable.</div></div>`; return; }
  const t = d.totals;
  const rate = t.rate == null ? null : t.rate;
  const rC = rate == null ? 'var(--txt-dim)' : rate >= 50 ? 'var(--green)' : 'var(--red)';
  // survival donut — ring gauge
  const R2 = 52, CIRC = 2 * Math.PI * R2;
  const donut = `<svg viewBox="0 0 120 120" class="st-donut">
    <circle cx="60" cy="60" r="${R2}" fill="none" stroke="rgba(255,255,255,.07)" stroke-width="11"/>
    <circle cx="60" cy="60" r="${R2}" fill="none" stroke="${rC}" stroke-width="11" stroke-linecap="round"
      stroke-dasharray="${rate == null ? 0 : CIRC * rate / 100} ${CIRC}" transform="rotate(-90 60 60)"/>
    <text x="60" y="57" text-anchor="middle" class="st-donut-p" fill="${rC}">${rate == null ? '—' : rate + '%'}</text>
    <text x="60" y="76" text-anchor="middle" class="st-donut-l">SURVIVAL RATE</text></svg>`;
  const ocSplit = [['escaped', t.survived, 'survived'], ['arrested', t.arrested, 'busted'], ['wiped', t.died, 'died'], ['offline', t.other, 'dark']]
    .filter(x => x[1] > 0).map(([o, n, l]) => `<span><i class="st-dot" style="background:${OC_C[o]}"></i>${n} ${l}</span>`).join('');
  const stat = (lbl, val, foot) => `<div class="card st-card"><div class="st-lbl">${lbl}</div><div class="st-val">${val}</div><div class="st-foot">${foot}</div></div>`;
  // where the time went — stacked role bar + rows
  const roles = Object.entries(d.roleMs || {}).sort((a, b) => b[1] - a[1]);
  const roleTot = roles.reduce((a, [, ms]) => a + ms, 0);
  const roleColor = r => RC[r] || '#8b93a7';
  const roleBar = roleTot ? `<div class="st-tbar">${roles.map(([r, ms]) => `<i style="width:${(100 * ms / roleTot).toFixed(2)}%;background:${roleColor(r)}" title="${esc(r)}"></i>`).join('')}</div>` : '';
  const roleRows = roles.length ? roles.map(([r, ms]) => `
    <div class="st-rrow"><i class="st-dot" style="background:${roleColor(r)}"></i><span class="st-rname">${esc(r)}</span>
      <span class="st-rtime">${fmtH(ms / 1e3)}</span><span class="st-rpct">${Math.round(100 * ms / roleTot)}%</span></div>`).join('')
    : '<div class="empty">No role time recorded yet.</div>';
  // last 7 days — stacked columns by role time (fall back to outcome buckets)
  const mx7 = Math.max(1, ...d.last7.map(x => x.sec));
  const dayBars = d.last7.map(x => {
    const rm = Object.entries(x.roleMs || {}).filter(([, ms]) => ms > 0).sort((a, b) => b[1] - a[1]);
    const h = Math.round(x.sec / mx7 * 100);
    let segs;
    if (rm.length) {
      const rmTot = rm.reduce((a, [, m]) => a + m, 0);
      segs = rm.map(([r, m]) => `<i style="height:${(100 * m / rmTot).toFixed(1)}%;background:${roleColor(r)}"></i>`).join('');
    } else segs = `<i style="height:100%;background:var(--txt-dim);opacity:.5"></i>`;
    const lbl = new Date(x.day + 'T12:00:00').toLocaleDateString([], { weekday: 'short' });
    return `<div class="st-col" title="${x.day}: ${x.runs} run${x.runs === 1 ? '' : 's'} · ${fmtH(x.sec)}">
      <div class="st-col-track"><div class="st-col-fill" style="height:${Math.max(x.sec ? 6 : 0, h)}%">${segs}</div></div>
      <span class="st-col-l">${lbl.toUpperCase()}</span></div>`;
  }).join('');
  // recent runs strip — one column per run, height ∝ duration, color by outcome
  const rec = (d.recent || []).slice(0, 36).reverse();
  const mxD = Math.max(1, ...rec.map(r => r.duration || 0));
  const strip = rec.length ? rec.map(r => {
    const [t2, c] = OUTCOME_META[r.outcome] ? [OUTCOME_META[r.outcome][0], OC_C[r.outcome]] : ['RUN', 'var(--txt-dim)'];
    return `<i style="height:${Math.max(6, Math.round((r.duration || 0) / mxD * 100))}%;background:${c || 'var(--txt-dim)'}"
      title="${t2} · ${hhmmss(r.duration || 0)} · ${new Date(r.ts).toLocaleDateString()}"></i>`;
  }).join('') : '<div class="empty">No runs in this range.</div>';
  // run history rows
  const hist = (d.recent || []).slice(0, 20).map(r => {
    const [t2, c] = OUTCOME_META[r.outcome] ? [OUTCOME_META[r.outcome][0], OUTCOME_META[r.outcome][1]] : ['RUN OVER', 'var(--txt-dim)'];
    return `<div class="st-hrow"><span class="oc" style="color:${c}">${esc(r.outcome || '—')}</span>
      <span class="st-hdate">${new Date(r.ts).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</span>
      <span class="st-hdur">${hhmmss(r.duration || 0)}</span>
      ${r.role ? `<span class="pill dim">${esc(r.role)}</span>` : ''}
      ${r.xpGain ? `<span class="st-hxp">+${r.xpGain} XP</span>` : ''}</div>`;
  }).join('');
  v.innerHTML = `<div class="view-head"><h2>STATS</h2>
      <div class="seg">${ranges.map(([k, l]) => `<button data-r="${k}" class="${statsRange === k ? 'on' : ''}">${l}</button>`).join('')}</div></div>
    <div class="st-hero">
      <div class="card st-rate">${donut}<div class="st-rate-sub">${t.survived} of ${t.survived + t.died + t.arrested} decisive runs survived${d.streak > 1 ? ` · <b style="color:var(--green)">${d.streak} in a row</b>` : ''}</div></div>
      ${stat('TOTAL RUNS', t.runs, ocSplit || 'no scored runs')}
      ${stat('AVG RUN', hhmmss(t.avg || 0), 'time in the bay per run')}
      ${stat('LONGEST RUN', hhmmss(t.longest || 0), 'your personal best')}
      ${stat('TIME PLAYED', fmtH(d.playedSec || 0), d.live ? 'live now — clock ticking' : 'total time in the bay')}
    </div>
    <div class="grid c2">
      <div class="card"><h3>${ic('pulse')} WHERE THE TIME WENT</h3>${roleBar}<div class="st-roles">${roleRows}</div></div>
      <div class="card"><h3>${ic('clock')} LAST 7 DAYS</h3><div class="st-days">${dayBars}</div>
        <div class="st-days-f">column height = playtime · colors = role</div></div>
    </div>
    <div class="card"><h3>${ic('flag')} RECENT RUNS</h3><div class="st-strip">${strip}</div>
      <div class="st-days-f">oldest → newest · height = run length · color = outcome</div></div>
    <div class="card"><h3>${ic('clock')} RUN HISTORY</h3><div class="st-hist">${hist || '<div class="empty">No runs in this range.</div>'}</div></div>`;
  v.querySelectorAll('.seg a').forEach(a => a.onclick = () => { statsRange = a.dataset.r; renderStats(); });
}

/* ================= notifications ================= */
function notify(title, body, kind) {
  if (!state.alerts[kind] || !('Notification' in window) || Notification.permission !== 'granted') return;
  try { new Notification(title, { body, icon: '/icon-192.png', tag: 'lf-' + kind }); } catch {}
}
async function toggleAlert(kind, on) {
  state.alerts[kind] = on;
  localStorage.setItem('lf_alerts', JSON.stringify(state.alerts));
  if (on && 'Notification' in window && Notification.permission === 'default') {
    const p = await Notification.requestPermission();
    if (p !== 'granted') { state.alerts[kind] = false; localStorage.setItem('lf_alerts', JSON.stringify(state.alerts)); return false; }
  }
  return true;
}

function applyEventToRun(ev) {
  if (!state.run) return;
  if (ev.type === 'role') {
    if (state.run.role && state.run.roleSince) {
      const k = state.run.role;
      state.run.roleMs = state.run.roleMs || {};
      state.run.roleMs[k] = (state.run.roleMs[k] || 0) + (ev.t - state.run.roleSince);
    }
    state.run.role = ev.role; state.run.roleSince = ev.t;
    if (!state.run.active) { state.run.active = true; state.run.startTs = ev.t; }
  }
  if (ev.type === 'state') state.run.state = ev.state;
  if (ev.type === 'party') state.run.party = ev.inParty;
  if (ev.type === 'item') state.run.items_held = ev.item ?? null;
  if (ev.type === 'shard') state.run.shard = ev.shard;
  if (ev.type === 'state' && /dead|arrest/i.test(ev.state || '')) notify('You went down', `State → ${ev.state}`, 'runs');
  if (ev.type === 'role' && ev.role === 'prisoner') notify('Busted', 'Run over — you were arrested', 'runs');
}

/* ================= event feed ================= */
const EV_META = {
  role:   { icon: 'mask',   tag: 'ROLE' },
  state:  { icon: 'pulse',  tag: 'STATE' },
  item:   { icon: 'gem',    tag: 'ITEM' },
  target: { icon: 'target', tag: 'TARGET' },
  party:  { icon: 'users',  tag: 'PARTY' },
  run:    { icon: 'bolt',   tag: 'RUN' },
  shard:  { icon: 'wifi',   tag: 'NODE' },
  net:    { icon: 'wifi',   tag: 'NET' },
  status: { icon: 'flag',   tag: 'STATUS' },
  scan_hint: { icon: 'gem', tag: 'SCAN' }
};
const LOOTY = /loot|cash|safe|dumpster|container|jewelry|alcohol|shelving|laptop|shippingbox|trunk|vase|glass|cargo_bush|atm|necklace|watch|ring|barter|trader|fence/i;
const itemName = code => { const i = state.itemMap[code]; return i ? esc(i.name) : humanize(code); };
// codes like `car_longhorn_van` → "Car Longhorn Van" — never show raw identifiers to humans
const humanize = s => {
  const i = state.itemMap[s];
  if (i) return esc(i.name);
  return esc(String(s)
    .replace(/^hint_targetname_/, '')            // in-game "hint" markers
    .replace(/^(car|vehicle|use|open|inter)_/, '').replace(/_name$/, '')
    .replace(/_(\d+|m\d+)$/, '')
    .replace(/[_-]+/g, ' ').trim()
    .replace(/\b\w/g, c => c.toUpperCase()) || 'Object');
};

function evDesc(ev) {
  switch (ev.type) {
    case 'role': return ev.init ? `Spawned as ${esc(ev.role)}` : `Role: ${esc(ev.from)} → ${esc(ev.role)}`;
    case 'state': return ev.init ? `State: ${esc(ev.state)}` : `State: ${esc(ev.from)} → ${esc(ev.state)}`;
    case 'item': return { take: 'Picked up', remove: 'Put away', switch: 'Switched to' }[ev.action] + ` ${ev.item ? itemName(ev.item) : ''}`;
    case 'target': return `Interacted: ${humanize(ev.target)}`;
    case 'party': return ev.inParty ? 'Joined a party' : 'Left party';
    case 'run': return esc(ev.text || 'Run event');
    case 'shard': return `Wired to ${esc(ev.shard.region)} · ${esc(ev.shard.kind)} shard ${esc(ev.shard.index)}`;
    case 'net': return esc(ev.text || 'Network');
    case 'status': return esc(ev.text || 'Status change');
    case 'scan_hint': return esc(ev.text || 'Scanner can read this');
    default: return esc(ev.type);
  }
}
function feedEl(ev) {
  const meta = EV_META[ev.type] || EV_META.target;
  const el = document.createElement('div');
  el.className = 'ev ' + ev.type;
  el.innerHTML = `${ic(meta.icon)}<span class="ed">${evDesc(ev)}</span><span class="tag">${meta.tag}</span><span class="et">${clock(ev.t)}</span>`;
  return el;
}
function pushFeedEl(ev) {
  for (const c of ['.feed-dash', '.feed-run']) {
    const box = $(c); if (!box) continue;
    if (!feedVisible(ev, box.dataset.filter)) continue;
    box.prepend(feedEl(ev));
    while (box.children.length > 140) box.lastChild.remove();
  }
}
function feedVisible(ev, f) {
  f = f || 'all';
  if (f === 'all') {
    // pure-numeric engine states (2 → 0) are noise to humans — named states still show
    if (ev.type === 'state' && !/[a-z]/i.test(ev.state || '')) return false;
    return true;
  }
  if (f === 'loot') return ev.type === 'target' && LOOTY.test(ev.target || '') || ev.type === 'item';
  return ev.type === f;
}
function buildFeed(boxSel, filter) {
  const box = $(boxSel); if (!box) return;
  box.dataset.filter = filter;
  box.innerHTML = '';
  const items = state.feed.filter(e => feedVisible(e, filter)).slice(0, 140);
  if (!items.length) { box.innerHTML = `<div class="empty">${ic('radar')}<br>No events yet — they'll stream in while ROB RUN runs.</div>`; return; }
  items.forEach(e => box.appendChild(feedEl(e)));
}
function wireChips() {
  $$('.chip[data-feed]').forEach(c => c.onclick = () => {
    c.parentElement.querySelectorAll('.chip').forEach(x => x.classList.remove('on'));
    c.classList.add('on');
    buildFeed(c.dataset.feed === 'run' ? '.feed-run' : '.feed-dash', c.dataset.f);
  });
}

/* ================= chart ================= */
function drawChart(canvas, series, opts = {}) {
  if (!canvas || !series || !series.length) return;
  const dpr = devicePixelRatio || 1;
  const W = canvas.clientWidth, H = canvas.clientHeight;
  canvas.width = W * dpr; canvas.height = H * dpr;
  const ctx = canvas.getContext('2d'); ctx.scale(dpr, dpr);
  const pad = { l: 52, r: 12, t: 14, b: 24 };
  const xs = series.map(p => p.t), ys = series.map(p => p.c);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = 0, maxY = Math.max(...ys) * 1.06;
  const X = t => pad.l + (t - minX) / Math.max(1, maxX - minX) * (W - pad.l - pad.r);
  const Y = v => H - pad.b - (v - minY) / (maxY - minY) * (H - pad.t - pad.b);
  const color = opts.color || '#38e1ff';
  ctx.strokeStyle = 'rgba(255,255,255,.05)'; ctx.fillStyle = '#525a6b';
  ctx.font = '10px JetBrains Mono, monospace'; ctx.lineWidth = 1;
  for (let i = 0; i <= 4; i++) {
    const v = minY + (maxY - minY) * i / 4, y = Y(v);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillText(v >= 1000 ? (v / 1000).toFixed(0) + 'k' : v.toFixed(0), 8, y + 3);
  }
  for (let i = 0; i <= 5; i++) {
    const t = minX + (maxX - minX) * i / 5, x = X(t);
    ctx.fillText(new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }), x - 14, H - 8);
  }
  const grad = ctx.createLinearGradient(0, pad.t, 0, H - pad.b);
  grad.addColorStop(0, color + '44'); grad.addColorStop(1, color + '00');
  ctx.beginPath();
  series.forEach((p, i) => i ? ctx.lineTo(X(p.t), Y(p.c)) : ctx.moveTo(X(p.t), Y(p.c)));
  ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.lineTo(X(maxX), Y(0)); ctx.lineTo(X(minX), Y(0)); ctx.closePath();
  ctx.fillStyle = grad; ctx.fill();
  const lx = X(series.at(-1).t), ly = Y(series.at(-1).c);
  ctx.beginPath(); ctx.arc(lx, ly, 4, 0, 7); ctx.fillStyle = color; ctx.fill();
  ctx.beginPath(); ctx.arc(lx, ly, 8, 0, 7); ctx.fillStyle = color + '33'; ctx.fill();
  if (opts.tip) {
    canvas.onmousemove = e => {
      const r = canvas.getBoundingClientRect();
      let best = series[0], bd = 1e18;
      for (const p of series) { const d = Math.abs(X(p.t) - (e.clientX - r.left)); if (d < bd) { bd = d; best = p; } }
      opts.tip.style.display = 'block';
      opts.tip.style.left = Math.min(W - 130, Math.max(0, X(best.t) + 12)) + 'px';
      opts.tip.style.top = Math.max(0, Y(best.c) - 46) + 'px';
      opts.tip.innerHTML = `<b>${fmt(best.c)}</b> players<br>${new Date(best.t).toLocaleString()}`;
    };
    canvas.onmouseleave = () => opts.tip.style.display = 'none';
  }
}
function ccuSeries(ccu) {
  if (!ccu) return null;
  const pts = ccu.points || ccu.series || ccu.samples || [];
  if (!pts.length && ccu.data) return ccu.data;
  return pts.map(p => Array.isArray(p) ? { t: p[0] * (p[0] < 1e12 ? 1e3 : 1), c: p[1] } : { t: p.t || p.ts || p.time, c: p.c ?? p.players ?? p.count })
            .filter(p => p.c != null).sort((a, b) => a.t - b.t);
}
const statCard = (label, big, foot, icon) =>
  `<div class="card"><h3>${ic(icon)} ${label}</h3><div class="big">${big}</div><div class="foot">${foot}</div></div>`;

/* ================= MY SERVER ================= */
function raidAt() { return state.myServer ? state.myServer.opened + 168 * 3600e3 : null; }
function renderMyServer(sel) {
  const box = $(sel); if (!box) return;
  const ms = state.myServer;
  if (!ms) {
    box.innerHTML = `<div class="sub" style="font-size:12.5px;color:var(--txt-faint)">Track your own server's Federal Raid —
      <a href="#/tools" style="color:var(--cyan)">set it in Tools</a>.</div>`;
    return;
  }
  const left = raidAt() - Date.now();
  box.innerHTML = `
    <div class="kv"><span>Your server</span><b>${esc(ms.id)}</b></div>
    <div class="kv"><span>Federal Raid</span><b style="color:${left < 6*3600e3 ? 'var(--red)' : 'var(--gold)'}" id="myraid-left">${left > 0 ? 'T-' + hhmmss(left/1e3) : 'RAIDED'}</b></div>
    <div style="display:flex;gap:8px;margin-top:10px">
      <a class="btn small ghost" href="/api/raid.ics?server=${encodeURIComponent(ms.id)}&opened=${ms.opened}" download>${ic('dl')} .ics</a>
      <button class="btn small ghost" id="ms-edit">Edit</button>
      <button class="btn small ghost" id="ms-clear">Clear</button>
    </div>`;
  $('#ms-edit').onclick = () => { location.hash = '#/tools'; };
  $('#ms-clear').onclick = () => { state.myServer = null; localStorage.removeItem('lf_myserver'); renderMyServer(sel); };
}
setInterval(() => {
  const el = $('#myraid-left'); if (!el || !state.myServer) return;
  const left = raidAt() - Date.now();
  el.textContent = left > 0 ? 'T-' + hhmmss(left/1e3) : 'RAIDED';
  if (left > 0 && left < 3600e3) notify('Federal Raid soon', `Your server raids in ${hhmmss(left/1e3)}`, 'wipe');
}, 5000);

/* ================= REPORTS ================= */
async function renderReports(sel) {
  const box = $(sel); if (!box) return;
  const d = state.reports || (state.reports = await api('/api/reports'));
  const t = d.last15 || {}, total15 = Object.values(t).reduce((a,b)=>a+b,0);
  box.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center">
      <span style="font-size:12.5px;color:var(--txt-dim)">Player reports · 15 min</span>
      <b style="color:${total15>5?'var(--red)':total15?'var(--gold)':'var(--green)'}">${total15}</b>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:8px">
      ${[['cant_connect',"Can't connect"],['loading','Loading'],['error','Error code'],['lag','Lag'],['kicked','Kicked']]
        .map(([k,l]) => `<button class="chip" data-rep="${k}">${l} · ${t[k]||0}</button>`).join('')}
    </div>`;
  box.querySelectorAll('[data-rep]').forEach(b => b.onclick = async () => {
    const payload = JSON.stringify({ type: b.dataset.rep, region: state.myServer?.region || 'any' });
    const r = await fetch('/api/reports', { method:'POST', headers:{'Content-Type':'application/json'}, body: payload });
    const d2 = await r.json().catch(()=>({}));
    if (!r.ok) return toast(d2.error || 'Report failed', 'err');
    if (state.user) api('/api/reports', { method:'POST', headers:{'Content-Type':'application/json'}, body: payload }); // community feed on the hub
    state.reports = d2.agg; renderReports(sel); toast('Reported — thanks');
  });
}

/* hub community reports — every signed-in install's incidents in one feed */
async function renderCommunityReports(sel) {
  const box = $(sel); if (!box) return;
  const d = await api('/api/reports?hub=1');
  const recent = (d.recent || []).slice(0, 10);
  if (recent.length) box.insertAdjacentHTML('beforeend', `<div class="hr"></div><div class="foot" style="margin-bottom:6px">Street word — all installs</div>` +
    recent.map(r => `<div class="kv"><span>${esc(({cant_connect:"can't connect",loading:"stuck loading",error:"error code",lag:"lagging",kicked:"kicked"})[r.type] || r.type)} <span class="icode">${esc(r.region)}</span></span><b>${r.name ? esc(r.name) + ' · ' : ''}${ago(r.ts)}</b></div>`).join(''));
}

/* ================= CITY — the whole live picture on one page ================= */
async function renderCity() {
  const v = $('#view-city');
  v.innerHTML = `
    <div class="view-head"><h2>CITY</h2><span class="sub">Everything live — your run, your server, the street</span></div>
    <div class="ops" id="dash-ops"></div>
    <div class="rankbar" id="dash-rank"></div>
    ${!state.user ? `<div class="signin-bar">
      <b>${ic('steam')} Sign in with Steam</b>
      <span>Claim your name — post crews, join squads, get pinged when your friends log on.</span>
      <a class="btn primary small" href="${steamHref()}">Sign in</a>
    </div>` : ''}
    <div class="grid c23">
      <div class="card accent" id="run-card"></div>
      <div class="card">
        <div id="dash-profile"></div>
        <div class="hr"></div>
        <h3>${ic('clock')} Wipes & raid</h3>
        <div id="dash-wipes"></div>
        <div id="dash-server"></div>
      </div>
    </div>
    <div class="grid c23" style="margin-top:14px">
      <div class="card">
        <h3>${ic('radar')} Live feed</h3>
        <div class="chips" style="margin-bottom:12px">
          <button class="chip on" data-feed="dash" data-f="all">All</button>
          <button class="chip" data-feed="dash" data-f="role">Roles</button>
          <button class="chip" data-feed="dash" data-f="loot">Loot</button>
          <button class="chip" data-feed="dash" data-f="state">States</button>
          <button class="chip" data-feed="dash" data-f="target">Targets</button>
        </div>
        <div class="feed feed-dash"></div>
      </div>
      <div>
        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <h3>${ic('pulse')} Players</h3>
            <div class="seg">
              <button data-r="24h" class="${state.ccuRange==='24h'?'on':''}">24h</button>
              <button data-r="7d" class="${state.ccuRange==='7d'?'on':''}">7d</button>
              <button data-r="all" class="${state.ccuRange==='all'?'on':''}">All</button>
            </div>
          </div>
          <div class="chart-wrap"><canvas class="chart" id="dash-chart"></canvas><div class="chart-tip" id="dash-tip"></div></div>
          <div class="foot" id="dash-peaks" style="margin-top:6px"></div>
        </div>
        <details class="card" id="dash-record" style="margin-top:14px">
          <summary>Your record</summary>
          <div id="run-stats" style="margin-top:10px"></div>
          <div class="run-hist" id="run-hist" style="margin-top:10px"></div>
        </details>
      </div>
    </div>`;
  wireChips(); buildFeed('.feed-dash', 'all');
  renderRank();
  if (!state.gd) state.gd = await api('/api/gamedata');
  state.timers = await api('/api/timers') || state.timers;

  const [pl, st, rn] = await Promise.all([api('/api/players'), api('/api/status'), api('/api/run')]);
  state.players = pl.count ?? state.players;
  state.status = st.status ? st : state.status;
  state.run = rn.run; state.runsDone = rn.history || []; state.gameLive = rn.gameLive;
  tickTopbar(); updateRunCard();

  const w = st.nextWipe || {};
  $('#dash-wipes').innerHTML = `
    <div class="kv"><span>EU wipe</span><b>${w.eu ? new Date(w.eu).toLocaleDateString() + ' ' + new Date(w.eu).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : '—'}</b></div>
    <div class="kv"><span>US wipe</span><b>${w.us ? new Date(w.us).toLocaleDateString() + ' ' + new Date(w.us).toLocaleTimeString([], {hour:'2-digit',minute:'2-digit'}) : '—'}</b></div>`;
  renderMyServer('#dash-server');
  renderProfile('#dash-profile');

  $('#dash-peaks').innerHTML = `<span>now <b>${fmt(state.players)}</b> · 24h peak <b>${fmt(st.peak24h)}</b> · all-time <b>${fmt(st.peakAll)}</b></span>`;

  async function draw(range) {
    const ccu = await api('/api/ccu?range=' + range);
    drawChart($('#dash-chart'), ccuSeries(ccu), { tip: $('#dash-tip'), color: '#ff3b47' });
  }
  v.querySelectorAll('.seg button').forEach(b => b.onclick = () => {
    state.ccuRange = b.dataset.r;
    v.querySelectorAll('.seg button').forEach(x => x.classList.toggle('on', x === b));
    draw(b.dataset.r);
  });
  draw(state.ccuRange);
}

/* rank / XP / badges — lifetime progression strip on CITY */
async function renderRank() {
  const box = $('#dash-rank'); if (!box) return;
  if (!state.xp) state.xp = await api('/api/xp');
  const d = state.xp; if (!d.rank) { box.innerHTML = ''; return; }
  const pct = d.nextAt ? Math.min(100, Math.round(((d.xp - d.base) / (d.nextAt - d.base)) * 100)) : 100;
  box.innerHTML = `
    <div class="rank-main">
      <span class="rank-name">${ic('gem')} ${esc(d.rank)}</span>
      <span class="rank-lvl">LVL ${d.level}</span>
      <div class="rank-track"><i style="width:${pct}%"></i></div>
      <span class="rank-xp">${fmt(d.xp)} XP${d.nextAt ? ` · ${fmt(d.nextAt - d.xp)} to next` : ' · max rank'}</span>
    </div>
    <div class="rank-badges">
      ${(d.badges || []).map(b => `<span class="bdg ${b.earned ? 'on' : ''}" title="${esc(b.name)} — ${esc(b.desc)}">${b.earned ? ic('check') : ic('close')}</span>`).join('')}
      <span class="rank-stats">${d.stats ? `${d.stats.items} items · ${d.stats.loot} loot · ${d.stats.knockouts} downs · ${d.stats.runs} runs` : ''}</span>
    </div>`;
}

/* ops strip — everything urgent in one glanceable bar */
function paintDashOps() {
  const box = $('#dash-ops'); if (!box) return;
  const cells = [];
  // game state
  if (state.gameLive) {
    const r = state.run || {};
    const elapsed = r.startTs ? hhmmss((Date.now() - r.startTs) / 1e3) : '';
    const stTxt = /[a-z]/i.test(r.state || '') ? r.state : null;
    cells.push(`<div class="op"><span class="op-l">GAME</span><b class="live-txt">LIVE</b><small>${[r.role, stTxt, elapsed].filter(Boolean).join(' · ') || 'in city'}</small></div>`);
  } else {
    cells.push(`<div class="op"><span class="op-l">GAME</span><b class="dim-txt">OFFLINE</b><small>launch ROB RUN to track</small></div>`);
  }
  // shard
  const sh = state.run?.shard;
  cells.push(`<div class="op"><span class="op-l">NODE</span><b>${sh ? `${esc(sh.region)} ${esc(sh.kind)}-${sh.index}` : '—'}</b><small>${sh ? 'backend shard' : 'no connection seen'}</small></div>`);
  // raid / wipe
  if (state.myServer) {
    const left = raidAt() - Date.now();
    cells.push(`<div class="op"><span class="op-l">RAID</span><b class="${left < 3600e3 ? 'warn-txt' : ''}">${left > 0 ? 'T-' + shortT(left / 1e3) : 'RAIDING'}</b><small>${esc(state.myServer.id)} federal raid</small></div>`);
  } else {
    const eu = state.status?.nextWipe?.eu;
    cells.push(`<div class="op"><span class="op-l">EU WIPE</span><b>${eu ? 'T-' + shortT(Math.max(0, (new Date(eu) - Date.now()) / 1e3)) : '—'}</b><small>set your server in Tools</small></div>`);
  }
  // conflict
  const nx = nextConflict();
  if (nx) cells.push(`<div class="op"><span class="op-l">CONFLICT</span><b class="cyan-txt">${hhmmss(nx.left / 1e3)}</b><small>${esc(nx.c.what)} · ${nx.phase}</small></div>`);
  // timers
  const live = (state.timers || []).filter(t => t.endsAt > Date.now()).slice(0, 2);
  for (const t of live) {
    const left = t.endsAt - Date.now();
    cells.push(`<div class="op"><span class="op-l">${t.auto ? 'AUTO ' : ''}TIMER</span><b class="${left < 60e3 ? 'warn-txt' : 'gold-txt'}">${hhmmss(left / 1e3)}</b><small>${esc(t.label)}</small></div>`);
  }
  box.innerHTML = cells.join('');
}
setInterval(paintDashOps, 1000);

/* profile tile — read straight out of the game's save file */
function renderProfile(sel) {
  const box = $(sel); if (!box) return;
  const p = state.profile;
  if (!p || !p.file) { box.innerHTML = `<h3>${ic('mask')} Your save</h3><div class="foot">No save file read yet.</div>`; return; }
  const owned = p.owned || {};
  const cars = Object.keys(owned.cars || {}).length;
  const buildings = Object.keys(owned.main_buildings || {}).length;
  const outb = Object.keys(owned.outbuildings || {}).map(k => k.replace(/_\d+$/, '').replace(/_/g, ' '));
  box.innerHTML = `
    <h3>${ic('mask')} Your save <span class="icode" style="font-weight:400">auto-read</span></h3>
    <div class="kv"><span>Clan</span><b>${p.clan ? '[' + esc(p.clan) + ']' : '—'}</b></div>
    <div class="kv"><span>Jail time</span><b style="color:var(--gold)">${p.jailYears != null ? p.jailYears + ' yrs' : '—'}</b></div>
    <div class="kv"><span>Realm</span><b>${p.realm ?? '—'}</b></div>
    <div class="kv"><span>Property</span><b>${buildings} homes · ${cars} cars</b></div>
    ${outb.length ? `<div class="kv"><span>Outbuildings</span><b style="font-size:11px">${esc(outb.join(' · '))}</b></div>` : ''}`;
}

/* next scheduled conflict (districts/businesses) */
function nextConflict() {
  const list = state.gd?.conflicts || [];
  if (!list.length) return null;
  const now = new Date();
  const mins = now.getUTCHours() * 60 + now.getUTCMinutes();
  let best = null;
  for (const c of list) {
    const hh = parseInt(c.claimsOpen); // "07:00 UTC, for 9 h"
    const dur = parseFloat((c.claimsOpen.match(/for ([\d.]+) h/) || [])[1] || 0);
    let start = hh * 60;
    if (start < mins && mins < start + dur * 60) return { c, phase: 'claims open', left: (start + dur * 60 - mins) * 60e3 };
    if (start < mins) start += 1440;
    const d = (start - mins) * 60e3;
    if (!best || d < best.left) best = { c, phase: 'claims in', left: d };
  }
  return best;
}
function renderConflictMini(sel) {
  const box = $(sel); if (!box) return;
  const nx = nextConflict();
  box.innerHTML = !nx ? '' : `
    <div class="kv"><span>Next conflict</span><b>${esc(nx.c.what)}</b></div>
    <div class="kv"><span>${nx.phase}</span><b class="mono" style="color:var(--cyan)" id="conf-left">${hhmmss(nx.left/1e3)}</b></div>
    <div class="foot">${esc(nx.c.teams)} · claims ${esc(nx.c.claimsOpen)}</div>`;
}

/* ================= RUN — merged into CITY; run hero + record render there ================= */
function survivalStats() {
  const rs = state.runsDone;
  if (!rs.length) return null;
  // disconnects aren't deaths or escapes — they don't count against your rate
  const real = rs.filter(r => r.outcome !== 'offline');
  const esc = real.filter(r => r.outcome === 'escaped').length;
  const busted = real.filter(r => r.outcome === 'arrested').length;
  const rate = real.length ? Math.round(100 * esc / real.length) : 0;
  const avg = real.length ? real.reduce((a, r) => a + r.duration, 0) / real.length : 0;
  const best = Math.max(0, ...rs.map(r => r.loot));
  const totalLoot = rs.reduce((a, r) => a + r.loot, 0);
  const totalKo = rs.reduce((a, r) => a + r.knockouts, 0);
  return { esc, busted, offline: rs.length - real.length, rate, avg, best, totalLoot, totalKo, n: real.length };
}
function updateRunCard() {
  const card = $('#run-card'); if (!card) return;
  const ss = survivalStats();
  const r = state.run || {};
  const role = r.role || 'unknown';
  const active = r.active && state.gameLive;
  // live hot/clean split: roleMs + (time in current role since roleSince)
  const now = Date.now();
  const liveMs = k => (r.roleMs?.[k] || 0) + (r.role === k && r.roleSince ? now - r.roleSince : 0);
  const hot = liveMs('robber'), total = Math.max(1, (r.startTs ? now - r.startTs : 0));
  const hotPct = Math.min(100, Math.round(100 * hot / total));
  card.innerHTML = `
    <div class="run-hero">
      <div class="rh-top"><span class="pill ${active ? 'live' : 'dim'}">${active ? '● RUNNING' : state.gameLive ? 'IN GAME' : 'OFFLINE'}</span>
        ${r.party != null ? `<span class="pill dim">${r.party ? 'IN PARTY' : 'SOLO'}</span>` : ''}
        ${r.shard ? `<span class="pill dim" title="backend shard">${esc(r.shard.region)} · ${esc(r.shard.kind)}-${r.shard.index}</span>` : ''}</div>
      <div class="rh-role ${active || state.gameLive ? role : ''}">${active || state.gameLive ? esc(role) : 'Off the clock'}</div>
      <div class="rh-state">${active || state.gameLive
        ? `${/[a-z]/i.test(r.state || '') ? esc(r.state) : 'roaming'}${r.items_held ? ` · holding ${humanize(r.items_held)}` : ''}`
        : 'ROB RUN isn\'t running — launch it and this card comes alive'}</div>
      <div class="rh-clock" id="run-dur">${r.startTs && active ? hhmmss((now - r.startTs) / 1e3) : '—'}</div>
      ${active ? `<div class="rh-split"><div class="rh-bar"><i id="rh-hot" style="width:${hotPct}%"></i></div>
        <div class="rh-lbl"><span id="rh-hot-t" style="color:var(--red)">hot ${hhmmss(hot/1e3)}</span><span id="rh-clean-t">clean ${hhmmss(Math.max(0,total-hot)/1e3)}</span></div></div>` : ''}
      <div class="stat-row" style="margin-top:12px">
        <div class="st"><b>${ss?.n ?? 0}</b><span>runs</span></div>
        <div class="st"><b>${ss ? ss.rate + '%' : '—'}</b><span>survived</span></div>
        <div class="st"><b>${(() => { let s = 0; while (s < state.runsDone.length && ['escaped','left the bay'].includes(state.runsDone[s].outcome)) s++; return s; })()}</b><span>streak</span></div>
      </div>
    </div>`;

  const box = $('#run-stats');
  if (box) box.innerHTML = !ss ? `<div class="empty">${ic('pulse')}<br>No runs on record yet.</div>` : `
    <div class="big">${ss.rate}%</div>
    <div class="foot">${ss.esc} escaped · ${ss.busted} busted · ${ss.n} scored runs${ss.offline ? ` · ${ss.offline} disconnects ignored` : ''}</div>
    <div class="hr"></div>
    <div class="kv"><span>Total runs</span><b>${state.runsDone.length}</b></div>
    <div class="kv"><span>Avg run</span><b>${hhmmss(ss.avg)}</b></div>
    <div class="kv"><span>Escape streak</span><b>${(() => { let s = 0; while (s < state.runsDone.length && ['escaped','left the bay'].includes(state.runsDone[s].outcome)) s++; return s; })()}</b></div>
    <div class="kv"><span>Full record</span><b><a href="#/stats" style="color:var(--cyan)">Stats tab →</a></b></div>`;

  const hist = $('#run-hist');
  if (hist) {
    if (!state.runsDone.length) hist.innerHTML = `<div class="empty">${ic('clock')}<br>No completed runs yet this session.</div>`;
    else hist.innerHTML = state.runsDone.slice(0, 25).map(r => `
      <div class="run-item">
        <span class="oc ${r.outcome}">${esc(r.outcome || '—')}</span>
        <div class="meta">${new Date(r.startTs).toLocaleString()} → ${hhmmss(r.duration)}</div>
        ${r.hotS != null ? `<div class="hotbar"><i style="width:${Math.round(100 * r.hotS / Math.max(1, r.hotS + r.cleanS))}%"></i></div>
          <div class="meta" style="margin-top:2px">hot ${hhmmss(r.hotS)} · clean ${hhmmss(r.cleanS)}</div>` : ''}
        <div class="nums"><span>${esc(r.role || '—')}</span>${r.xpGain ? `<span>+<b>${r.xpGain}</b> XP</span>` : ''}${r.leveledUp ? `<span><b>rank up</b></span>` : ''}</div>
      </div>`).join('');
  }
}
setInterval(() => {
  const r = state.run; if (!r?.startTs) return;
  const runActive = r.active && state.gameLive; // matches the overlay: no active run, no clock
  const el = $('#run-dur'); if (el) el.textContent = runActive ? hhmmss((Date.now() - r.startTs) / 1e3) : '—';
  const bar = $('#rh-hot'); if (!bar) return;
  const hot = (r.roleMs?.robber || 0) + (r.role === 'robber' && r.roleSince ? Date.now() - r.roleSince : 0);
  const total = Math.max(1, Date.now() - r.startTs);
  bar.style.width = Math.min(100, Math.round(100 * hot / total)) + '%';
  const ht = $('#rh-hot-t'), ct = $('#rh-clean-t');
  if (ht) ht.textContent = 'hot ' + hhmmss(hot / 1e3);
  if (ct) ct.textContent = 'clean ' + hhmmss(Math.max(0, total - hot) / 1e3);
}, 1000);

/* ================= CREWS ================= */
function markMine(list) {
  const me = state.user?.steamid;
  return (list || []).map(s => ({ ...s, mine: me && (s.owner.steamid === me || s.members.some(m => m.steamid === me)) }));
}
async function renderCrews() {
  const v = $('#view-crews');
  const me = state.user;
  v.innerHTML = `
    <div class="view-head">
      <div><h2>CREWS</h2><span class="sub">Crew up before you hit the city</span></div>
      <div style="display:flex;gap:10px;align-items:center">
        ${me ? `<button class="btn primary" id="new-squad">${ic('plus')} Post a crew</button>`
             : `<a class="btn steam" href="${steamHref()}">${ic('steam')} Sign in through Steam</a>`}
      </div>
    </div>
    <div id="squad-list" class="squad-grid"></div>`;
  const btn = $('#new-squad');
  if (btn) btn.onclick = squadModal;
  state.squads = markMine(await api('/api/squads'));
  renderSquadGrid();
}
function renderSquadGrid() {
  const box = $('#squad-list'); if (!box) return;
  const me = state.user?.steamid;
  if (!state.squads.length) {
    box.innerHTML = `<div class="empty" style="grid-column:1/-1">${ic('users')}<br>No open crews. Post one — first crew usually fills fast.</div>`;
    return;
  }
  const MODE_C = { heist: 'var(--red)', grind: 'var(--gold)', cop: 'var(--cyan)', casual: 'var(--green)', rp: 'var(--purple)' };
  box.innerHTML = state.squads.map(s => {
    const full = s.members.length >= s.size;
    const owner = s.owner.steamid === me;
    return `<div class="card squad-card ${s.mine ? 'mine' : ''}" style="border-left-color:${MODE_C[s.mode] || 'var(--cyan)'}">
      <div class="sq-title">${esc(s.title)}</div>
      <div class="sq-meta">
        <span class="pill">${esc(s.region.replace('_', '-').toUpperCase())}</span>
        <span class="pill" style="background:${MODE_C[s.mode]}22;color:${MODE_C[s.mode]}">${s.mode.toUpperCase()}</span>
        ${s.server ? `<span class="pill dim">${esc(s.server)}</span>` : ''}
        ${s.mic ? `<span class="pill dim">MIC</span>` : ''}
      </div>
      <div class="sq-notes">${esc(s.notes)}</div>
      <div class="slots">${Array.from({ length: s.size }, (_, i) =>
        `<span class="slot ${i < s.members.length ? 'full' : ''} ${s.members[i]?.steamid === me ? 'me' : ''}"></span>`).join('')}
        <span style="font-size:11px;color:var(--txt-faint);margin-left:6px">${s.members.length}/${s.size}</span></div>
      <div class="members">${s.members.map(m => `<b>${esc(m.name)}</b>`).join(' · ')}</div>
      <div style="display:flex;gap:8px;align-items:center">
        ${!me ? `<a class="btn small steam" href="${steamHref()}">${ic('steam')} Sign in to join</a>`
          : s.mine ? (owner ? `<button class="btn small ghost" data-close="${s.id}">Disband</button>`
                            : `<button class="btn small ghost" data-leave="${s.id}">Leave</button>`)
          : full ? `<span class="pill dim">FULL</span>`
          : `<button class="btn small primary" data-join="${s.id}">Join crew</button>`}
        <span style="margin-left:auto;font-size:11px;color:var(--txt-faint)">${ago(s.createdAt)}</span>
      </div>
    </div>`;
  }).join('');
  box.querySelectorAll('[data-join]').forEach(b => b.onclick = () => squadAct(b.dataset.join, 'join'));
  box.querySelectorAll('[data-leave]').forEach(b => b.onclick = () => squadAct(b.dataset.leave, 'leave'));
  box.querySelectorAll('[data-close]').forEach(b => b.onclick = () => squadAct(b.dataset.close, 'close'));
}
async function squadAct(id, act) {
  const r = await fetch(`${HUB}/api/squads/${id}/${act}`, { method: 'POST', credentials: 'include' });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) return toast(d.error || 'Failed', 'err');
  toast(act === 'join' ? 'You joined the crew' : act === 'leave' ? 'Left the crew' : 'Crew disbanded');
  state.squads = markMine(await api('/api/squads'));
  renderSquadGrid();
}
function squadModal() {
  const root = $('#modal-root');
  root.innerHTML = `
    <div class="modal-bg"><div class="modal">
      <h2>POST A CREW <svg id="m-close">${'<use href="#i-close"/>'}</svg></h2>
      <div class="field"><label>Crew name</label><input id="sq-title" maxlength="60" placeholder="e.g. Motel boys hitting the bank"></div>
      <div class="form-row">
        <div class="field"><label>Region</label><select id="sq-region">
          <option value="eu_0">EU-0</option><option value="us_0">US-0</option><option value="any">Any</option></select></div>
        <div class="field"><label>Server (optional)</label><input id="sq-server" maxlength="24" placeholder="EU-0 4448"></div>
      </div>
      <div class="form-row">
        <div class="field"><label>Vibe</label><select id="sq-mode">
          <option value="heist">Heist</option><option value="grind">Grind</option>
          <option value="cop">Cop RP</option><option value="casual" selected>Casual</option><option value="rp">Roleplay</option></select></div>
        <div class="field"><label>Crew size</label><select id="sq-size">${[2,3,4,5,6,8].map(n => `<option ${n===4?'selected':''}>${n}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label>Plan / notes</label><textarea id="sq-notes" maxlength="240" placeholder="Bank at wipe hour, need a driver with a van…"></textarea></div>
      <div class="field"><label class="check"><input type="checkbox" id="sq-mic"> Mic required</label></div>
      <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:8px">
        <button class="btn ghost" id="m-cancel">Cancel</button>
        <button class="btn primary" id="m-post">Post it</button>
      </div>
    </div></div>`;
  const close = () => root.innerHTML = '';
  $('#m-close').onclick = $('#m-cancel').onclick = close;
  root.querySelector('.modal-bg').onclick = e => { if (e.target.classList.contains('modal-bg')) close(); };
  $('#m-post').onclick = async () => {
    const body = {
      title: $('#sq-title').value, region: $('#sq-region').value, server: $('#sq-server').value,
      mode: $('#sq-mode').value, size: $('#sq-size').value, notes: $('#sq-notes').value, mic: $('#sq-mic').checked
    };
    const r = await fetch(`${HUB}/api/squads`, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast(d.error || 'Failed', 'err');
    close(); toast('Crew posted — good hunting');
    state.squads = markMine(await api('/api/squads'));
    renderSquadGrid();
  };
}

/* ================= monetization — LOOTFENCE PRO ================= */
// Feature gates point here. Checkout runs through Stripe on the hub —
// keys are HMAC-signed server-side, minted with gen-key.js, validated offline.
const PRO_FEATURES = [
  ['In-game HUD', 'Live run, loot and timer pills floating over the game — zero alt-tab'],
  ['Bag scanner', 'One click reads every slot of your open bag into the haul pricer'],
];
const FREE_FOREVER = 'Dashboard · crews · vault DB · auto-timers · alerts · exports — free forever';
function paintPlan() {
  const c = $('#plan-chip'); if (!c) return;
  const L = state.license || {};
  if (L.plan === 'moved') {
    c.innerHTML = `<button class="plan-chip" id="plan-go">${ic('flag')} MOVED</button>`;
  } else if (L.key) {
    c.innerHTML = `<button class="plan-chip pro" id="plan-go">${ic('gem')} PRO</button>`;
  } else if (L.trialEnds > Date.now()) {
    c.innerHTML = `<button class="plan-chip pro" id="plan-go">${ic('gem')} TRIAL · ${Math.ceil((L.trialEnds - Date.now()) / 86400e3)}d</button>`;
  } else if (L.freeDaysLeft > 0) {
    c.innerHTML = `<button class="plan-chip free" id="plan-go">${ic('bolt')} LAUNCH ACCESS · ${L.freeDaysLeft}d</button>`;
  } else {
    c.innerHTML = `<button class="plan-chip" id="plan-go">GET PRO</button>`;
  }
  $('#plan-go').onclick = () => upgradeModal();
}
async function refreshPlan() {
  state.license = await api('/api/license');
  state.plan = state.license.plan || 'free';
  paintPlan();
}
function upgradeModal(feature) {
  const root = $('#modal-root');
  const L = state.license || {};
  const hasKey = !!L.key, onTrial = L.trialEnds > Date.now();
  const unlocked = hasKey || onTrial || L.freeDaysLeft > 0;
  root.innerHTML = `
    <div class="modal-bg"><div class="modal pro-modal">
      <div class="pro-hero">
        <div class="pro-hero-t">LOOTFENCE <span class="pro-word">PRO</span></div>
        <div class="pro-hero-s">The two tools that change how you play.</div>
        <svg id="m-close"><use href="#i-close"/></svg>
      </div>
      ${L.freeDaysLeft > 0 && !hasKey ? `<div class="pro-active" style="color:var(--cyan);margin:0 0 10px">Launch access — everything unlocked, ${L.freeDaysLeft}d left before the power tools lock.</div>` : ''}
      ${feature && !unlocked ? `<div class="sub" style="margin:-4px 0 12px">${esc(feature)} needs PRO.</div>` : ''}
      <div class="pro-feats">${PRO_FEATURES.map(([n, s]) => `<div class="pro-feat"><svg><use href="#i-check"/></svg><b>${n}</b><span>${s}</span></div>`).join('')}
        <div class="pro-feat free"><svg><use href="#i-check"/></svg><b>Always free</b><span>${FREE_FOREVER}</span></div></div>
      <div class="pro-cards">
        <div class="pro-card"><label>MONTHLY</label><b>$3.99</b><span>per month · cancel anytime</span></div>
        <div class="pro-card hi"><i>BEST VALUE</i><label>LIFETIME</label><b>$19.99</b><span>pay once · every update forever</span></div>
      </div>
      ${L.plan === 'moved' ? `<div class="pro-active" style="color:var(--gold)">This key is bound to a different install — each key activates one machine. Moved PCs? Send your install ID below for a reissue.</div>` : ''}
      ${hasKey && L.plan !== 'moved' ? `<div class="pro-active">PRO is active — key ${esc(L.key)}. <a id="m-deact">Deactivate</a></div>`
        : onTrial ? `<div class="pro-active">Trial running — ${Math.ceil((L.trialEnds - Date.now()) / 86400e3)}d left.</div>`
        : `
      <div class="pro-key"><input id="m-key" placeholder="Paste your LF-… license key" maxlength="160" spellcheck="false" autocomplete="off">
        <button class="btn primary" id="m-activate">Activate</button></div>
      <div class="pro-alt">
        ${!L.trialUsed && L.freeDaysLeft === 0 ? `<button class="btn ghost" id="m-trial">Start ${L.refUsed ? 14 : 7}-day trial</button>` : ''}
        <a class="btn ghost" href="https://lootfence.com/pro${L.installId ? '?i=' + L.installId : ''}" target="_blank" rel="noopener">Get a key — checkout</a>
      </div>`}
      <div class="pro-ref">
        <span>Your referral code: <b class="mono" id="ref-copy" title="click to copy">${esc(L.refCode || '—')}</b></span>
        <span>Install ID: <b class="mono" id="iid-copy" title="click to copy — send this when buying">${esc(L.installId ? 'I-' + L.installId.slice(0, 5) + '-' + L.installId.slice(5) : '…')}</b></span>
        ${!L.trialUsed && !hasKey && L.freeDaysLeft === 0 ? `<span class="pro-ref-in"><input id="m-ref" placeholder="friend's code (RR-XXXXXX) → +7d trial" maxlength="10" spellcheck="false"></span>` : ''}
      </div>
      <div class="foot">${L.freeDaysLeft > 0 ? `Hang on to your code — when launch access ends you can start a trial, and a friend's code doubles it to 14 days.` : 'Share your code — friends who start a trial with it get 14 days instead of 7.'}</div>
    </div></div>`;
  const close = () => root.innerHTML = '';
  $('#m-close').onclick = close;
  root.querySelector('.modal-bg').onclick = e => { if (e.target.classList.contains('modal-bg')) close(); };
  $('#ref-copy').onclick = () => { navigator.clipboard?.writeText(L.refCode || ''); toast('Referral code copied'); };
  const iidEl = $('#iid-copy');
  if (iidEl) iidEl.onclick = () => { navigator.clipboard?.writeText(iidEl.textContent.trim()); toast('Install ID copied — send it with your order'); };
  if (hasKey) {
    $('#m-deact').onclick = async () => {
      await fetch('/api/license', { method: 'DELETE' });
      await refreshPlan(); close(); toast('PRO deactivated — back on free');
    };
    return;
  }
  if (onTrial) return;
  $('#m-activate').onclick = async () => {
    const key = $('#m-key').value.trim();
    if (!key) return toast('Paste a key first', 'err');
    const r = await fetch('/api/license', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast(d.error || 'Key rejected', 'err');
    await refreshPlan(); close(); toast('LOOTFENCE PRO — welcome to the good seats');
    if (state.toolTab) renderTools();
  };
  const tb = $('#m-trial');
  if (tb) tb.onclick = async () => {
    const ref = ($('#m-ref')?.value || '').trim().toUpperCase();
    const r = await fetch('/api/license/trial', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ref }) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) return toast(d.error || 'No trial', 'err');
    await refreshPlan(); close();
    toast(d.refBonus ? '14-day PRO trial — referral bonus applied' : '7-day PRO trial started');
    if (state.toolTab) renderTools();
  };
}
// intercept clicks on gated links/buttons marked data-pro="Feature name"
document.addEventListener('click', e => {
  const g = e.target.closest('[data-pro]');
  if (!g || isPro()) return;
  e.preventDefault(); e.stopPropagation();
  upgradeModal(g.dataset.pro || 'This');
}, true);

/* ================= VAULT ================= */
async function renderVault() {
  const v = $('#view-vault');
  if (!state.items) state.items = await api('/api/items');
  if (!state.errors) state.errors = await api('/api/errors');
  if (!state.gd) state.gd = await api('/api/gamedata');
  state.itemMap = Object.fromEntries((state.items.items||[]).map(i => [i.code, i]));
  const TABS = [['items', `Items · ${state.items.count}`], ['keys', `Keys · ${state.gd.keys?.length||0}`],
    ['collections', `Sets · ${state.gd.sets?.length||0}`], ['weapons', `Weapons · ${state.gd.weapons?.length||0}`],
    ['locations', `Locations · 38`], ['cargo', `Cargo · ${state.gd.cargo?.length||0}`], ['errors', 'Errors']];
  v.innerHTML = `
    <div class="view-head"><h2>THE VAULT</h2><span class="sub">Every item, key and collection in the game files</span></div>
    <div class="chips" style="margin-bottom:14px">
      ${TABS.map(([k,l]) => `<button class="chip ${state.vaultTab===k?'on':''}" data-vtab="${k}">${l}</button>`).join('')}
    </div>
    <div id="vault-body"></div>`;
  v.querySelectorAll('[data-vtab]').forEach(b => b.onclick = () => { state.vaultTab = b.dataset.vtab; renderVault(); });
  const body = $('#vault-body');

  if (state.vaultTab === 'errors') {
    body.innerHTML = `<div class="card"><h3>${ic('flag')} Error codes — Kefir's official list</h3>
      <table class="tbl"><thead><tr><th>Code</th><th>Meaning</th><th>Whose side</th></tr></thead>
      <tbody>${(state.errors.codes||[]).map(e => `<tr><td class="mono" style="color:var(--gold)">${esc(e.codes)}</td><td>${esc(e.meaning)}</td><td>${esc(e.side)}</td></tr>`).join('')}</tbody></table>
      <div class="foot">Source: Kefir help article via robrunstats.com</div></div>`;
    return;
  }
  if (state.vaultTab === 'keys') {
    const keys = state.gd.keys || [];
    const kit = o => {
      if (/pharmacy/i.test(o)) return 'Mini Drill ×1 (safe inside)';
      if (/grand hotel/i.test(o)) return 'Mini Drill ×2';
      if (/police|armory|evidence/i.test(o)) return 'Mini Drill ×3';
      if (/gold vault|bank/i.test(o)) return 'Drill + Decoder';
      if (/gallery|exhibit/i.test(o)) return 'Glass Cutter';
      if (/safe/i.test(o)) return 'Mini Drill ×1';
      if (/deposit box/i.test(o)) return 'Filled by cracking deposit boxes';
      if (/locked room|hidden room|vip/i.test(o)) return 'Mini Drill ×1 if safe inside';
      return '—';
    };
    body.innerHTML = `<div class="card"><h3>${ic('key')} Keys — what they open, what to pack</h3>
      <div style="overflow-x:auto"><table class="tbl"><thead><tr><th></th><th>Key</th><th>Opens</th><th>Pack</th><th>Rarity</th><th>Base</th><th>N1</th><th>N5</th></tr></thead>
      <tbody>${keys.map(k => `<tr><td style="width:40px">${iconImg(k.code, 34)}</td><td><b>${esc(k.name)}</b></td>
        <td style="max-width:340px">${esc(k.opens)}</td><td class="dim" style="font-size:11.5px">${kit(k.opens)}</td>
        <td style="color:${RARITY_C[k.rarity]||'#9aa3b2'}">${esc(k.rarity)}</td>
        <td class="num">${usd(k.value)}</td><td class="num dim">${usd(k.sellN1)}</td><td class="num dim">${usd(k.sellN5)}</td></tr>`).join('')}</tbody></table></div>
      <div class="foot">${keys.length} keys. Check before you leave base — the Pack column is what cracking that room takes.</div></div>`;
    return;
  }
  if (state.vaultTab === 'collections') {
    const sets = state.gd.sets || [];
    body.innerHTML = `<div class="grid c2">
      ${sets.map(s => {
        const have = state.colHave[s.id] || [];
        const fenceSum = s.items.reduce((a,i)=>a+(i.fence||0),0);
        return `<div class="card set-card">
          <div class="set-head"><b>${esc(s.name)}</b>
            <span class="pill" style="background:${RARITY_C[{basic:'Common',uncommon:'Uncommon',special:'Epic',unique:'Legendary'}[s.tier]]}22;color:${RARITY_C[{basic:'Common',uncommon:'Uncommon',special:'Epic',unique:'Legendary'}[s.tier]]}">${s.tier.toUpperCase()}</span>
            <span style="margin-left:auto" class="mono" style="color:var(--gold)">${usd(s.crate)}</span></div>
          <div class="set-items">${s.items.map((it,i) => `
            <button class="set-item ${have.includes(i)?'have':''}" data-set="${s.id}" data-i="${i}" title="${esc(it.name)} · fences ${usd(it.fence)}">
              ${iconImg(it.code, 22)}<span class="si-check">${have.includes(i)?'✓':''}</span>${esc(it.name)}${it.n>1?`<b class="si-n">×${it.n}</b>`:''}</button>`).join('')}</div>
          <div class="foot">${have.length}/${s.items.length} held · pieces fence for ${usd(fenceSum)} vs crate ${usd(s.crate)}</div>
        </div>`;
      }).join('')}</div>
      <div class="foot" style="margin-top:8px">Click an item to mark it held — saved locally, resets when you wipe. Crate value vs piece-sum shows if packing is worth it.</div>`;
    body.querySelectorAll('.set-item').forEach(b => b.onclick = () => {
      const id = b.dataset.set, i = +b.dataset.i;
      state.colHave[id] = state.colHave[id] || [];
      const x = state.colHave[id].indexOf(i);
      if (x >= 0) state.colHave[id].splice(x, 1); else state.colHave[id].push(i);
      localStorage.setItem('lf_col', JSON.stringify(state.colHave));
      renderVault();
    });
    return;
  }
  if (state.vaultTab === 'weapons') {
    const ws = (state.gd.weapons || []).slice().sort((a, b) => (b.dmg * b.rpm) - (a.dmg * a.rpm));
    const rr = n => ['', 'Common', 'Uncommon', 'Rare', 'Epic', 'Legendary', 'Exotic'][n] || n;
    const rc = n => ['', '#9aa3b2', '#5dd39e', '#60a5fa', '#b07dff', '#ffc44d', '#ff3b47'][n] || '#9aa3b2';
    body.innerHTML = `<div class="card"><h3>${ic('target')} Weapons — DPS compare</h3>
      <div style="overflow-x:auto"><table class="tbl"><thead><tr><th></th><th>Weapon</th><th>Type</th><th>Rarity</th><th class="num">DMG</th><th class="num">RPM</th><th class="num">Head</th><th class="num">Mag</th><th class="num">DPS</th><th class="num">Buy</th><th class="num">Sell</th></tr></thead>
      <tbody>${ws.map(w => `<tr><td style="width:40px">${iconImg(w.code, 34)}</td>
        <td><b>${esc(w.name)}</b></td>
        <td>${esc(w.type || '—')}</td><td style="color:${rc(w.rarity)}">${rr(w.rarity)}</td>
        <td class="num">${w.dmg ?? '—'}</td><td class="num">${w.rpm ? Math.round(w.rpm) : '—'}</td><td class="num">${w.head ?? '—'}</td><td class="num">${w.mag ?? '—'}</td>
        <td class="num" style="color:var(--gold)"><b>${w.dmg && w.rpm ? Math.round(w.dmg * w.rpm / 60) : '—'}</b></td>
        <td class="num dim">${usd(w.buy)}</td><td class="num dim">${usd(w.sell)}</td></tr>`).join('')}</tbody></table></div>
      <div class="foot">Sorted by body-shot DPS (dmg × rpm ÷ 60). Head column = headshot damage.</div></div>`;
    return;
  }
  if (state.vaultTab === 'locations') {
    if (!state.locs) { state.locs = await api('/api/locations'); }
    const locs = state.locs || [];
    body.innerHTML = `<div class="grid c2">${locs.map(l => `
      <div class="card loc-card">
        <div class="loc-head">
          ${l.slug ? `<img class="loc-map" src="/locations/${esc(l.slug)}.svg" onerror="this.outerHTML=''" alt="">` : ''}
          <div><b class="loc-name">${esc(l.name)}</b>
            <div class="foot">${esc(l.type)}${l.clan ? ' · <span style="color:var(--gold)">CLAN territory</span>' : ''}</div></div>
        </div>
        ${l.desc ? `<div class="foot" style="margin:6px 0">${esc(l.desc)}</div>` : ''}
        ${(l.inside||[]).length ? `<div class="loc-block"><b>Inside</b>${l.inside.map(x => `<div class="loc-row">${x.alarmed ? '<span class="loc-alarm">⚠ alarmed</span>' : ''}${esc(x.text)}</div>`).join('')}</div>` : ''}
        ${(l.bring||[]).length ? `<div class="loc-block"><b>Bring</b><div class="loc-kit">${l.bring.map(b => `<span class="kit-item" title="${esc(b.why)}">${iconImg(b.id, 20)}${esc(b.item)}${b.count > 1 ? ` ×${b.count}` : ''}${b.optional ? ' <i>(opt)</i>' : ''}</span>`).join('')}</div></div>` : ''}
        ${(l.loot||[]).length ? `<div class="loc-block"><b>Loot</b><div class="loc-kit">${l.loot.slice(0, 12).map(c => `<span class="kit-item" title="${esc(state.itemMap[c]?.name || c)}">${iconImg(c, 20)}<span class="dim" style="font-size:10.5px">${esc(state.itemMap[c]?.name || c)}</span></span>`).join('')}${l.loot.length > 12 ? `<span class="dim">+${l.loot.length - 12}</span>` : ''}</div></div>` : ''}
        <div class="foot" style="margin-top:8px">${l.safes ? l.safes + ' safes · ' : ''}${l.doors ? l.doors + ' doors · ' : ''}${l.boxes ? l.boxes + ' boxes' : ''}${l.vault ? ' · <span style="color:var(--gold)">VAULT</span>' : ''}</div>
      </div>`).join('')}</div>`;
    return;
  }
  if (state.vaultTab === 'cargo') {
    const cargo = state.gd.cargo || [];
    body.innerHTML = `<div class="card"><h3>${ic('box')} Cargo values</h3>
      <div style="overflow-x:auto"><table class="tbl"><thead><tr><th>Cargo</th><th>Rarity</th>${(cargo[0]?.cells||[]).map((_,i)=>`<th class="num">${['N1','N2','N3','N4','N5','Bonus',''][i]||''}</th>`).join('')}</tr></thead>
      <tbody>${cargo.map(c => `<tr><td><b>${esc(c.name)}</b></td>
        <td style="color:${RARITY_C[c.rarity?.[0].toUpperCase()+c.rarity?.slice(1)]||'#9aa3b2'}">${esc(c.rarity||'—')}</td>
        ${(c.cells||[]).map(x => `<td class="num dim">${esc(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></div>`;
    return;
  }
  // items tab
  body.innerHTML = `
    <div class="vault-bar">
      <input class="inp" id="vq" placeholder="Search name or code…" value="${esc(state.vaultQ)}">
      <select class="inp" id="vg"><option value="all">All groups</option>
        ${(state.items.groups||[]).map(g => `<option value="${g}" ${state.vaultGroup===g?'selected':''}>${g}</option>`).join('')}</select>
      <select class="inp" id="vr"><option value="all">All rarities</option>
        ${Object.keys(RARITY_C).map(r => `<option ${state.vaultRarity===r?'selected':''}>${r}</option>`).join('')}</select>
    </div>
    <div class="card" style="margin-top:12px"><div style="overflow-x:auto">
      <table class="tbl" id="vault-tbl"></table>
    </div><div class="foot" id="vault-count"></div>
    <div class="foot">Sell prices = fence payout at Notoriety 1–5. Source: game files via robrunstatus.com</div></div>`;
  $('#vq').oninput = e => { state.vaultQ = e.target.value; drawVaultTable(); };
  $('#vg').onchange = e => { state.vaultGroup = e.target.value; drawVaultTable(); };
  $('#vr').onchange = e => { state.vaultRarity = e.target.value; drawVaultTable(); };
  drawVaultTable();
}
function drawVaultTable() {
  const tbl = $('#vault-tbl'); if (!tbl) return;
  const q = state.vaultQ.toLowerCase();
  const list = (state.items.items||[])
    .filter(i => (state.vaultGroup === 'all' || i.group === state.vaultGroup)
      && (state.vaultRarity === 'all' || i.rarity === state.vaultRarity)
      && (!q || i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q)))
    .slice(0, 300);
  $('#vault-count').textContent = `${list.length} shown of ${state.items.count}`;
  tbl.innerHTML = `<thead><tr><th></th><th>Item</th><th>Group</th><th>Rarity</th><th>Size</th><th>Base $</th><th>N1</th><th>N2</th><th>N3</th><th>N4</th><th>N5</th></tr></thead>
    <tbody>${list.map(i => `<tr>
      <td style="width:40px">${iconImg(i.code, 34)}</td>
      <td><b>${esc(i.name)}</b>${i.variant ? ` <span class="isub">${esc(i.variant.replace(/·$/,''))}</span>` : ''}${i.desc ? `<div class="idesc">${esc(i.desc)}</div>` : ''}</td>
      <td>${esc(i.group)}</td>
      <td style="color:${RARITY_C[i.rarity]||'#9aa3b2'}">${esc(i.rarity)}</td>
      <td class="mono">${esc(i.size||'—')}${i.stack>1?` ×${i.stack}`:''}</td>
      <td class="num">${usd(i.value)}</td>
      ${[1,2,3,4,5].map(n => `<td class="num dim">${usd(i.sell['n'+n])}</td>`).join('')}
    </tr>`).join('')}</tbody>`;
}

/* ================= TOOLS ================= */
const BET_TYPES = [
  ['Straight (single number)', 35, 1], ['Split (2 numbers)', 17, 2], ['Street (3 numbers)', 11, 3],
  ['Corner (4 numbers)', 8, 4], ['Line (6 numbers)', 5, 6], ['Dozen / Column', 2, 12],
  ['Red / Black', 1, 18], ['Even / Odd', 1, 18], ['1–18 / 19–36', 1, 18]];
const TOOL_TABS = [
  ['scan', 'Scanner', 'backpack_4', 'Read your bag', 1],
  ['haul', 'Haul', 'drugs_bag_1', 'Price the whole bag'],
  ['grow', 'Grow', 'bush_mature_1', 'Bush income per hour'],
  ['lab', 'Lab', 'meth_lab_1', 'Cook economics'],
  ['clan', 'Wars', 'clan_alarm_1', 'Territory P&L'],
  ['raid', 'Raid', 'decoder_3', 'Decoders needed'],
  ['jail', 'Jail', 'police_badge_1', 'Grades & shipments'],
  ['roulette', 'Wheel', 'roulette_chip_100', 'EV math'],
  ['timers', 'Timers', 'personal_alarm_1', 'Grow · cargo · cook'],
  ['server', 'Server', 'police_radio_1', 'Federal raid ETA'],
  ['exports', 'More', 'journal_1', 'Alerts & exports']];

/* ---- interactive building blocks ---- */
function pickCard({ icon, name, sub, sel, group, val, tog }) {
  return `<div class="pick ${sel ? 'sel' : ''} ${tog ? 'tog' : ''}" data-pick="${group || ''}" data-val="${val ?? ''}" data-tog="${tog ? 1 : ''}">
    ${icon ? `<img src="/icons/${icon}.webp" alt="" onerror="this.remove()">` : ''}
    <b>${name}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
}
function stepper(id, val, min = 0, max = 99, step = 1) {
  return `<div class="stepper"><button type="button" data-step="${-step}" data-for="${id}">−</button><input id="${id}" type="number" min="${min}" max="${max}" value="${val}"><button type="button" data-step="${step}" data-for="${id}">+</button></div>`;
}
function notoPicker(id, val = 1) {
  return `<div class="noto" id="${id}" data-val="${val}">${[1, 2, 3, 4, 5].map(n =>
    `<button type="button" class="lvl ${n <= val ? 'on' : ''}" data-lvl="${n}" title="Notoriety ${n}"><i style="--l:${n}"></i>${n}</button>`).join('')}</div>`;
}
function hero(icon, title, sub, stat = '') {
  return `<div class="hero"><img src="/icons/${icon}.webp" alt="" onerror="this.remove()"><div class="hero-txt"><h3>${title}</h3><p>${sub}</p></div>${stat}</div>`;
}
function mixbar(p) {
  const cols = ['var(--blue)', '#9d7aff', 'var(--gold)'], names = ['Uncommon', 'Epic', 'Legendary'];
  return `<div class="mixbar">${p.map((x, i) => `<span style="width:${Math.max(2, x * 100)}%;background:${cols[i]}" title="${names[i]} ${(x * 100).toFixed(0)}%"></span>`).join('')}</div>`;
}
function bindPicks(root, group, cb) {
  root.querySelectorAll(`[data-pick="${group}"]`).forEach(el => el.onclick = () => {
    root.querySelectorAll(`[data-pick="${group}"]`).forEach(e => e.classList.remove('sel'));
    el.classList.add('sel'); cb(el.dataset.val);
  });
}
function bindTogs(root, cb) {
  root.querySelectorAll('[data-tog]').forEach(el => el.onclick = () => { el.classList.toggle('sel'); cb(el.dataset.val, el.classList.contains('sel')); });
}
function bindSteppers(root, cb) {
  root.querySelectorAll('[data-step]').forEach(b => b.onclick = () => {
    const inp = $('#' + b.dataset.for); if (!inp) return;
    inp.value = Math.max(+inp.min || 0, Math.min(+inp.max || 9999, (+inp.value || 0) + +b.dataset.step));
    inp.dispatchEvent(new Event('input')); cb && cb();
  });
}
function bindNoto(root, cb) {
  root.querySelectorAll('.noto').forEach(np => np.querySelectorAll('.lvl').forEach(b => b.onclick = () => {
    np.dataset.val = b.dataset.lvl;
    np.querySelectorAll('.lvl').forEach(x => x.classList.toggle('on', +x.dataset.lvl <= +b.dataset.lvl));
    cb && cb(+b.dataset.lvl);
  }));
}
const notoVal = id => +($('#' + id)?.dataset.val || 1);

async function renderTools() {
  const v = $('#view-tools');
  if (!state.items) state.items = await api('/api/items');
  if (!state.gd) state.gd = await api('/api/gamedata');
  state.timers = await api('/api/timers') || state.timers;
  v.innerHTML = `
    <div class="view-head"><h2>TOOLS</h2><span class="sub">Calculators, timers and exports</span></div>
    <div class="tool-bar">
      ${TOOL_TABS.map(([k, l, icn, sub, pro]) => `<div class="tool-tab ${state.toolTab === k ? 'on' : ''}" data-ttab="${k}" title="${esc(sub)}">
        ${pro && !isPro() ? '<i class="pro-tag">PRO</i>' : ''}
        <img src="/icons/${icn}.webp" alt="" onerror="this.remove()"><b>${l}</b></div>`).join('')}
    </div>
    <div id="tool-body"></div>`;
  v.querySelectorAll('[data-ttab]').forEach(b => b.onclick = () => { state.toolTab = b.dataset.ttab; renderTools(); });
  const body = $('#tool-body');
  const list = state.items.items || [];

  /* ---- BAG SCANNER: screenshot the game, icon-match every slot ---- */
  if (state.toolTab === 'scan') {
    const byCode = Object.fromEntries(list.map(i => [i.code, i]));
    const NUM_RAR = { Common: 1, Uncommon: 2, Rare: 3, Epic: 4, Legendary: 5, Exotic: 6, Unique: 6 };
    body.innerHTML = `
      <div class="card">
        ${hero('backpack_4', 'Bag scanner', 'Open your bag in-game (TAB), hit scan — every slot is read, named and priced. No typing.')}
        <div class="scanbar">
          <button class="btn primary" id="scan-go">Scan my bag</button>
          <span class="sub" id="scan-status">Game must be windowed or borderless — exclusive fullscreen can't be captured.</span>
        </div>
        <div id="scan-shot"></div>
        <div id="scan-res"></div>
      </div>`;
    const status = t => $('#scan-status').innerHTML = t;
    const drawRes = groups => {
      $('#scan-res').innerHTML = groups.length ? `
        <table class="tbl scanres"><thead><tr><th></th><th>Item</th><th>Rarity</th><th>Match</th><th>Sell</th><th>Qty</th></tr></thead>
        <tbody>${groups.map((g, i) => `<tr>
          <td>${iconImg(g.item.code, 34)}</td>
          <td><b>${esc(g.item.name)}</b>${g.unsure ? ' <span class="tkind">rarity?</span>' : ''}${g.others.length ? `<div class="sub" style="font-size:11px">could also be: ${g.others.map(o => esc(o.name)).join(', ')}</div>` : ''}</td>
          <td style="color:${RARITY_C[g.item.rarity] || '#9aa3b2'}">${esc(g.item.rarity)}</td>
          <td class="num">${Math.round(g.score * 100)}%</td>
          <td class="num">${usd((g.item.sell && g.item.sell['n' + (state.haulNoto || 1)]) || g.item.value || 0)}</td>
          <td>${stepper('scan-q' + i, g.count, 1, 999)}</td>
        </tr>`).join('')}</tbody></table>
        <div class="scanbar" style="margin-top:12px">
          <button class="btn primary" id="scan-send">Send to Haul</button>
          <span class="sub">${groups.length} item${groups.length === 1 ? '' : 's'} read — bump the qty if a stack held more than one.</span>
        </div>` : '';
      bindSteppers(body);
      if ($('#scan-send')) $('#scan-send').onclick = () => {
        groups.forEach((g, i) => {
          const qty = +($('#scan-q' + i)?.value || g.count);
          const ex = state.haul.find(h => h.code === g.item.code);
          if (ex) ex.qty += qty; else state.haul.push({ code: g.item.code, qty });
        });
        localStorage.setItem('lf_haul', JSON.stringify(state.haul));
        state.toolTab = 'haul'; renderTools();
      };
    };
    if (state.scanRes) { drawRes(state.scanRes); status('Last scan — hit <b>Scan my bag</b> for a fresh read.'); }
    $('#scan-go').onclick = async () => {
      if (!isPro()) { upgradeModal('The bag scanner'); return; }
      const btn = $('#scan-go'); btn.disabled = true;
      try {
        status('Capturing the game window…');
        const r = await api('/api/scan');
        if (r && r.upgrade) { upgradeModal('The bag scanner'); return; }
        if (!r || !r.ok) { status(r && r.error || 'capture failed'); return; }
        const img = await createImageBitmap(await (await fetch(r.url)).blob());
        $('#scan-shot').innerHTML = `<img src="${r.url}" class="scanshot" alt="capture">`;
        status('Recognizing icons…');
        await new Promise(r2 => setTimeout(r2, 30));
        const t1 = performance.now();
        const minScore = 0.7;
        let hits = [];
        const gridRes = window.RRGrid ? RRGrid.read(img, (part, o) => RRIcons.scan(part, Object.assign({}, o, { minScore, wantColour: true })), null) : null;
        if (gridRes && gridRes.panels.length) {
          hits = gridRes.hits;
          // blob scan adds whatever the grid read missed — dedupe by box overlap, not grid bounds
          const overlaps = b => hits.some(h => {
            const a = h.box, ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
            return ix > 0 && iy > 0 && (ix * iy) / Math.min(a.w * a.h, b.w * b.h) > 0.35;
          });
          for (const h of (RRIcons.scan(img, { minScore }).hits || [])) if (!overlaps(h.box)) hits.push(h);
        } else {
          hits = (RRIcons.scan(img, { minScore }).hits || []);
        }
        // group sprite matches into items; cell colour picks the rarity
        const groups = new Map();
        for (const h of hits) {
          let items = (h.ids || []).map(id => byCode[id]).filter(Boolean);
          if (!items.length) continue;
          const all = items;
          const picked = RRIcons.pickRarity(h.colour, items.map(i => NUM_RAR[i.rarity] || 0));
          if (picked) { const same = items.filter(i => (NUM_RAR[i.rarity] || 0) === picked); if (same.length) items = same; }
          const item = items[0];
          const key = items.map(i => i.code).join(',');
          const g = groups.get(key) || { item, count: 0, score: 0, others: all.filter(o => !items.includes(o)), unsure: !picked && new Set(items.map(i => i.rarity)).size > 1 };
          g.count++; g.score = Math.max(g.score, h.score || 0);
          groups.set(key, g);
        }
        state.scanRes = [...groups.values()].sort((a, b) => b.item.sell?.n5 - a.item.sell?.n5 || 0);
        drawRes(state.scanRes);
        const ms = Math.round(performance.now() - t1);
        const noGrid = !(gridRes && gridRes.panels.length);
        status(state.scanRes.length ? `<b>${state.scanRes.length} items</b> read in ${ms} ms${noGrid ? ' — no bag grid found, these are HUD icons and may be off. Open the bag for a clean read' : ' — check the list, then send to Haul'}.`
          : `Nothing recognized (${ms} ms) — open the <b>bag</b> (TAB) or a <b>storage</b> so item icons are on screen, then scan again.`);
      } catch (e) { status('Scan failed: ' + esc(e.message || e)); }
      finally { btn.disabled = false; }
    };
    return;
  }

  /* ---- HAUL CALC: multi-item, qty, notoriety ---- */
  if (state.toolTab === 'haul') {
    body.innerHTML = `<div class="grid c2">
      <div class="card"><h3>${ic('cash')} Haul calculator</h3>
        <div class="sub" style="font-size:12px;color:var(--txt-faint);margin-bottom:10px">Price your whole bag — add items, set Notoriety, get the fence total.</div>
        <div class="field"><label>Add item</label><input id="haul-q" placeholder="Type to search…" list="haul-items"><datalist id="haul-items"></datalist></div>
        <div class="field"><label>Notoriety — higher heat, better price</label>${notoPicker('haul-n', state.haulNoto || 1)}</div>
        <div id="haul-list"></div>
      </div>
      <div class="card accent"><h3>${ic('gem')} Fence total</h3><div id="haul-total"></div>
        <div class="hr"></div><div class="sub" style="font-size:12px;color:var(--txt-faint)">Check <b>Vault → Collections</b> first — some pieces are worth far more packed in a crate than fenced loose.</div></div>
    </div>`;
    $('#haul-items').innerHTML = list.map(i => `<option value="${esc(i.name)}|${esc(i.code)}">`).join('');
    $('#haul-q').onchange = () => {
      const [name, code] = $('#haul-q').value.split('|');
      const it = list.find(i => i.code === (code || '').trim()) || list.find(i => i.name.toLowerCase() === name.toLowerCase().trim());
      if (it) { state.haul.push({ code: it.code, qty: 1 }); localStorage.setItem('lf_haul', JSON.stringify(state.haul)); drawHaul(); }
      $('#haul-q').value = '';
    };
    bindNoto(body, n => { state.haulNoto = n; drawHaul(); });
    drawHaul();
    return;
  }

  /* ---- GROW ROOM — 6 slots per table, each slot its own rarity ---- */
  if (state.toolTab === 'grow') {
    const gd = state.gd;
    const G = JSON.parse(localStorage.getItem('lf_grow') || '{}');
    const BUSH_IC = ['bush_drugs_1', 'bush_drugs_2', 'bush_drugs_3'];
    const SLOTS_PER_TABLE = 6;
    const PARTS = [['fan', 'Fan', '+12% speed', 'fan_1', 25000], ['pump', 'Water Pump', '+14%', 'water_pump_2', 70000], ['uv', 'UV Lamp', '+24%', 'uv_lamp_3', 250000]];
    const RAR = ['var(--blue)', '#9d7aff', 'var(--gold)'];
    body.innerHTML = `<div class="grid c2">
      <div class="card">
        ${hero('narco_farm_1', 'Grow room income', 'Every table holds 6 plant slots — mix rarities however you grow them.')}
        <div class="field"><label>Tables</label>
          <div class="picks" style="grid-template-columns:repeat(6,1fr)" id="gr-tables">${[1,2,3,4,5,6].map(n=>
            pickCard({ icon:'cargo_charge_workbench_garden_bed', name:`${n}`, sub:`${n*6} slots`, sel:n===(G.n||1), group:'tables', val:n })).join('')}</div></div>
        <div class="field"><label>Plants per rarity — <span id="gr-cap"></span></label>
          <div class="mixrow">${(gd.bushes||[]).map((b,i)=>`
            <div class="mixitem" style="--c:${RAR[i]}"><small>${esc(b.bush)}</small>${stepper(`gr-slot${i}`, G['slot'+i] ?? (i===0?6:0), 0, 36)}
              <small style="text-transform:none;letter-spacing:0">${usd(b.harvestMin)}–${usd(b.harvestMax)}/harvest</small></div>`).join('')}</div></div>
        <div class="field"><label>Table parts — combine freely</label><div class="picks" id="gr-parts">${PARTS.map(([k,n,s,icn,cost])=>
          pickCard({ icon:icn, name:n, sub:`${s} · ${usd(cost)}`, sel:G[k]||false, tog:true, val:k })).join('')}</div></div>
        <div class="form-row">
          <div class="field"><label>Playtime h/day</label>${stepper('gr-hpd', G.hpd ?? 4, 1, 24)}</div>
          <div class="field"><label>Notoriety</label>${notoPicker('gr-nt', G.nt || 1)}</div>
        </div>
        <div id="gr-out"></div>
      </div>
      <div class="card"><h3>${ic('clock')} Upgrade table</h3>
        <table class="tbl"><thead><tr><th>Upgrades</th><th>Speed</th><th>Per harvest</th><th>Cost</th></tr></thead>
        <tbody>${(gd.upgrades||[]).map(u=>`<tr><td>${esc(u.name)}</td><td class="num">${esc(u.speedup)}</td><td class="num">${esc(u.timePerHarvest)}</td><td class="num">${usd(u.cost)}</td></tr>`).join('')}</tbody></table>
        <div class="hr"></div><h3>${ic('gem')} Bushes</h3>
        <table class="tbl"><thead><tr><th>Bush</th><th>Bags</th><th>Harvest N1</th><th>Mature cargo</th></tr></thead>
        <tbody>${(gd.bushes||[]).map(b=>`<tr><td>${esc(b.bush)}</td><td class="num">${esc(b.bags)}</td><td class="num">${usd(b.harvestMin)}–${usd(b.harvestMax)}</td><td class="num">${usd(b.matureCargo)}</td></tr>`).join('')}</tbody></table>
      </div>
    </div>`;
    const partsOn = () => { const s={}; body.querySelectorAll('#gr-parts [data-tog]').forEach(e=>s[e.dataset.val]=e.classList.contains('sel')); return s; };
    const upd = () => {
      const nTables = +(body.querySelector('#gr-tables .sel')?.dataset.val ?? 1);
      const cap = nTables * SLOTS_PER_TABLE;
      const s = partsOn();
      const mask = (s.fan?1:0) | (s.pump?2:0) | (s.uv?4:0);
      const u = gd.upgrades[mask] || gd.upgrades[0];
      const nt = notoVal('gr-nt');
      const slots = [0,1,2].map(i => Math.min(cap, Math.max(0, +($('#gr-slot'+i)?.value || 0))));
      slots.forEach((x,i) => $('#gr-slot'+i).value = x);
      const planted = slots.reduce((a,b)=>a+b,0);
      $('#gr-cap').textContent = `${planted}/${cap} slots planted`;
      localStorage.setItem('lf_grow', JSON.stringify({ n:nTables, ...s, slot0:slots[0], slot1:slots[1], slot2:slots[2], hpd:+$('#gr-hpd').value, nt }));
      const mins = ({'1 h':60,'52 min 48 s':52.8,'51 min 36 s':51.6,'45 min 36 s':45.6,'44 min 24 s':44.4,'38 min 24 s':38.4,'37 min 12 s':37.2,'30 min':30})[u.timePerHarvest] || 60;
      const mult = nt === 1 ? 1 : 1.5;
      // each slot harvests its own rarity's yield on the table's cycle
      const perHour = gd.bushes.reduce((a,b,i) => a + (b.harvestMin + b.harvestMax) / 2 * mult * slots[i], 0) / (mins / 60);
      const hpd = +($('#gr-hpd')?.value || 4);
      const wipeTs = state.status?.nextWipe?.[state.myServer?.region === 'us_0' ? 'us' : 'eu'];
      const daysLeft = wipeTs ? Math.max(0, (new Date(wipeTs) - Date.now()) / 86400e3) : null;
      const session = perHour * hpd;
      const setup = u.cost * nTables;
      const wipeTotal = daysLeft != null ? session * daysLeft - setup : null;
      $('#gr-out').innerHTML = `<div class="big">${usd(Math.round(perHour))}/h</div>
        <div class="foot">${planted} plants on ${nTables} table${nTables>1?'s':''} · ${u.timePerHarvest}/harvest · setup ${usd(setup)}</div>
        <div class="hr"></div>
        <div class="kv"><span>Per day (${hpd}h)</span><b>${usd(Math.round(session))}</b></div>
        ${wipeTotal != null ? `<div class="kv"><span>Until wipe (${daysLeft.toFixed(1)}d)</span><b style="color:var(--green)">${usd(Math.max(0, Math.round(wipeTotal)))} net</b></div>` : ''}`;
    };
    bindPicks(body, 'tables', upd);
    bindTogs(body.querySelector('#gr-parts'), upd);
    bindSteppers(body, upd);
    bindNoto(body, upd);
    ['gr-slot0','gr-slot1','gr-slot2','gr-hpd'].forEach(id => $('#'+id).oninput = upd);
    upd();
    return;
  }

  /* ---- METH LAB: full cook economics (values from game data) ---- */
  if (state.toolTab === 'lab') {
    const L = JSON.parse(localStorage.getItem('lf_lab') || '{}');
    const g = (k, d) => L[k] ?? d;
    const TIERS = [['15', 'Tier I', '15 min/batch · 4 slots'], ['8.833', 'Tier II', '8m50s · 6 slots'], ['5.617', 'Tier III', '5m37s · 8 slots']];
    const PRODS = [['crystal', 'Crystals', 'lab_crystal_1', 'sell to smuggler'], ['concentrate', 'Concentrate', 'soft_crystal_1', 'sell early'], ['powder', 'Powder', 'drugs_bag_2', 'sell to fence']];
    const UPS = [['evap', 'Evaporator', '−11.7% freeze', 'cargo_charge_workbench_upgrade_evaporator_1', 140000],
                 ['refr', 'Refrigerant', '−13% freeze', 'cargo_charge_workbench_upgrade_refrigerant_1', 350000],
                 ['bldg', 'Lab building', '−20% cycle', 'meth_lab_1', 0],
                 ['owned', 'Already paid', 'skip setup cost', 'cash_1', 0]];
    body.innerHTML = `<div class="grid c2">
      <div class="card">
        ${hero('meth_lab_1', 'Chemical Lab', 'Reagents in, crystals out. Smoke gives a running lab away.')}
        <div class="flow">
          <div class="node"><img src="/icons/reagents_1.webp"><b>Reagents</b></div><i>→</i>
          <div class="node"><img src="/icons/cargo_production_workbench_1.webp"><b>Reactor</b></div><i>→</i>
          <div class="node"><img src="/icons/soft_crystal_1.webp"><b>Concentrate</b></div><i>→</i>
          <div class="node"><img src="/icons/cargo_charge_workbench_lab_freezer_1.webp"><b>Freezer</b></div><i>→</i>
          <div class="node"><img src="/icons/lab_crystal_1.webp"><b>Crystal</b></div><i>→</i>
          <div class="node"><img src="/icons/drugs_bag_2.webp"><b>Powder</b></div>
        </div>
        <div class="field"><label>Reagent Canisters — $20k raw each</label>
          <div class="picks"><div class="pick wide"><img src="/icons/reagents_1.webp"><b>Canisters</b>${stepper('lb-c', g('c',4), 0)}</div>
          <div class="pick wide"><img src="/icons/reagents_2.webp"><b>Quality</b><small>$30k each</small>${stepper('lb-q', g('q',0), 0)}</div></div></div>
        <div class="field"><label>Reactor</label><div class="picks" id="lb-tier">${TIERS.map(([v,n,s],i)=>
          pickCard({ icon:`cargo_production_workbench_${i+1}`, name:n, sub:s, sel:g('tier','15')==v, group:'tier', val:v })).join('')}</div></div>
        <div class="field"><label>Sell as</label><div class="picks" id="lb-form">${PRODS.map(([v,n,icn,s])=>
          pickCard({ icon:icn, name:n, sub:s, sel:g('form','crystal')==v, group:'form', val:v })).join('')}</div></div>
        <div class="field"><label>Upgrades</label><div class="picks four" id="lb-ups">${UPS.map(([k,n,s,icn,cost])=>
          pickCard({ icon:icn, name:n, sub:s + (cost ? ` · ${usd(cost)}` : ''), sel:g(k, k==='bldg'), tog:true, val:k })).join('')}</div></div>
        <div class="form-row">
          <div class="field"><label>Freezer slots</label>${stepper('lb-slots', g('slots',4), 4, 8)}</div>
          <div class="field"><label>Freeze time (min)</label>${stepper('lb-freeze', g('freeze',30), 1)}</div>
        </div>
        <div class="field"><label>Notoriety</label>${notoPicker('lb-nt', g('nt',1))}</div>
        <div class="field"><label>Crystal odds — quality reagents skew the roll</label>
          <div class="mixrow">
            <div class="mixitem" style="--c:var(--blue)"><small>Uncommon</small>${stepper('lb-pu', g('pu',70), 0, 100)}</div>
            <div class="mixitem" style="--c:#9d7aff"><small>Epic</small>${stepper('lb-pe', g('pe',25), 0, 100)}</div>
            <div class="mixitem" style="--c:var(--gold)"><small>Legendary</small>${stepper('lb-pl', g('pl',5), 0, 100)}</div>
          </div>
          <div id="lb-mix"></div>
        </div>
        <input id="lb-step" type="hidden" value="${g('step','15')}">
      </div>
      <div class="card accent"><h3>${ic('gem')} Batch economics</h3><div id="lb-out"></div></div>
    </div>`;
    const LAB = { concentrate:[10000,15000,25000], crystal:[30000,45000,75000], powder:[1000,2000,4000],
      raw:{canister:20000,quality:30000}, smuggler:[0,.05,.10,.15,.25], fence:[0,.10,.20,.35,.50],
      base:390000, freezer:{4:0,6:120000,8:350000}, evap:140000, refr:350000 };
    const togOn = k => body.querySelector(`#lb-ups [data-val="${k}"]`)?.classList.contains('sel');
    const selVal = grp => body.querySelector(`#lb-${grp} .sel`)?.dataset.val;
    const upd = () => {
      const o = { c:+$('#lb-c').value||0, q:+$('#lb-q').value||0, tier:selVal('tier')||'15', slots:+$('#lb-slots').value||4,
        form:selVal('form')||'crystal', nt:notoVal('lb-nt'), step:+$('#lb-step').value||15, freeze:+$('#lb-freeze').value||30,
        pu:+$('#lb-pu').value||0, pe:+$('#lb-pe').value||0, pl:+$('#lb-pl').value||0,
        evap:togOn('evap'), refr:togOn('refr'), bldg:togOn('bldg'), owned:togOn('owned') };
      localStorage.setItem('lf_lab', JSON.stringify(o));
      $('#lb-step').value = o.tier;
      const p=[o.pu,o.pe,o.pl].map(x=>Math.max(0,x)); const s=p[0]+p[1]+p[2]||1; p.forEach((x,i)=>p[i]=x/s);
      const per = ({'15':4,'8.833':6,'5.617':8})[o.tier] || 4;
      const pq=[0,p[0]+p[1],p[2]];
      const count=[0,1,2].map(i=>(o.c*p[i]+o.q*pq[i])*per);
      const total=(o.c+o.q)*per;
      const lvl=o.nt-1;
      const value = f => f==='powder' ? count.reduce((a,x,i)=>a+x*LAB.powder[i]*4,0)*(1+LAB.fence[lvl])
                                     : count.reduce((a,x,i)=>a+x*LAB[f][i],0)*(1+LAB.smuggler[lvl]);
      const raw=(o.c*LAB.raw.canister+o.q*LAB.raw.quality)*(1+LAB.smuggler[lvl]);
      const step=(o.step)*(o.bldg?0.8:1);
      const reactor=total*step;
      let fz=o.freeze*(o.evap?0.883:1)*(o.refr?0.87:1)*(o.bldg?0.8:1);
      let minutes=reactor;
      if (o.form!=='concentrate' && total>0) { const loads=Math.ceil(total/o.slots); minutes+=fz+(loads-1)*Math.max(0,fz-o.slots*step); }
      const setup=o.owned?0:LAB.base+LAB.freezer[o.slots]+(o.evap?LAB.evap:0)+(o.refr?LAB.refr:0);
      const gain=value(o.form)-raw;
      $('#lb-out').innerHTML = `
        <div class="big">${usd(Math.round(value(o.form)))}</div><div class="foot">per batch (${total} product)</div>
        <div class="hr"></div>
        <div class="kv"><span>Raw reagent value</span><b>${usd(Math.round(raw))}</b></div>
        <div class="kv"><span>Gain vs selling raw</span><b style="color:${gain>=0?'var(--green)':'var(--red)'}">${usd(Math.round(gain))}</b></div>
        <div class="kv"><span>Batch time</span><b>${hhmmss(minutes*60)}</b></div>
        <div class="kv"><span>Per lab-hour</span><b>${minutes>0?usd(Math.round(value(o.form)*60/minutes)):'—'}</b></div>
        ${setup?`<div class="kv"><span>Setup cost</span><b>${usd(setup)}</b></div>
        <div class="kv"><span>Batches to break even</span><b>${gain>0?Math.ceil(setup/gain):'never'}</b></div>`:''}
        <div class="hr"></div><div class="foot">Expected mix: ${count.map((x,i)=>`${['Uncommon','Epic','Legendary'][i]} ${x.toFixed(1)}`).join(' · ')}</div>`;
      const mx = $('#lb-mix'); if (mx) mx.innerHTML = mixbar(p);
    };
    bindPicks(body, 'tier', upd);
    bindPicks(body, 'form', upd);
    bindTogs(body.querySelector('#lb-ups'), upd);
    bindSteppers(body, upd);
    bindNoto(body, upd);
    ['lb-c','lb-q','lb-slots','lb-freeze','lb-pu','lb-pe','lb-pl'].forEach(id => { const el=$('#'+id); el.oninput=upd; });
    upd();
    return;
  }

  /* ---- CLAN WARS ---- */
  if (state.toolTab === 'clan') {
    const CLAN = [
      { id:'t1', name:'Tier I', r:2, what:'Cafés, pharmacies, convenience, gun, equipment & electronics stores, Reef & Seasons hotels', n:15, bet:50000, reward:250000, team:3 },
      { id:'t2', name:'Tier II', r:4, what:'Gas station, strip club, jewelry stores', n:4, bet:100000, reward:500000, team:6 },
      { id:'t3', name:'Tier III', r:5, what:'Bank, gallery, Grand Hotel', n:3, bet:200000, reward:900000, team:12 }];
    const C = JSON.parse(localStorage.getItem('lf_clan') || '{}');
    body.innerHTML = hero('clan_alarm_1', 'Clan war chest', 'Capture businesses, bet on the defense — the board tracks your winnings tier by tier.') +
      `<div class="grid c3">${CLAN.map(t => `
      <div class="card set-card tier-${t.r}"><div class="set-head"><b>${t.name}</b><span class="pill dim">${t.team}v${t.team}</span><span class="mono" style="margin-left:auto;color:var(--gold)">${usd(t.reward)}</span></div>
        <div class="foot" style="margin-bottom:8px">${esc(t.what)} <b>(${t.n})</b></div>
        <div class="counters">
          <div><small>Wins</small>${stepper(`cw-${t.id}`, C[t.id]?.w||0, 0)}</div>
          <div><small>Losses</small>${stepper(`cl-${t.id}`, C[t.id]?.l||0, 0)}</div>
          <div><small>Held</small>${stepper(`ch-${t.id}`, C[t.id]?.h||0, 0, t.n)}</div>
        </div>
        <div class="field"><label>Your bet (min ${usd(t.bet)})</label>${stepper(`cb-${t.id}`, C[t.id]?.bet||t.bet, t.bet, 9999999, 50000)}</div>
      </div>`).join('')}</div>
      <div class="card accent" style="margin-top:14px"><h3>${ic('cash')} War chest</h3><div id="clan-out"></div></div>`;
    const upd = () => {
      let rewards=0, bets=0, held=0;
      const st={};
      for (const t of CLAN) {
        const w=+$('#cw-'+t.id).value||0, l=+$('#cl-'+t.id).value||0, h=+$('#ch-'+t.id).value||0, bet=Math.max(t.bet,+$('#cb-'+t.id).value||t.bet);
        st[t.id]={w,l,h,bet};
        rewards+=w*t.reward; bets+=(w+l)*bet; held+=h;
      }
      localStorage.setItem('lf_clan', JSON.stringify(st));
      $('#clan-out').innerHTML = `<div class="big" style="color:${rewards-bets>=0?'var(--green)':'var(--red)'}">${usd(rewards-bets)}</div>
        <div class="foot">${usd(rewards)} won · ${usd(bets)} wagered · ${held} businesses held</div>`;
    };
    CLAN.forEach(t => ['cw-','cl-','ch-','cb-'].forEach(pre => { const el=$('#'+pre+t.id); el.oninput=upd; }));
    bindSteppers(body);
    upd();
    return;
  }

  /* ---- RAID CALC ---- */
  if (state.toolTab === 'raid') {
    const gd = state.gd;
    body.innerHTML = `<div class="grid c2">
      <div class="card">
        ${hero('decoder_3', 'Raid planner', 'Pick the base, set its fuses → decoders to bring.')}
        <div class="field"><label>Building</label><select id="rd-b">${(gd.buildings||[]).map((b,i)=>`<option value="${i}">${esc(b.name)} (${esc(b.type)})</option>`).join('')}</select></div>
        <div class="field"><label>Fuses installed</label>${stepper('rd-f', 0, 0, 10)}</div>
        <div id="rd-out"></div>
      </div>
      <div class="card"><h3>${ic('key')} Reference</h3>
        <h3 style="margin-top:2px">${ic('flag')} Fuses</h3>
        <table class="tbl"><thead><tr><th>Fuse</th><th>Pts</th><th>Price</th></tr></thead>
        <tbody>${(gd.fuses||[]).map(f=>`<tr><td>${esc(f.fuse)}</td><td class="num">${f.points}</td><td class="num">${usd(f.price)}</td></tr>`).join('')}</tbody></table>
        <div class="hr"></div><h3>${ic('tool')} Decoders</h3>
        <table class="tbl"><thead><tr><th>Decoder</th><th>Pts</th><th>Time</th><th>Value</th></tr></thead>
        <tbody>${(gd.decoders||[]).map(d=>`<tr><td>${esc(d.name)}</td><td class="num">${d.points}</td><td class="num">${esc(d.time)}</td><td class="num">${usd(d.value)}</td></tr>`).join('')}</tbody></table>
      </div>
    </div>`;
    const updF = () => {
      const b = gd.buildings[+$('#rd-b').value];
      $('#rd-f').max = b.fuseSlots;
      $('#rd-f').value = Math.min(+$('#rd-f').value, b.fuseSlots);
      upd();
    };
    const upd = () => {
      const b = gd.buildings[+$('#rd-b').value], f = +$('#rd-f').value;
      const pts = Math.round(b.basePoints + f * (b.fullyFused - b.basePoints) / Math.max(1, b.fuseSlots));
      const dec = gd.decoders || [];
      const per = dec.map(d => Math.ceil(pts / d.points));
      $('#rd-out').innerHTML = `<div class="big">${pts} pts</div><div class="foot">to crack</div>
        ${dec.map((d,i)=>`<div class="kv"><span>${esc(d.name)}</span><b>×${per[i]} <span class="icode">(${esc(d.time)} each)</span></b></div>`).join('')}`;
    };
    $('#rd-b').onchange = updF; $('#rd-f').oninput = upd; bindSteppers(body, upd); updF();
    return;
  }

  /* ---- JAIL ---- */
  if (state.toolTab === 'jail') {
    const gd = state.gd;
    body.innerHTML = `<div class="grid c2">
      <div class="card">
        ${hero('police_badge_1', 'Jail progress', 'Years served buy your grade — and every shipment tier unlocks deeper in the hole.')}
        <div class="field"><label>Your jail time (years)${state.profile?.jailYears != null ? ' <span class="icode">auto-read from save</span>' : ' — shown in game'}</label>
          ${stepper('jl-y', state.profile?.jailYears ?? 40, 0, 500, 5)}</div>
        <div id="jl-out"></div>
        <div class="hr"></div>
        <table class="tbl"><thead><tr><th>Grade</th><th>Jail time</th><th>Wipes</th></tr></thead>
        <tbody>${(gd.grades||[]).map(g=>`<tr><td class="num">${g.grade}</td><td class="num">${esc(g.jailTime)}</td><td class="num">${esc(g.wipes)}</td></tr>`).join('')}</tbody></table>
      </div>
      <div class="card"><h3>${ic('box')} Shipment unlocks</h3>
        <table class="tbl"><thead><tr><th>Shipment</th><th>Jail time</th><th>Cost</th><th>Lvl</th></tr></thead>
        <tbody>${(gd.shipments||[]).map(s=>`<tr><td>${esc(s.shipment)}</td><td class="num">${esc(s.jailTime)}</td><td class="num">${usd(s.cost)}</td><td class="num">${s.level??'—'}</td></tr>`).join('')}</tbody></table>
      </div>
    </div>`;
    const upd = () => {
      const y = +$('#jl-y').value || 0;
      const yrs = g => parseFloat(g.jailTime) || 0;
      const unlocked = (gd.shipments||[]).filter(s => yrs(s) <= y);
      const next = (gd.shipments||[]).find(s => yrs(s) > y);
      const grade = [...(gd.grades||[])].reverse().find(g => yrs(g) <= y);
      $('#jl-out').innerHTML = `<div class="big">Grade ${grade?.grade ?? '—'}</div>
        <div class="foot">${y} years · ${unlocked.length}/${(gd.shipments||[]).length} shipments unlocked</div>
        ${next ? `<div class="kv" style="margin-top:8px"><span>Next unlock</span><b>${esc(next.shipment)} · ${esc(next.jailTime)}</b></div>` : '<div class="foot" style="margin-top:8px">Everything unlocked.</div>'}`;
    };
    $('#jl-y').oninput = upd; bindSteppers(body); upd();
    return;
  }

  /* ---- ROULETTE ---- */
  if (state.toolTab === 'roulette') {
    body.innerHTML = `<div class="card">
      ${hero('roulette_chip_100', 'The Wheel', '')}
      <div class="honest-note">
        <b>The best strategy is to not bet.</b>
        <p>Every bet on this wheel loses a slice of itself to the house — every single one, forever, no exceptions. There's no system, no pattern, no hot streak that outruns it. The only play that wins is chips that never leave your stack.</p>
        <p>We built LOOTFENCE to help you <i>earn</i> — the scanner, the timers, the haul math. This tab exists so you can see the numbers with your own eyes, not to help you lose more slowly. <b>LOOTFENCE does not support betting in any way — not here, not anywhere, not even in games.</b></p>
      </div>
      <table class="tbl"><thead><tr><th>Bet</th><th>Pays</th><th>Hits</th><th>EV per 100 chips</th></tr></thead>
      <tbody>${BET_TYPES.map(([n,pay,cov]) => {
        const ev = (pay+1)*cov/37 - 1;
        return `<tr><td>${n}</td><td class="num">${pay}:1</td><td class="num">${cov}/37</td><td class="num" style="color:var(--red)">${(ev*100).toFixed(1)}</td></tr>`;
      }).join('')}</tbody></table>
      <div class="foot" style="margin-top:10px">Every row bleeds red. That's the whole lesson.</div>
    </div>`;
    return;
  }

  /* ---- TIMERS ---- */
  if (state.toolTab === 'timers') {
    const PRESETS = [
      ['60|Harvest done|harvest', 'Harvest', '1h', 'cargo_charge_workbench_garden_bed'],
      ['45|Cargo run|cargo', 'Cargo run', '45m', 'cargo_exchange_workbench_1'],
      ['30|Cook finished|cook', 'Cook', '30m', 'cargo_production_workbench_1'],
      ['15|Workbench done|cargo', 'Workbench', '15m', 'cargo_workbench_1'],
      ['5|Freezer done|cook', 'Freezer', '5m', 'cargo_charge_workbench_lab_freezer_1']];
    body.innerHTML = `<div class="grid c2">
      <div class="card">
        ${hero('personal_alarm_1', 'Shared timers', 'Tap a preset or set your own — they sync to the overlay HUD and ping when done.')}
        <div class="picks five" style="margin-bottom:12px">${PRESETS.map(([p,n,t,icn])=>
          `<div class="pick" data-preset="${p}"><img src="/icons/${icn}.webp"><b>${n}</b><small>${t}</small></div>`).join('')}</div>
        <div class="field"><label>Label</label><input id="tm-label" placeholder="Grow room harvest"></div>
        <div class="form-row">
          <div class="field"><label>Kind</label><select id="tm-kind"><option value="harvest">Harvest</option><option value="cargo">Cargo</option><option value="cook">Cook</option><option value="conflict">Conflict</option><option value="custom">Custom</option><option value="stopwatch">Stopwatch (counts up)</option></select></div>
          <div class="field"><label>Duration (min)</label>${stepper('tm-min', 60, 1, 1440, 5)}</div>
        </div>
        <div class="form-row" style="align-items:flex-end;margin-top:14px">
          <button class="btn primary" id="tm-add" style="flex:1">${ic('plus')} Start timer</button>
          <button class="btn ghost" id="tm-crew" style="display:none" title="Same timer, shared with your crew">${ic('users')} Crew</button>
        </div>
        <div class="foot" style="margin-top:8px">Auto-timers also fire when the game log sees you touch a grow table, cargo bench or lab.</div>
      </div>
      <div class="card accent"><h3>${ic('bell')} Running</h3><div id="timer-list"></div><div id="crew-timers" style="margin-top:10px"></div></div>
    </div>`;
    bindSteppers(body);
    body.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
      const [min, label, kind] = b.dataset.preset.split('|');
      $('#tm-min').value = min; $('#tm-label').value = label; $('#tm-kind').value = kind;
      b.classList.add('sel'); setTimeout(() => b.classList.remove('sel'), 400);
    });
    $('#tm-add').onclick = async () => {
      const label = $('#tm-label').value.trim() || 'Timer';
      const min = Math.max(1, Math.min(1440, +$('#tm-min').value || 60));
      const kind = $('#tm-kind').value;
      const payload = kind === 'stopwatch'
        ? { label, kind: 'custom', up: true }
        : { label, kind, endsAt: Date.now() + min * 60e3 };
      const r = await fetch('/api/timers', { method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(payload) });
      if (!r.ok) return toast('Timer failed', 'err');
      state.timers = await api('/api/timers'); renderTimerList(); toast(kind === 'stopwatch' ? 'Stopwatch started' : 'Timer started');
    };
    // crew timers — shared countdowns on the hub for squads you're in
    const mySquads = state.squads.filter(s => s.mine);
    if (state.user && mySquads.length) {
      $('#tm-crew').style.display = '';
      $('#tm-crew').onclick = async () => {
        const label = $('#tm-label').value.trim() || 'Timer';
        const min = Math.max(1, Math.min(1440, +$('#tm-min').value || 60));
        const kind = $('#tm-kind').value === 'stopwatch' ? 'custom' : $('#tm-kind').value;
        const d = await api('/api/crew/timers', { method:'POST', headers:{'Content-Type':'application/json'},
          body: JSON.stringify({ squadId: mySquads[0].id, label, kind, endsAt: Date.now() + min * 60e3 }) });
        if (!d || !d.ok) return toast(d?.error || 'Crew timer failed', 'err');
        toast(`Crew timer shared with ${mySquads[0].title}`); syncCrewTimers(true);
      };
    }
    renderTimerList();
    syncCrewTimers(true);
    return;
  }

  /* ---- MY SERVER ---- */
  if (state.toolTab === 'server') {
    body.innerHTML = `<div class="card accent" style="max-width:560px">
      ${hero('police_radio_1', 'My Server — Federal Raid', 'Esc → main menu → server age above RUN. Each server raids at 168h.')}
      <div class="form-row">
        <div class="field"><label>Server ID</label><input id="ms-id" placeholder="EU-0 4448" value="${esc(state.myServer?.id||'')}"></div>
        <div class="field"><label>Age shown (days)</label><select id="ms-age">${[0,1,2,3,4,5,6].map(d=>`<option value="${d}">${d} day${d===1?'':'s'}</option>`).join('')}</select></div>
      </div>
      <div class="field"><label>Region</label><div class="picks" id="ms-region-pick">${[['eu_0','EU-0','Europe'],['us_0','US-0','Americas']].map(([v,n,s])=>
        pickCard({ name:n, sub:s, sel:(state.myServer?.region||'eu_0')===v, group:'region', val:v })).join('')}</div></div>
      <button class="btn primary" id="ms-save">${ic('check')} Track this server</button>
      <div id="ms-out" style="margin-top:12px"></div>
    </div>`;
    let msRegion = state.myServer?.region || 'eu_0';
    bindPicks(body, 'region', v => msRegion = v);
    $('#ms-save').onclick = () => {
      const days = +$('#ms-age').value;
      state.myServer = { id: $('#ms-id').value.trim() || 'my server', region: msRegion, opened: Date.now() - days * 24 * 3600e3 };
      localStorage.setItem('lf_myserver', JSON.stringify(state.myServer));
      const left = raidAt() - Date.now();
      $('#ms-out').innerHTML = `<div class="pill ${left<24*3600e3?'warn':'ok'}" style="display:inline-block">Raid in ~${hhmmss(left/1e3)} — ${new Date(raidAt()).toLocaleString()}</div>`;
      toast('Server tracked — countdown on the dashboard');
    };
    if (state.myServer) $('#ms-id').value = state.myServer.id;
    return;
  }

  /* ---- ALERTS & EXPORTS ---- */
  if (state.toolTab === 'exports') {
    const ALERTS = [['status','Status flips','Server down/up','police_radio_1'],['wipe','Raid <1h','My server about to burn','starh_m1'],
      ['runs','Dropped/arrested','Run goes sideways','police_badge_1'],['timers','Timer done','Always beeps','personal_alarm_1']];
    body.innerHTML = `<div class="card" style="max-width:620px">
      ${hero('journal_1', 'Alerts & exports', 'Arm the pings you want — everything lands as a system notification.')}
      <div class="picks four alerts">
        ${ALERTS.map(([k,n,s,icn]) => pickCard({ icon:icn, name:n, sub:s, sel:state.alerts[k], tog:true, val:k })).join('')}
      </div>
      <div class="hr"></div>
      <div class="kv"><span>Player history CSV</span><a class="btn small ghost" href="/api/history.csv" download>${ic('dl')} CSV</a></div>
      <div class="kv"><span>Run history CSV</span><a class="btn small ghost" href="/api/runs.csv" download>${ic('dl')} CSV</a></div>
      <div class="kv"><span>RSS feed</span><a class="btn small ghost" href="/feed.xml" target="_blank">${ic('news')} /feed.xml</a></div>
      <div class="kv"><span>Stream embed</span><button class="btn small ghost" id="embed-copy">${ic('dl')} iframe code</button></div>
      <div class="kv"><span>In-game overlay ${proLock()}</span><a class="btn small ghost" href="/overlay.html" target="_blank">${ic('bolt')} Open HUD</a></div>
      <div class="foot">Overlay: run the desktop app for a true always-on-top click-through window, or pin /overlay.html with any topmost tool.</div>
    </div>`;
    body.querySelectorAll('.alerts [data-tog]').forEach(el => el.onclick = async () => {
      const on = !el.classList.contains('sel');
      const ok = await toggleAlert(el.dataset.val, on);
      if (!ok) toast('Notifications blocked by the browser', 'err');
      else { el.classList.toggle('sel', on); toast(on ? 'Alert armed' : 'Alert off'); }
    });
    $('#embed-copy').onclick = () => {
      const code = `<iframe src="${location.origin}/embed/status" width="480" height="70" style="border:0" title="ROB RUN status"></iframe>`;
      navigator.clipboard?.writeText(code).then(() => toast('Embed code copied'));
    };
    return;
  }
}

function drawHaul() {
  const box = $('#haul-list'); if (!box) return;
  const n = 'n' + notoVal('haul-n');
  const items = state.items.items || [];
  if (!state.haul.length) box.innerHTML = `<div class="empty">${ic('cash')}<br>Bag's empty — add items above.</div>`;
  else box.innerHTML = `<table class="tbl"><tbody>${state.haul.map((h, idx) => {
    const it = items.find(i => i.code === h.code); if (!it) return '';
    return `<tr><td style="width:36px">${iconImg(it.code, 30)}</td><td><b>${esc(it.name)}</b></td>
      <td class="num" style="width:90px"><input class="inp" style="width:64px;padding:4px 8px" type="number" min="1" value="${h.qty}" data-q="${idx}"></td>
      <td class="num">${usd((it.sell[n]||0) * h.qty)}</td>
      <td style="width:40px"><button class="btn small ghost" data-rm="${idx}">✕</button></td></tr>`;
  }).join('')}</tbody></table>`;
  const total = state.haul.reduce((a, h) => { const it = items.find(i => i.code === h.code); return a + (it ? (it.sell[n]||0) * h.qty : 0); }, 0);
  const slots = state.haul.length;
  $('#haul-total').innerHTML = `<div class="big">${usd(total)}</div><div class="foot">${state.haul.reduce((a,h)=>a+h.qty,0)} items · ${slots} stacks · Notoriety ${n.slice(1)}</div>`;
  box.querySelectorAll('[data-q]').forEach(inp => inp.onchange = () => { state.haul[+inp.dataset.q].qty = Math.max(1, +inp.value||1); localStorage.setItem('lf_haul', JSON.stringify(state.haul)); drawHaul(); });
  box.querySelectorAll('[data-rm]').forEach(b => b.onclick = () => { state.haul.splice(+b.dataset.rm, 1); localStorage.setItem('lf_haul', JSON.stringify(state.haul)); drawHaul(); });
}

function renderTimerList() {
  const box = $('#timer-list'); if (!box) return;
  const list = (state.timers || []).filter(t => t.up || t.endsAt > Date.now());
  if (!list.length) { box.innerHTML = `<div class="empty">${ic('clock')}<br>No timers running.</div>`; return; }
  box.innerHTML = list.map(t => `<div class="kv"><span>${esc(t.label)} <span class="tkind">${esc(t.kind)}${t.crew ? ' · crew' : ''}</span></span>
    <b class="mono" ${t.up ? `data-tup="${t.createdAt}"` : `data-tleft="${t.endsAt}"`}>${t.up ? hhmmss((Date.now() - t.createdAt)/1e3) : hhmmss((t.endsAt - Date.now())/1e3)}</b>
    ${t.up ? '' : `<button class="btn small ghost" data-tdel="${t.id}">✕</button>`}</div>`).join('');
  box.querySelectorAll('[data-tdel]').forEach(b => b.onclick = async () => {
    await fetch('/api/timers/' + b.dataset.tdel, { method: 'DELETE' });
    state.timers = await api('/api/timers'); renderTimerList();
  });
}

/* ----- crew timers — hub-shared countdowns mirrored locally ----- */
let crewSyncAt = 0;
async function syncCrewTimers(force) {
  const box = $('#crew-timers');
  if (!state.user) { if (box) box.innerHTML = ''; return; }
  if (!force && Date.now() - crewSyncAt < 15e3) return;
  crewSyncAt = Date.now();
  const d = await api('/api/crew/timers');
  if (!d || !d.ok) return;
  const remote = d.timers || [];
  state.crewTimers = remote;
  // mirror into the local timer feed so the overlay + pings pick them up
  const local = state.timers || (state.timers = await api('/api/timers') || []);
  const mirrored = new Map(local.filter(t => t.remoteId).map(t => [t.remoteId, t]));
  for (const t of remote) {
    if (!mirrored.has(t.id) && t.endsAt > Date.now()) {
      await fetch('/api/timers', { method:'POST', headers:{'Content-Type':'application/json'},
        body: JSON.stringify({ label: t.label, kind: t.kind, endsAt: t.endsAt, crew: t.squadId, remoteId: t.id }) });
    }
  }
  for (const [rid, lt] of mirrored) {
    if (!remote.some(t => t.id === rid)) await fetch('/api/timers/' + lt.id, { method: 'DELETE' });
  }
  state.timers = await api('/api/timers') || local;
  renderTimerList();
  if (box) {
    box.innerHTML = remote.length
      ? `<div class="hr"></div><div class="foot" style="margin-bottom:6px">Crew timers</div>` + remote.map(t => `
        <div class="kv"><span>${esc(t.label)} <span class="tkind">${esc(t.kind)} · ${esc(t.by?.name || '?')} · ${esc(t.squadTitle)}</span></span>
        <b class="mono" data-tleft="${t.endsAt}">${hhmmss((t.endsAt - Date.now())/1e3)}</b>
        ${t.by?.steamid === state.user.steamid ? `<button class="btn small ghost" data-ctdel="${t.squadId}/${t.id}">✕</button>` : ''}</div>`).join('')
      : '';
    box.querySelectorAll('[data-ctdel]').forEach(b => b.onclick = async () => {
      const [sid, tid] = b.dataset.ctdel.split('/');
      await api('/api/crew/timers/' + sid + '/' + tid, { method: 'DELETE' });
      syncCrewTimers(true);
    });
  }
}
setInterval(() => { if (state.user) syncCrewTimers(); }, 20e3);
setInterval(() => {
  $$('[data-tleft]').forEach(el => {
    const left = +el.dataset.tleft - Date.now();
    el.textContent = left > 0 ? hhmmss(left/1e3) : 'DONE';
    if (left > 0 && left < 60e3) el.style.color = 'var(--red)';
  });
  $$('[data-tup]').forEach(el => { el.textContent = hhmmss((Date.now() - +el.dataset.tup)/1e3); });
}, 1000);

/* ================= WIRE ================= */
async function renderWire() {
  const v = $('#view-wire');
  v.innerHTML = `
    <div class="view-head"><h2>THE WIRE</h2><span class="sub">Patch notes, outages, street word</span></div>
    <div class="grid c23">
      <div class="card"><h3>${ic('news')} Official transmission</h3><div id="news-list"></div></div>
      <div>
        <div class="card"><h3>${ic('shield')} Street sentiment</h3><div id="intel-rev"></div>
          <div class="hr"></div><h3>${ic('target')} Incidents</h3><div id="intel-inc"></div>
          <div class="hr"></div><div id="wire-reports"></div></div>
        <div class="card" style="margin-top:14px"><h3>${ic('key')} Field manual</h3><div id="intel-guides"></div></div>
      </div>
    </div>`;
  const [news, rev, st] = await Promise.all([api('/api/news'), api('/api/reviews'), api('/api/status')]);
  $('#news-list').innerHTML = (news.items || []).map(n => `
    <a class="news-item" href="${esc(n.url)}" target="_blank" rel="noopener">
      <div class="nt">${esc(n.title)}</div>
      <div class="nd">${esc(n.snippet)}</div>
      <div class="nm">${new Date(n.date).toLocaleString()} · ${esc(n.feed || '')}</div>
    </a>`).join('') || `<div class="empty">No news pulled.</div>`;
  if (rev.total_reviews) {
    const pct = rev.percent_positive ?? Math.round(100 * rev.total_positive / rev.total_reviews);
    $('#intel-rev').innerHTML = `
      <div class="kv"><span>Verdict</span><b>${esc(rev.review_score_desc)} · ${pct}%</b></div>
      <div class="meter"><i id="revmeter2"></i></div>
      <div class="kv"><span>Positive</span><b>${fmt(rev.total_positive)}</b></div>
      <div class="kv"><span>Negative</span><b>${fmt(rev.total_negative)}</b></div>
      ${rev.owners ? `<div class="kv"><span>Owners</span><b>${esc(rev.owners)}</b></div>` : ''}
      ${rev.avg_playtime_forever_min ? `<div class="kv"><span>Avg playtime</span><b>${Math.round(rev.avg_playtime_forever_min / 60)}h</b></div>` : ''}`;
    requestAnimationFrame(() => { const m = $('#revmeter2'); if (m) m.style.width = pct + '%'; });
  } else {
    $('#intel-rev').innerHTML = '<div class="empty">Sentiment feed unreachable.</div>';
  }
  $('#intel-inc').innerHTML = st.latestIncident
    ? `<div class="nd" style="font-size:13px;color:var(--txt-dim)">${esc(st.latestIncident.title)}</div>
       <div class="nm" style="margin-top:6px">${ago(Date.parse(st.latestIncident.started_at))} · ${esc(st.latestIncident.region)} · ${esc(st.latestIncident.status)}</div>`
    : '<div class="empty">All quiet on the wire.</div>';
  renderReports('#wire-reports');
  renderCommunityReports('#wire-reports');
  $('#intel-guides').innerHTML = [
    ['Federal Raid rules', 'https://robrunstats.com/wiki/federal-raid/'],
    ['Servers & regions', 'https://robrunstats.com/wiki/servers-and-regions/'],
    ['Cops & criminals', 'https://robrunstats.com/wiki/cops-and-criminals/'],
    ['Heists & loot', 'https://robrunstats.com/wiki/heists-and-loot/'],
    ['Money & laundering', 'https://robrunstats.com/wiki/money/'],
    ['Bases & raids', 'https://robrunstats.com/wiki/bases-and-raids/'],
    ['Weapons & vehicles', 'https://robrunstats.com/wiki/weapons-and-vehicles/'],
    ['Error codes', 'https://robrunstats.com/wiki/error-codes/']
  ].map(([t, u]) => `<a class="news-item" href="${u}" target="_blank" rel="noopener"><div class="nt">${t}</div></a>`).join('');
}

/* ================= command palette ================= */
const PAL_NAV = routes.map(r => ({ kind: 'nav', label: r.toUpperCase(), to: '#/' + r }));
let palIdx = 0, palItems = [];
function openPalette() {
  $('#palette').classList.remove('hidden');
  $('#pal-q').value = ''; palDraw('');
  setTimeout(() => $('#pal-q').focus(), 0);
}
function closePalette() { $('#palette').classList.add('hidden'); }
async function palDraw(q) {
  q = q.toLowerCase();
  palItems = [...PAL_NAV];
  if (q) {
    palItems = PAL_NAV.filter(n => n.label.toLowerCase().includes(q));
    if (state.items) {
      palItems.push(...state.items.items.filter(i => i.name.toLowerCase().includes(q) || i.code.toLowerCase().includes(q)).slice(0, 8)
        .map(i => ({ kind: 'item', label: i.name, icon: i.code, sub: `${i.group} · ${i.rarity} · fence ${usd(i.sell?.n1)}`, to: '#/vault' })));
    }
    if (state.gd?.keys) {
      palItems.push(...state.gd.keys.filter(k => k.name.toLowerCase().includes(q) || k.opens.toLowerCase().includes(q)).slice(0, 5)
        .map(k => ({ kind: 'key', label: k.name, sub: 'opens: ' + k.opens, to: '#/vault' })));
    }
    if (state.gd?.sets) {
      palItems.push(...state.gd.sets.filter(s => s.name.toLowerCase().includes(q) || s.items.some(i => i.name.toLowerCase().includes(q))).slice(0, 4)
        .map(s => ({ kind: 'set', label: 'Set: ' + s.name, sub: `${s.items.length} items · crate ${usd(s.crate)}`, to: '#/vault' })));
    }
  }
  palIdx = 0;
  $('#pal-list').innerHTML = palItems.length ? palItems.map((p, i) =>
    `<div class="pal-item ${i === palIdx ? 'on' : ''}" data-pi="${i}">${p.icon ? iconImg(p.icon, 26) : `<span class="pi-kind">${p.kind}</span>`}<b>${esc(p.label)}</b><span class="pi-sub">${esc(p.sub || '')}</span></div>`).join('')
    : '<div class="pal-item"><span class="pi-sub">Nothing found.</span></div>';
  $('#pal-list').querySelectorAll('.pal-item').forEach(el => el.onclick = () => palGo(+el.dataset.pi));
}
function palGo(i) {
  const p = palItems[i]; if (!p || !p.to) return;
  if (p.kind === 'item') { state.vaultTab = 'items'; state.vaultQ = p.label; }
  if (p.kind === 'key') state.vaultTab = 'keys';
  if (p.kind === 'set') state.vaultTab = 'collections';
  location.hash = p.to; closePalette();
}
document.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
  if (e.key === 'Escape') closePalette();
  if (!$('#palette').classList.contains('hidden')) {
    if (e.key === 'ArrowDown') { palIdx = Math.min(palItems.length - 1, palIdx + 1); e.preventDefault(); }
    if (e.key === 'ArrowUp') { palIdx = Math.max(0, palIdx - 1); e.preventDefault(); }
    if (e.key === 'Enter') palGo(palIdx);
    $$('.pal-item').forEach((el, i) => el.classList.toggle('on', i === palIdx));
  }
  if (e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT' && e.target.tagName !== 'TEXTAREA' && $('#palette').classList.contains('hidden')) {
    const n = +e.key;
    if (n >= 1 && n <= routes.length) location.hash = '#/' + routes[n - 1];
  }
});
$('#pal-q').addEventListener('input', e => palDraw(e.target.value));
$('#palette').addEventListener('click', e => { if (e.target.id === 'palette') closePalette(); });

/* ================= boot ================= */
async function boot() {
  route();
  // deep-link activation — the checkout success page bounces to #/pro/<key>
  const redeem = location.hash.match(/^#\/pro\/(LF[A-Z0-9-]{8,})/i);
  if (redeem) {
    history.replaceState(null, '', '#/profile');
    api('/api/license', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: redeem[1] }) })
      .then(d => { toast(d.ok ? 'LOOTFENCE PRO activated — welcome to the backroom' : (d.error || 'Activation failed'), d.ok ? 'ok' : 'err'); refreshPlan(); });
  }
  const authFlag = (location.hash.match(/auth=(\w+)/) || [])[1];
  if (authFlag) setTimeout(() => toast(authFlag === 'banned' ? 'That account is banned from LOOTFENCE' : 'Steam sign-in failed — try again', 'err'), 900);
  const me = await api('/api/me');
  state.user = me.user;
  api('/api/items').then(d => { if (d.items) { state.items = d; state.itemMap = Object.fromEntries(d.items.map(i => [i.code, i])); } });
  api('/api/gamedata').then(d => { state.gd = d; });
  api('/api/reports').then(d => { state.reports = d; });
  api('/api/timers').then(d => { state.timers = d; });
  if (state.user) api('/api/squads').then(d => { if (Array.isArray(d)) state.squads = markMine(d); });
  api('/api/config').then(applyConfig);
  api('/api/profile').then(d => { state.profile = d; if ($('#view-city').classList.contains('on')) renderProfile('#dash-profile'); });
  setInterval(() => api('/api/profile').then(d => { state.profile = d; renderProfile('#dash-profile'); }), 60e3);
  const chip = $('#user-chip');
  if (state.user) {
    chip.innerHTML = `${state.user.avatar ? `<img src="${esc(state.user.avatar)}">` : ic('mask')}<span class="uname" id="chip-name" title="Profile" style="cursor:pointer">${esc(state.user.name)}</span><a href="${logoutHref()}" title="Sign out" style="color:var(--txt-faint)">${ic('door')}</a>`;
    $('#chip-name').onclick = () => { location.hash = '#/profile'; };
  } else {
    chip.innerHTML = `<a href="${steamHref()}" class="steam-btn">${ic('steam')} STEAM LOGIN</a>`;
  }
  connectStream();
  bootstrapTopbar();
  setInterval(bootstrapTopbar, 60e3);
  refreshPlan();
  setTimeout(reportStats, 4000);
  setInterval(reportStats, 10 * 60e3);
}
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
boot();
