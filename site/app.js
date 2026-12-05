'use strict';
/* Game Trend Tracker – dashboard. Plain JS, data comes from data/*.json built every hour. */

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let INFO = null, BUILD = '';
const cache = {};
function load(name) {
  if (!cache[name]) cache[name] = fetch(`data/${name}.json?v=${encodeURIComponent(BUILD)}`).then(r => { if (!r.ok) throw new Error(name); return r.json(); });
  return cache[name];
}
const loadOpt = name => load(name).catch(() => null);

/* ---------- formatting ---------- */
function fmt(n) {
  if (n == null || isNaN(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e9) return (n / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(a >= 1e7 ? 0 : 1) + 'M';
  if (a >= 1e3) return (n / 1e3).toFixed(a >= 1e4 ? 0 : 1) + 'K';
  return String(Math.round(n));
}
function pct(x, opts = {}) {
  if (x == null || isNaN(x)) return `<span class="flat" title="${opts.why || 'Needs more history – fills in automatically'}">—</span>`;
  const cls = x > 0.005 ? 'up' : x < -0.005 ? 'down' : 'flat';
  const txt = x >= 3 ? '×' + (1 + x).toFixed(1) : (x > 0 ? '+' : '') + Math.round(x * 100) + '%';
  return `<span class="${cls}">${txt}</span>`;
}
const share = x => x == null ? '—' : Math.round(x * 100) + '%';
function age(d) {
  if (d == null) return '—';
  if (d < 1) return 'today';
  if (d < 60) return d + 'd';
  if (d < 730) return Math.round(d / 30.4) + 'mo';
  return (d / 365).toFixed(1) + 'y';
}
const g24 = g => g.c1 == null ? null : (g.c - g.c1) / Math.max(g.c1, 1);
const g7 = g => g.a7 == null ? null : (g.a - g.a7) / Math.max(g.a7, 1);
function spark(arr, w = 72, h = 22) {
  const pts = (arr || []).map((v, i) => [i, v]).filter(p => p[1] != null);
  if (pts.length < 2) return '<span class="muted small">collecting</span>';
  const max = Math.max(...pts.map(p => p[1])), min = Math.min(...pts.map(p => p[1]));
  const n = arr.length - 1, span = max - min || 1;
  const d = pts.map(([i, v]) => `${(i / n * w).toFixed(1)},${(h - 2 - (v - min) / span * (h - 4)).toFixed(1)}`).join(' ');
  const up = pts[pts.length - 1][1] >= pts[0][1];
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline fill="none" stroke="${up ? '#2fd47a' : '#ff5d5d'}" stroke-width="1.6" points="${d}"/></svg>`;
}
function ago(iso) {
  const m = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  if (m < 48 * 60) return Math.round(m / 60) + ' h ago';
  return Math.round(m / 1440) + ' days ago';
}

/* ---------- watchlist (stored in this browser) ---------- */
const WKEY = 'gtt_watch_v1';
function getWatch() { try { return JSON.parse(localStorage.getItem(WKEY)) || []; } catch (e) { return []; } }
function setWatch(w) { try { localStorage.setItem(WKEY, JSON.stringify(w)); } catch (e) { } }
const watched = key => getWatch().includes(key);
const star = key => `<button class="star ${watched(key) ? 'on' : ''}" data-w="${key}" title="Add to watchlist">★</button>`;

/* ---------- sortable tables ---------- */
const TABLES = {};
function table(id, cols, rows, opt = {}) {
  TABLES[id] = { cols, rows, sort: opt.sort ?? null, dir: opt.dir ?? -1, limit: opt.limit ?? 100, rowAttr: opt.rowAttr };
  return `<div class="tablewrap" id="tw-${id}">${tableInner(id)}</div>`;
}
function tableInner(id) {
  const T = TABLES[id];
  let rows = T.rows.slice();
  if (T.sort != null) {
    const c = T.cols.find(c => c.key === T.sort);
    const f = c.sort || (r => r[c.key]);
    rows.sort((a, b) => {
      const x = f(a), y = f(b);
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return (x < y ? -1 : x > y ? 1 : 0) * T.dir;
    });
  }
  const shown = rows.slice(0, T.limit);
  const head = T.cols.map(c => `<th class="${c.num ? 'num' : ''}" data-t="${id}" data-k="${c.key}" ${c.tip ? `title="${esc(c.tip)}"` : ''}>${c.label}${T.sort === c.key ? (T.dir < 0 ? ' ▾' : ' ▴') : ''}</th>`).join('');
  const body = shown.length ? shown.map(r => `<tr ${T.rowAttr ? T.rowAttr(r) : ''}>${T.cols.map(c => `<td class="${c.cls || ''} ${c.num ? 'num' : ''}">${c.render ? c.render(r) : esc(r[c.key])}</td>`).join('')}</tr>`).join('')
    : `<tr><td colspan="${T.cols.length}"><div class="empty">Nothing here yet – this list fills in as history builds up.</div></td></tr>`;
  const more = rows.length > T.limit ? `<div style="padding:10px;text-align:center"><button class="tabs-btn" data-more="${id}" style="background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:6px 14px;cursor:pointer">Show more (${rows.length - T.limit} left)</button></div>` : '';
  return `<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>${more}`;
}
document.addEventListener('click', e => {
  const th = e.target.closest('th[data-t]');
  if (th) {
    const T = TABLES[th.dataset.t], k = th.dataset.k;
    if (T.sort === k) T.dir *= -1; else { T.sort = k; T.dir = -1; }
    $('#tw-' + th.dataset.t).innerHTML = tableInner(th.dataset.t);
    return;
  }
  const more = e.target.closest('[data-more]');
  if (more) { const T = TABLES[more.dataset.more]; T.limit += 200; $('#tw-' + more.dataset.more).innerHTML = tableInner(more.dataset.more); return; }
  const w = e.target.closest('[data-w]');
  if (w) {
    e.stopPropagation();
    const list = getWatch(), k = w.dataset.w, i = list.indexOf(k);
    if (i >= 0) list.splice(i, 1); else list.push(k);
    setWatch(list);
    document.querySelectorAll(`[data-w="${k}"]`).forEach(b => b.classList.toggle('on', i < 0));
    return;
  }
  const g = e.target.closest('[data-g]');
  if (g && !e.target.closest('a')) { openGame(g.dataset.g); return; }
  const s = e.target.closest('[data-s]');
  if (s && !e.target.closest('a')) { openSteam(s.dataset.s); return; }
  const go = e.target.closest('[data-go]');
  if (go) { location.hash = go.dataset.go; }
});

/* ---------- Roblox game columns ---------- */
let GAMES = [], GBYID = {};
async function games() {
  if (!GAMES.length) { GAMES = await load('roblox_games'); GAMES.forEach(g => GBYID[g.u] = g); }
  return GAMES;
}
function gameCell(g) {
  const chips = [];
  if (g.er) chips.push(`<span class="chip gold" title="Rank on Roblox's Top Earning chart">💰 #${g.er}</span>`);
  if (g.age != null && g.age <= 30) chips.push('<span class="chip new">NEW</span>');
  (g.t || []).slice(0, 3).forEach(t => chips.push(`<span class="chip">${esc(t)}</span>`));
  return `<div class="gname">${g.i ? `<img loading="lazy" src="${esc(g.i)}" alt="">` : '<div class="ic"></div>'}<div><div class="t">${esc(g.n)}</div><div class="s">${esc(g.g1)} › ${esc(g.g2)} · ${esc(g.cr)}${g.crv ? ' ✔' : ''}</div><div>${chips.join('')}</div></div></div>`;
}
function robloxCols(extra = []) {
  return [
    { key: 'w', label: '', render: g => star('r:' + g.u), sort: g => watched('r:' + g.u) ? 1 : 0 },
    ...extra,
    { key: 'n', label: 'Game', cls: 'name', render: gameCell, sort: g => g.n.toLowerCase() },
    { key: 'c', label: 'Players now', num: true, render: g => `<b>${fmt(g.c)}</b>` },
    { key: 'g24', label: '24h', num: true, render: g => pct(g24(g)), sort: g24, tip: 'Players now vs. same time yesterday' },
    { key: 'g7', label: '7d', num: true, render: g => pct(g7(g)), sort: g7, tip: "Today's average vs. the average 7 days ago" },
    { key: 'sp', label: '14-day trend', render: g => spark(g.sp), sort: g => g.a },
    { key: 'age', label: 'Age', num: true, render: g => age(g.age) },
    { key: 'vpd', label: 'Visits/day', num: true, render: g => fmt(g.vpd) },
    { key: 'lr', label: 'Like %', num: true, render: g => g.lr == null ? '—' : Math.round(g.lr * 100) + '%' },
    { key: 'fpk', label: 'Fav/1k', num: true, render: g => g.fpk == null ? '—' : g.fpk.toFixed(1), tip: 'Favorites per 1,000 visits – how much players love it' },
    { key: 'upd', label: 'Updated', num: true, render: g => g.upd == null ? '—' : (g.upd < 1 ? 'today' : g.upd + 'd ago') },
  ];
}
const gameRow = g => `data-g="${g.u}" class="click"`;
function miniList(uids, limit = 8, metric = 'g24') {
  const rows = uids.map(u => GBYID[u]).filter(Boolean).slice(0, limit);
  if (!rows.length) return '<div class="empty">Fills in once there is enough history.</div>';
  return `<table><tbody>${rows.map((g, i) => `<tr data-g="${g.u}" class="click"><td class="rank">${i + 1}</td><td class="name">${gameCell(g)}</td><td class="num"><b>${fmt(g.c)}</b><div class="small">${metric === 'age' ? age(g.age) : pct(g24(g))}</div></td></tr>`).join('')}</tbody></table>`;
}

/* ---------- niche helpers ---------- */
function mix(a, b, t) { t = Math.max(0, Math.min(1, t)); return `rgb(${a.map((v, i) => Math.round(v + (b[i] - v) * t)).join(',')})`; }
const GRAY = [42, 49, 66];
function colorFor(metric, v) {
  if (v == null) return `rgb(${GRAY})`;
  if (metric === 'g1' || metric === 'g7') return v >= 0 ? mix(GRAY, [24, 150, 88], v / 0.5) : mix(GRAY, [170, 50, 50], -v / 0.4);
  if (metric === 'score') return mix(GRAY, [112, 78, 235], (v - 25) / 50);
  if (metric === 'new') return mix(GRAY, [20, 140, 170], v / 0.8);
  return `rgb(${GRAY})`;
}
function metricLabel(metric, n) {
  const v = n[metric];
  if (metric === 'score') return v == null ? '' : '★ ' + v;
  if (metric === 'new') return share(v) + ' new';
  return v == null ? '' : pct(v).replace(/<[^>]+>/g, '');
}
const METRICS = { score: 'Opportunity score', g7: 'Growth 7 days', g1: 'Growth 24h', new: 'Share in new games' };
const robloxThumb = n => { for (const u of n.leaders || []) { const g = GBYID[u]; if (g && (g.th || g.i)) return g.th || g.i; } return null; };
function tiles(list, metric, clickAttr, imgFor = robloxThumb) {
  const total = list.reduce((s, n) => s + n.ccu, 0) || 1;
  return `<div class="tiles">${list.slice(0, 70).map(n => {
    const sh = n.ccu / total, w = Math.max(130, Math.sqrt(sh) * 820), h = sh > 0.08 ? 130 : sh > 0.03 ? 108 : 92;
    const img = imgFor(n), col = colorFor(metric, n[metric]), lab = metricLabel(metric, n);
    const bg = img ? `background-image:linear-gradient(to top, rgba(8,10,15,.92) 0%, rgba(8,10,15,.55) 45%, rgba(8,10,15,.05) 100%), url('${esc(img)}')` : `background:${col}`;
    return `<div class="tile" ${clickAttr(n)} style="flex:1 1 ${w}px;min-height:${h}px;${bg}" title="${esc(n.name)}: ${fmt(n.ccu)} players in ${n.games} games">
      ${lab ? `<div class="tm" style="background:${col}">${lab}</div>` : ''}
      <div class="tn">${esc(n.label || n.name)}</div><div class="tv">${fmt(n.ccu)} players · ${n.games} games</div><div class="tbar" style="background:${col}"></div></div>`;
  }).join('')}</div>
  <div class="legend">Picture = the niche's biggest game right now. Tile size = players. Badge & bottom bar = ${METRICS[metric]} <span class="sw" style="background:linear-gradient(90deg,${metric.startsWith('g') ? 'rgb(170,50,50),rgb(42,49,66),rgb(24,150,88)' : metric === 'score' ? 'rgb(42,49,66),rgb(112,78,235)' : 'rgb(42,49,66),rgb(20,140,170)'})"></span> Grey = not enough history yet.</div>`;
}
function scoreBadge(n) {
  if (n.score == null) return '<span class="muted">—</span>';
  const p = n.parts || {};
  const tip = `Size ${p.size} · Spread-out ${p.open} · New games winning ${p.fresh} · Typical game does OK ${p.depth}${p.growth != null ? ' · Growth ' + p.growth : ''}`;
  return `<span class="score" style="background:${colorFor('score', n.score)}" title="${tip}">${n.score}</span>`;
}
function nicheCols(showParent) {
  return [
    { key: 'name', label: 'Niche', cls: 'name', render: n => `<b>${esc(n.name)}</b>${showParent && n.parent ? `<div class="small muted">${esc(n.parent)}</div>` : ''}${n.emerging ? ' <span class="chip hot">emerging</span>' : ''}`, sort: n => n.name.toLowerCase() },
    { key: 'ccu', label: 'Players', num: true, render: n => `<b>${fmt(n.ccu)}</b>` },
    { key: 'games', label: 'Games', num: true, tip: 'Games with 10+ players right now' },
    { key: 'median', label: 'Typical game', num: true, render: n => fmt(n.median), tip: 'Median players of a game in this niche – what an average game gets' },
    { key: 'top', label: '#1 owns', num: true, render: n => `<span class="bar-in"><i style="width:${Math.round(n.top * 100)}%;background:${n.top > .5 ? '#ff5d5d' : n.top > .3 ? '#ffb547' : '#2fd47a'}"></i></span> ${share(n.top)}`, tip: 'Share of players in the biggest game. High = one giant owns it' },
    { key: 'new', label: 'In new games', num: true, render: n => share(n.new), tip: 'Share of players in games under 90 days old (Steam: 180). High = new games can win here' },
    { key: 'newGames', label: 'New (30d)', num: true, tip: 'Games under 30 days old with 10+ players' },
    { key: 'g1', label: '24h', num: true, render: n => pct(n.g1) },
    { key: 'g7', label: '7d', num: true, render: n => pct(n.g7) },
    { key: 'score', label: 'Opportunity', num: true, render: scoreBadge, tip: 'Big + spread out + new games winning + typical game does OK + growing. Hover a score to see the parts.' },
    { key: 'leaders', label: 'Leaders', render: n => (n.leaders || []).slice(0, 4).map(u => GBYID[u] ? `<img class="ic" style="width:26px;height:26px;margin-right:3px" title="${esc(GBYID[u].n)}" src="${esc(GBYID[u].i || '')}">` : '').join(''), sort: n => n.ccu },
  ];
}

/* ---------- pages ---------- */
const PAGES = {};

PAGES.overview = async () => {
  const [gs, niches, rising, charts, steam] = await Promise.all([games(), load('roblox_niches'), load('roblox_rising'), load('roblox_charts'), loadOpt('steam')]);
  const R = INFO.roblox || {}, S = INFO.steam || {};
  const subs = niches.genres.flatMap(g => g.subs.map(s => ({ ...s, parent: g.name })));
  const bestSubs = subs.filter(s => s.score != null && s.ccu >= 1000 && s.name !== 'Other').sort((a, b) => b.score - a.score).slice(0, 8);
  const hotMicro = niches.micro.filter(s => s.score != null).sort((a, b) => ((b.g7 ?? b.g1 ?? 0) - (a.g7 ?? a.g1 ?? 0)) || (b.score - a.score)).slice(0, 8);
  const pats = niches.patterns.slice().sort((a, b) => (b.emerging - a.emerging) || (b.ccu - a.ccu)).slice(0, 8);
  const nicheMini = (list, lvl) => `<table><tbody>${list.map(n => `<tr class="click" data-go="niches?l=${lvl}&n=${encodeURIComponent(n.name)}${n.parent ? '&p=' + encodeURIComponent(n.parent) : ''}"><td class="name"><b>${esc(n.name)}</b>${n.parent ? `<div class="small muted">${esc(n.parent)}</div>` : ''}${n.emerging ? ' <span class="chip hot">emerging</span>' : ''}</td><td class="num">${fmt(n.ccu)}<div class="small muted">${n.games} games</div></td><td class="num">${pct(n.g7 ?? n.g1)}<div class="small muted">${share(n.new)} new</div></td><td class="num">${scoreBadge(n)}</td></tr>`).join('')}</tbody></table>`;
  const top = (charts.lists['top-earning'] || []).map(r => r.u);
  const steamRows = steam ? (steam.lists.rising.length ? steam.lists.rising : steam.lists.newrising).slice(0, 6).map(a => steam.apps[a]).filter(Boolean) : [];
  app.innerHTML = `
    ${historyBanner()}
    <div class="kpis">
      <div class="kpi"><div class="l">Roblox players in tracked games</div><div class="v">${fmt(R.players)}</div><div class="small">${R.players_d1 ? pct((R.players - R.players_d1) / R.players_d1) + ' vs 24h ago' : '<span class="muted">24h change after first day</span>'}</div></div>
      <div class="kpi"><div class="l">Roblox games tracked</div><div class="v">${fmt(R.tracked)}</div><div class="small muted">${fmt(R.games1k)} have 1K+ players</div></div>
      <div class="kpi"><div class="l">Sub-niches</div><div class="v">${subs.length}</div><div class="small muted">${niches.micro.length} micro-niches · ${niches.patterns.length} title formulas</div></div>
      <div class="kpi"><div class="l">Steam players (tracked games)</div><div class="v">${fmt(S.players)}</div><div class="small muted">${fmt(S.tracked)} games</div></div>
    </div>
    <div class="grid2">
      <div class="card"><h3>🎯 Best opportunities (sub-niches) <a class="more" href="#niches?l=subs&c=score">all →</a></h3>${nicheMini(bestSubs, 'subs')}</div>
      <div class="card"><h3>🔥 Hot micro-niches <a class="more" href="#niches?l=micro&c=g7">all →</a></h3>${nicheMini(hotMicro, 'micro')}</div>
      <div class="card"><h3>🚀 Breakouts <a class="more" href="#rising?t=breakouts">all →</a></h3>${miniList(rising.breakouts.length ? rising.breakouts : rising.gainers)}</div>
      <div class="card"><h3>🆕 New hits (under 90 days) <a class="more" href="#rising?t=newhits">all →</a></h3>${miniList(rising.newhits, 8, 'age')}</div>
      <div class="card"><h3>🧩 Title formulas <a class="more" href="#niches?l=patterns">all →</a></h3>${nicheMini(pats, 'patterns')}</div>
      <div class="card"><h3>💰 Top Earning (Roblox chart) <a class="more" href="#charts?c=top-earning">all →</a></h3>${miniList(top, 10)}</div>
      <div class="card"><h3>🎮 Steam: ${steam && steam.lists.rising.length ? 'rising' : 'new releases'} <a class="more" href="#steam">all →</a></h3>${steamRows.length ? `<table><tbody>${steamRows.map((r, i) => `<tr class="click" data-s="${r.a}"><td class="rank">${i + 1}</td><td class="name">${steamCell(r)}</td><td class="num"><b>${fmt(r.c)}</b><div class="small">${pct(r.c1 == null ? null : (r.c - r.c1) / Math.max(r.c1, 1))}</div></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No Steam data yet.</div>'}</div>
      <div class="card"><h3>😴 Sleepers (loved, still small) <a class="more" href="#rising?t=sleepers">all →</a></h3>${miniList(rising.sleepers)}</div>
    </div>`;
};

function historyBanner() {
  const R = INFO.roblox || {};
  if (!R.hours) return '';
  if (R.hours < 24) return `<div class="banner">⏳ Tracking since ${esc(R.firstHour.replace('T', ' '))}:00 UTC (${R.hours} hourly snapshot${R.hours > 1 ? 's' : ''}). <b>24-hour growth</b> fills in after one day and <b>7-day trends</b> after a week – the dashboard gets smarter every hour.</div>`;
  if (R.days < 8) return `<div class="banner">⏳ ${R.days} day${R.days > 1 ? 's' : ''} of history so far. 24h growth is live; <b>7-day trends</b> fill in after a week.</div>`;
  return '';
}

PAGES.niches = async (p) => {
  const [_, N] = await Promise.all([games(), load('roblox_niches')]);
  const level = p.get('l') || 'genres', metric = p.get('c') || 'score', sel = p.get('n'), parent = p.get('p');
  const subs = N.genres.flatMap(g => g.subs.map(s => ({ ...s, parent: g.name, label: s.name === 'Other' ? `Other (${g.name})` : s.name })));
  const lists = { genres: N.genres, subs, micro: N.micro, patterns: N.patterns };
  const titles = { genres: 'Genres', subs: 'Sub-niches', micro: 'Micro-niches', patterns: 'Title formulas' };
  const help = {
    genres: "Roblox's main genres.", subs: "Roblox's sub-genres (e.g. Simulation › Tycoon). Best level for picking what to build.",
    micro: 'Themes found in game titles (Fishing, Dinosaurs, Brainrot…). They cut across genres.',
    patterns: 'Title formulas several different studios use right now, like "Steal a …" or "… for Animals". "Emerging" = most players are in games under 90 days old.'
  };
  const link = (o) => { const q = new URLSearchParams({ l: level, c: metric, ...o }); return '#niches?' + q.toString(); };
  const seg = (key, cur, opts) => `<div class="seg tabs">${Object.entries(opts).map(([k, v]) => `<button class="${k === cur ? 'on' : ''}" data-go="${link({ [key]: k }).slice(1)}">${v}</button>`).join('')}</div>`;
  const clickAttr = n => `data-go="${link({ n: n.name, ...(n.parent ? { p: n.parent } : {}) }).slice(1)}"`;

  if (!sel) {
    const list = lists[level].slice().sort((a, b) => b.ccu - a.ccu);
    app.innerHTML = `<h2>Niches</h2><p class="sub">${help[level]} Click any tile or row to drill in.</p>
      ${historyBanner()}
      <div class="controls">${seg('l', level, titles)}</div>
      <div class="controls"><span class="muted">Color by</span>${seg('c', metric, METRICS)}</div>
      ${tiles(list, metric, clickAttr)}
      ${table('niches', nicheCols(level === 'subs'), list, { sort: metric === 'new' ? 'new' : metric, limit: 300, rowAttr: n => `class="click" ${clickAttr(n)}` })}`;
    return;
  }
  // drill-down
  const node = lists[level].find(n => n.name === sel && (!parent || n.parent === parent));
  if (!node) { app.innerHTML = `<div class="empty">Niche not found. <a href="${link({})}">Back</a></div>`; return; }
  let members;
  if (level === 'genres') members = GAMES.filter(g => g.g1 === sel);
  else if (level === 'subs') members = GAMES.filter(g => g.g1 === parent && g.g2 === sel);
  else if (level === 'micro') members = GAMES.filter(g => (g.t || []).includes(sel));
  else { const set = new Set(node.uids || []); members = GAMES.filter(g => set.has(g.u)); }
  const childSubs = level === 'genres' ? node.subs.map(s => ({ ...s, parent: sel, label: s.name })) : null;
  app.innerHTML = `<div class="crumbs"><a data-go="${link({}).slice(1)}">Niches</a> › ${titles[level]} › <b>${esc(sel)}</b>${parent ? ` <span class="muted">in ${esc(parent)}</span>` : ''}</div>
    <h2>${esc(sel)}</h2>
    <div class="kpis">
      <div class="kpi"><div class="l">Players now</div><div class="v">${fmt(node.ccu)}</div><div class="small">${pct(node.g1)} 24h · ${pct(node.g7)} 7d</div></div>
      <div class="kpi"><div class="l">Games (10+ players)</div><div class="v">${node.games}</div><div class="small muted">${node.newGames} launched in the last 30 days</div></div>
      <div class="kpi"><div class="l">Typical game</div><div class="v">${fmt(node.median)}</div><div class="small muted">median players</div></div>
      <div class="kpi"><div class="l">Biggest game owns</div><div class="v">${share(node.top)}</div><div class="small muted">top 10 own ${share(node.top10)}</div></div>
      <div class="kpi"><div class="l">Players in new games</div><div class="v">${share(node.new)}</div><div class="small muted">games under 90 days old</div></div>
      <div class="kpi"><div class="l">Opportunity</div><div class="v">${scoreBadge(node)}</div><div class="small muted">hover for the parts</div></div>
    </div>
    ${childSubs ? `<h3>Sub-niches in ${esc(sel)}</h3><div class="controls"><span class="muted">Color by</span>${seg('c', metric, METRICS).replace(/data-go="([^"]+)"/g, (m, h) => `data-go="${h}&n=${encodeURIComponent(sel)}"`)}</div>${tiles(childSubs, metric, n => `data-go="niches?l=subs&c=${metric}&n=${encodeURIComponent(n.name)}&p=${encodeURIComponent(sel)}"`)}` : ''}
    <h3>Games (${members.length})</h3>
    ${table('nichegames', robloxCols(), members, { sort: 'c', rowAttr: gameRow })}`;
};

PAGES.rising = async (p) => {
  const [_, R] = await Promise.all([games(), load('roblox_rising')]);
  const tab = p.get('t') || 'newhits', genre = p.get('g') || '', minc = +(p.get('m') || 0);
  const T = {
    newhits: ['🆕 New hits', 'Games launched in the last 90 days, biggest first. This is where new formulas show up.'],
    breakouts: ['🚀 Breakouts', 'Doubled players in 24 hours, or doubled their daily average vs. a week ago (300+ players).'],
    gainers: ['📈 Biggest gainers 24h', 'Most players gained compared with the same hour yesterday.'],
    sleepers: ['😴 Sleepers', 'Small games (50–3K players) that players love: high like ratio and lots of favorites. Possibly good games nobody found yet.'],
    upcoming: ['⭐ Up-and-Coming', "Roblox's own Up-and-Coming chart."],
    losers: ['📉 Falling', 'Big games losing the most players vs. yesterday.'],
  };
  const genres = [...new Set(GAMES.map(g => g.g1))].sort();
  const q = o => '#rising?' + new URLSearchParams({ t: tab, g: genre, m: minc, ...o }).toString();
  let rows = (R[tab] || []).map(u => GBYID[u]).filter(Boolean);
  if (genre) rows = rows.filter(g => g.g1 === genre);
  if (minc) rows = rows.filter(g => g.c >= minc);
  const extra = [{ key: 'pos', label: '#', render: g => `<span class="rank">${rows.indexOf(g) + 1}</span>`, sort: g => -rows.indexOf(g) }];
  if (tab === 'gainers' || tab === 'losers') extra.push({ key: 'gain', label: 'Change', num: true, render: g => `<b class="${g.c >= g.c1 ? 'up' : 'down'}">${g.c >= g.c1 ? '+' : ''}${fmt(g.c - g.c1)}</b>`, sort: g => g.c - g.c1 });
  app.innerHTML = `<h2>Rising games</h2><p class="sub">${T[tab][1]}</p>${historyBanner()}
    <div class="tabs">${Object.entries(T).map(([k, v]) => `<button class="${k === tab ? 'on' : ''}" data-go="${q({ t: k }).slice(1)}">${v[0]}</button>`).join('')}</div>
    <div class="controls"><select id="fg"><option value="">All genres</option>${genres.map(g => `<option ${g === genre ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select>
      <select id="fm">${[0, 100, 500, 1000, 5000].map(v => `<option value="${v}" ${v === minc ? 'selected' : ''}>${v ? fmt(v) + '+ players' : 'Any size'}</option>`).join('')}</select>
      <span class="muted small">${rows.length} games</span></div>
    ${table('rising', robloxCols(extra), rows, { sort: 'pos', dir: -1, rowAttr: gameRow })}`;
  $('#fg').onchange = e => location.hash = q({ g: e.target.value });
  $('#fm').onchange = e => location.hash = q({ m: e.target.value });
};

PAGES.charts = async (p) => {
  const [_, C] = await Promise.all([games(), load('roblox_charts')]);
  const sid = p.get('c') || 'top-earning';
  const rows = (C.lists[sid] || []).map(r => ({ ...(GBYID[r.u] || { u: r.u, n: '(unknown)', g1: '', g2: '', cr: '' }), r: r.r, pr: r.pr }));
  const mv = r => r.pr == null ? '<span class="chip new">NEW</span>' : r.pr === r.r ? '<span class="flat mv">=</span>' : r.pr > r.r ? `<span class="up mv">▲${r.pr - r.r}</span>` : `<span class="down mv">▼${r.r - r.pr}</span>`;
  app.innerHTML = `<h2>Roblox Charts</h2><p class="sub">Roblox's official charts, with movement vs. yesterday. "Top Earning" is the best public signal of which games make money.</p>
    <div class="controls"><select id="cs">${Object.entries(C.names).map(([k, v]) => `<option value="${k}" ${k === sid ? 'selected' : ''}>${esc(v)}</option>`).join('')}</select></div>
    ${table('chart', robloxCols([{ key: 'r', label: '#', render: r => `<span class="rank">${r.r}</span>${mv(r)}`, sort: r => -r.r }]), rows, { sort: 'r', rowAttr: gameRow, limit: 200 })}`;
  $('#cs').onchange = e => location.hash = 'charts?c=' + e.target.value;
};

PAGES.ideas = async (p) => {
  const qtext = p.get('q') || '', inDesc = p.get('d') === '1';
  app.innerHTML = `<h2>Idea Checker</h2><p class="sub">Type an idea and see who already does it on Roblox (and Steam): how many games, how big they are, and whether copies are flooding in. Separate alternatives with commas, e.g. <i>pan for gold, gold rush, prospecting</i>.</p>
    <form id="iform" class="controls"><input type="search" id="iq" placeholder="e.g. aquarium, dinosaur dig, sumo" value="${esc(qtext)}" autofocus>
      <label class="chk"><input type="checkbox" id="id" ${inDesc ? 'checked' : ''}> also search descriptions</label>
      <button class="tabs-on" style="background:var(--accent);border:0;color:#fff;border-radius:8px;padding:7px 14px;cursor:pointer;font-weight:700">Check idea</button></form>
    <div id="ires">${qtext ? '<div class="loading">Searching…</div>' : '<div class="empty">Try something like <a href="#ideas?q=fishing">fishing</a>, <a href="#ideas?q=steal%20a">steal a</a>, <a href="#ideas?q=zoo">zoo</a> or <a href="#ideas?q=sumo">sumo</a>.</div>'}</div>`;
  $('#iform').onsubmit = e => { e.preventDefault(); location.hash = 'ideas?' + new URLSearchParams({ q: $('#iq').value.trim(), d: $('#id').checked ? '1' : '0' }); };
  if (!qtext) return;
  const [idx, steam] = await Promise.all([load('roblox_search'), loadOpt('steam'), games()]);
  const phrases = qtext.toLowerCase().split(',').map(s => s.trim().split(/\s+/).filter(Boolean)).filter(a => a.length);
  const hit = text => phrases.some(words => words.every(w => text.includes(w)));
  const rows = idx.filter(r => hit((r[1] + (inDesc ? ' ' + r[2] : '')).toLowerCase()))
    .map(r => ({ u: r[0], n: r[1], c: r[3], ct: r[4], g1: r[5], g2: r[6], cr: r[7], p: r[8], v: r[9] }))
    .sort((a, b) => b.c - a.c);
  const alive = rows.filter(r => r.c >= 10), total = rows.reduce((s, r) => s + r.c, 0);
  const now = Date.now(), dayMs = 864e5;
  const ageOf = r => r.ct ? (now - new Date(r.ct).getTime()) / dayMs : 9999;
  const m30 = rows.filter(r => ageOf(r) <= 30).length, m90 = rows.filter(r => ageOf(r) <= 90).length;
  const studios = new Set(alive.map(r => r.cr)).size;
  const topShare = total ? rows[0].c / total : 0;
  let v;
  if (!alive.length) v = ['open', '🟢 Wide open – nobody has players with this right now. Check the list below: if there are dead games, people tried and it didn\'t stick.'];
  else if (topShare > 0.7 && rows[0].c > 5000) v = ['sat', `🔴 Dominated – "${esc(rows[0].n)}" owns ${share(topShare)} of all players here. You'd need a clearly better twist.`];
  else if (m90 >= 8) v = ['sat', `🟠 Clone wave – ${m90} new games in the last 90 days. This formula is getting saturated fast.`];
  else if (total >= 20000 && alive.length >= 10) v = ['mid', `🟡 Busy but proven – big demand (${fmt(total)} players) and lots of competition (${alive.length} live games).`];
  else if (total >= 1000) v = ['open', `🟢 Proven and not crowded – real demand (${fmt(total)} players) with only ${alive.length} live game${alive.length > 1 ? 's' : ''}.`];
  else v = ['mid', `🟡 Small – only ${fmt(total)} players across ${alive.length} live games. Low competition, but low proven demand.`];
  // clone-wave histogram: games created per month, last 12 months
  const months = []; const d0 = new Date(); d0.setDate(1);
  for (let i = 11; i >= 0; i--) { const d = new Date(d0.getFullYear(), d0.getMonth() - i, 1); months.push(d.toISOString().slice(0, 7)); }
  const counts = months.map(m => rows.filter(r => (r.ct || '').startsWith(m)).length), mx = Math.max(1, ...counts);
  // Steam side (mini gap finder)
  const sm = steam ? Object.values(steam.apps).filter(a => hit((a.n + ' ' + (a.tags || []).join(' ') + ' ' + (a.genres || []).join(' ')).toLowerCase())).sort((a, b) => (b.c || 0) - (a.c || 0)) : [];
  const cols = [
    { key: 'n', label: 'Game', cls: 'name', render: r => GBYID[r.u] ? gameCell(GBYID[r.u]) : `<div class="t"><b>${esc(r.n)}</b></div><div class="s muted">${esc(r.g1)} › ${esc(r.g2)} · ${esc(r.cr)}</div>`, sort: r => r.n.toLowerCase() },
    { key: 'c', label: 'Players now', num: true, render: r => `<b>${fmt(r.c)}</b>` },
    { key: 'ct', label: 'Created', num: true, render: r => esc(r.ct || '—') },
    { key: 'v', label: 'Visits', num: true, render: r => fmt(r.v) },
    { key: 'open', label: '', render: r => r.p ? `<a href="https://www.roblox.com/games/${r.p}" target="_blank" rel="noopener">Open ↗</a>` : '' },
  ];
  $('#ires').innerHTML = `<div class="verdict ${v[0]}">${v[1]}</div>
    <div class="kpis">
      <div class="kpi"><div class="l">Matching games</div><div class="v">${rows.length}</div><div class="small muted">${alive.length} with 10+ players</div></div>
      <div class="kpi"><div class="l">Players now</div><div class="v">${fmt(total)}</div><div class="small muted">${studios} different studios</div></div>
      <div class="kpi"><div class="l">Biggest game owns</div><div class="v">${share(topShare)}</div><div class="small muted">${rows[0] ? esc(rows[0].n).slice(0, 34) : '—'}</div></div>
      <div class="kpi"><div class="l">New copies</div><div class="v">${m30} / ${m90}</div><div class="small muted">made in last 30 / 90 days</div></div>
    </div>
    <div class="grid2"><div class="card"><h3>Clone wave – games created per month</h3><div class="hist">${counts.map((c, i) => `<div style="height:${c / mx * 100}%" title="${months[i]}: ${c} games"></div>`).join('')}</div><div class="histlab">${months.map(m => `<span>${m.slice(5)}</span>`).join('')}</div><p class="small muted">Only counts games the tracker has seen (games that had players at some point).</p></div>
    <div class="card"><h3>On Steam (${sm.length})</h3>${sm.length ? `<table><tbody>${sm.slice(0, 6).map(a => `<tr class="click" data-s="${a.a}"><td class="name">${steamCell(a)}</td><td class="num"><b>${fmt(a.c)}</b><div class="small muted">players</div></td></tr>`).join('')}</tbody></table>` : '<div class="empty">No tracked Steam game matches. If it\'s big on Steam but missing here, it may be a gap.</div>'}</div></div>
    <h3 style="margin-top:16px">Roblox games (${rows.length})</h3>
    ${table('ideas', cols, rows, { sort: 'c', rowAttr: r => GBYID[r.u] ? gameRow(r) : '', limit: 150 })}`;
};

/* ---------- Steam ---------- */
function steamCell(a) {
  const tags = (a.tags || []).slice(0, 3).map(t => `<span class="chip">${esc(t)}</span>`).join('');
  const isNew = a.age != null && a.age >= 0 && a.age <= 60 ? '<span class="chip new">NEW</span>' : '';
  const img = a.img || `https://cdn.cloudflare.steamstatic.com/steam/apps/${a.a}/header.jpg`;
  return `<div class="gname"><img loading="lazy" src="${esc(img)}" alt="" style="width:74px;height:35px;border-radius:6px" onerror="this.style.visibility='hidden'"><div><div class="t">${esc(a.n)}</div><div class="s">${esc(a.rel || '')}${a.free ? ' · Free' : a.price ? ' · $' + a.price.toFixed(2) : ''}</div><div>${isNew}${tags}</div></div></div>`;
}
const s24 = a => a.c1 == null || a.c == null ? null : (a.c - a.c1) / Math.max(a.c1, 1);
const s7 = a => a.a7 == null ? null : (a.av - a.a7) / Math.max(a.a7, 1);
function steamCols(extra = []) {
  return [
    { key: 'w', label: '', render: a => star('s:' + a.a), sort: a => watched('s:' + a.a) ? 1 : 0 },
    ...extra,
    { key: 'n', label: 'Game', cls: 'name', render: steamCell, sort: a => a.n.toLowerCase() },
    { key: 'c', label: 'Players now', num: true, render: a => `<b>${fmt(a.c)}</b>` },
    { key: 's24', label: '24h', num: true, render: a => pct(s24(a)), sort: s24 },
    { key: 's7', label: '7d', num: true, render: a => pct(s7(a)), sort: s7 },
    { key: 'sp', label: '14-day trend', render: a => spark(a.sp), sort: a => a.av },
    { key: 'age', label: 'Released', num: true, render: a => age(a.age), sort: a => a.age == null ? null : -a.age },
    { key: 'rev', label: 'Reviews', num: true, render: a => a.rev ? `${fmt(a.rev)} <span class="small ${a.pr >= .8 ? 'up' : a.pr < .6 ? 'down' : 'flat'}">${Math.round(a.pr * 100)}%</span>` : '—' },
  ];
}
PAGES.steam = async (p) => {
  const S = await loadOpt('steam');
  if (!S) { app.innerHTML = '<div class="empty">No Steam data yet.</div>'; return; }
  await games();
  const tab = p.get('t') || 'mostplayed', metric = p.get('c') || 'score', sel = p.get('n');
  const T = { mostplayed: 'Most played', popularnew: 'New & Trending', topsellers: 'Top sellers', rising: 'Rising 24h', newrising: 'New releases (≤120 days)', tags: 'Tag niches', genres: 'Genre niches' };
  const q = o => 'steam?' + new URLSearchParams({ t: tab, c: metric, ...o }).toString();
  let body;
  if (tab === 'tags' || tab === 'genres') {
    const list = S[tab].slice().sort((a, b) => b.ccu - a.ccu);
    if (sel) {
      const key = tab === 'tags' ? 'tags' : 'genres';
      const rows = Object.values(S.apps).filter(a => (a[key] || []).includes(sel));
      body = `<div class="crumbs"><a data-go="${q({ n: '' })}">${T[tab]}</a> › <b>${esc(sel)}</b></div>${table('steamn', steamCols(), rows, { sort: 'c', rowAttr: a => `data-s="${a.a}" class="click"` })}`;
    } else {
      const seg = `<div class="seg tabs">${Object.entries(METRICS).map(([k, v]) => `<button class="${k === metric ? 'on' : ''}" data-go="${q({ c: k })}">${v}</button>`).join('')}</div>`;
      body = `<p class="sub">Steam user tags as niches. Steam data covers the ~${fmt(Object.keys(S.apps).length)} games on Steam's charts, so it shows what's hot at the top, not the whole store. "New" = released in the last 180 days.</p>
        <div class="controls"><span class="muted">Color by</span>${seg}</div>${tiles(list, metric, n => `data-go="${q({ n: n.name })}"`, n => { const a = (n.leaders || [])[0]; return a ? ((S.apps[a] || {}).img || `https://cdn.cloudflare.steamstatic.com/steam/apps/${a}/header.jpg`) : null; })}
        ${table('steamtags', nicheCols(false).filter(c => c.key !== 'leaders').concat([{ key: 'lead', label: 'Leaders', render: n => (n.leaders || []).slice(0, 3).map(a => S.apps[a] ? esc(S.apps[a].n) : '').join(', '), sort: n => n.ccu }]), list, { sort: metric, rowAttr: n => `class="click" data-go="${q({ n: n.name })}"`, limit: 300 })}`;
    }
  } else {
    let rows, extra = [];
    if (tab === 'mostplayed') {
      rows = S.lists.mostplayed.map(r => ({ ...(S.apps[r.a] || { a: String(r.a), n: '#' + r.a }), r: r.r, lw: r.lw, pk: r.pk }));
      extra = [{ key: 'r', label: '#', render: a => `<span class="rank">${a.r}</span>${a.lw ? (a.lw > a.r ? `<span class="up mv">▲${a.lw - a.r}</span>` : a.lw < a.r ? `<span class="down mv">▼${a.r - a.lw}</span>` : '') : '<span class="chip new">NEW</span>'}`, sort: a => -a.r },
      { key: 'pk', label: 'Daily peak', num: true, render: a => fmt(a.pk) }];
    } else {
      rows = (S.lists[tab] || []).map((a, i) => ({ ...(S.apps[String(a)] || { a: String(a), n: '#' + a }), r: i + 1 }));
      extra = [{ key: 'r', label: '#', render: a => `<span class="rank">${a.r}</span>`, sort: a => -a.r }];
    }
    body = table('steam', steamCols(extra), rows, { sort: 'r', rowAttr: a => `data-s="${a.a}" class="click"`, limit: 150 });
  }
  app.innerHTML = `<h2>Steam</h2><p class="sub">What's hot on Steam right now – handy for spotting concepts that aren't on Roblox yet (use the Idea Checker to compare).</p>${historyBanner()}
    <div class="tabs">${Object.entries(T).map(([k, v]) => `<button class="${k === tab ? 'on' : ''}" data-go="${'steam?t=' + k}">${v}</button>`).join('')}</div>${body}`;
};

PAGES.watch = async () => {
  const [_, S] = await Promise.all([games(), loadOpt('steam')]);
  const w = getWatch();
  const r = w.filter(k => k.startsWith('r:')).map(k => GBYID[k.slice(2)]).filter(Boolean);
  const s = S ? w.filter(k => k.startsWith('s:')).map(k => S.apps[k.slice(2)]).filter(Boolean) : [];
  const missing = w.length - r.length - s.length;
  app.innerHTML = `<h2>★ Watchlist</h2><p class="sub">Tap the ★ next to any game to follow it here (saved in this browser). Great for competitors and games you want to learn from.</p>
    <h3>Roblox (${r.length})</h3>${table('wr', robloxCols(), r, { sort: 'c', rowAttr: gameRow })}
    <h3 style="margin-top:18px">Steam (${s.length})</h3>${table('ws', steamCols(), s, { sort: 'c', rowAttr: a => `data-s="${a.a}" class="click"` })}
    ${missing > 0 ? `<p class="small muted">${missing} watched game(s) have under 10 players right now, so they're not in today's tables.</p>` : ''}`;
};

/* ---------- detail modals ---------- */
let charts = [];
function openModal(html) {
  charts.forEach(c => c.destroy()); charts = [];
  $('#mbody').innerHTML = html; $('#modal').classList.add('open'); document.body.style.overflow = 'hidden';
}
function closeModal() { $('#modal').classList.remove('open'); document.body.style.overflow = ''; charts.forEach(c => c.destroy()); charts = []; }
$('#mclose').onclick = closeModal;
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });
const stat = (l, v) => `<div class="stat"><div class="l">${l}</div><div class="v">${v}</div></div>`;
function lineChart(canvasId, labels, datasets) {
  if (!window.Chart) return;
  const el = document.getElementById(canvasId); if (!el) return;
  charts.push(new Chart(el, {
    type: 'line', data: { labels, datasets },
    options: {
      responsive: true, maintainAspectRatio: false, interaction: { mode: 'index', intersect: false },
      plugins: { legend: { labels: { color: '#8a93a8', boxWidth: 12 } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw == null ? '—' : Number(c.raw).toLocaleString()}` } } },
      scales: { x: { ticks: { color: '#8a93a8', maxTicksLimit: 8, autoSkip: true }, grid: { color: '#1f2533' } }, y: { beginAtZero: true, ticks: { color: '#8a93a8', callback: v => fmt(v) }, grid: { color: '#1f2533' } } }
    }
  }));
}
async function openGame(uid) {
  await games();
  const g = GBYID[uid];
  if (!g) return;
  openModal('<div class="loading">Loading…</div>');
  let d = null;
  try { d = await fetch(`data/g/${uid}.json?v=${encodeURIComponent(BUILD)}`).then(r => r.ok ? r.json() : null); } catch (e) { }
  const lastDay = d && d.d.length ? d.d[d.d.length - 1] : null;
  const chartNames = (INFO.roblox || {}).chartNames || {};
  const chartRows = d ? Object.entries(d.charts).map(([sid, arr]) => ({ sid, last: arr[arr.length - 1], best: Math.min(...arr.map(x => x[1])), days: arr.length })).sort((a, b) => b.last[0].localeCompare(a.last[0]) || a.last[1] - b.last[1]) : [];
  $('#mbody').innerHTML = `
    <div class="mhead">${g.i ? `<img src="${esc(g.i)}" alt="">` : ''}<div><h2>${esc(g.n)}</h2>
      <div class="muted">${esc(g.cr)}${g.crv ? ' ✔' : ''} · ${esc(g.g1)} › ${esc(g.g2)}</div>
      <div>${(g.t || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')} ${star('r:' + g.u)} ${g.p ? `<a href="https://www.roblox.com/games/${g.p}" target="_blank" rel="noopener">Open on Roblox ↗</a>` : ''}</div></div></div>
    <div class="stats">
      ${stat('Players now', fmt(g.c))}${stat('vs 24h ago', pct(g24(g)))}${stat('Avg today', fmt(g.a))}${stat('vs 7 days ago', pct(g7(g)))}
      ${stat('Peak today', fmt(lastDay ? lastDay[2] : null))}${stat('Total visits', fmt(g.v))}${stat('Visits / day', fmt(g.vpd))}${stat('Like ratio', g.lr == null ? '—' : Math.round(g.lr * 100) + '%')}
      ${stat('Favorites / 1k visits', g.fpk == null ? '—' : g.fpk.toFixed(1))}${stat('Created', d && d.created ? d.created.slice(0, 10) + ` (${age(g.age)})` : age(g.age))}${stat('Last update', g.upd == null ? '—' : g.upd < 1 ? 'today' : g.upd + ' days ago')}${stat('Top Earning rank', g.er ? '💰 #' + g.er : '—')}
    </div>
    ${d ? `<h3>Players – last 7 days (hourly, ▲ = game update)</h3><div class="chartbox"><canvas id="ch1"></canvas></div>
    ${d.d.length >= 2 ? `<h3>Daily average & peak</h3><div class="chartbox"><canvas id="ch2"></canvas></div>` : ''}
    <div class="grid2">
      <div class="card"><h3>Title history</h3><div class="hlist">${d.names.slice().reverse().map(n => `<div><span class="muted small">${esc(n[0])}</span><br>${esc(n[1])}</div>`).join('') || '<span class="muted">No changes seen yet.</span>'}</div></div>
      <div class="card"><h3>Chart placements (60 days)</h3><div class="hlist">${chartRows.map(c => `<div><b>${esc(chartNames[c.sid] || c.sid)}</b> – now #${c.last[1]} <span class="muted small">(${esc(c.last[0])}) · best #${c.best} · ${c.days} day${c.days > 1 ? 's' : ''}</span></div>`).join('') || '<span class="muted">Not on any chart yet.</span>'}</div></div>
      <div class="card"><h3>Icon & thumbnail history</h3><div class="icons">${d.icons.slice().reverse().map(i => `<figure><img src="${esc(i[1])}" loading="lazy" alt=""><figcaption>${esc(i[0].slice(0, 10))}</figcaption></figure>`).join('') || '<span class="muted">No icon changes seen yet.</span>'}</div>
        <div class="icons" style="margin-top:10px">${(d.thumbs || []).slice().reverse().map(i => `<figure><img src="${esc(i[1])}" loading="lazy" alt="" style="width:160px;height:90px"><figcaption>${esc(i[0].slice(0, 10))}</figcaption></figure>`).join('')}</div></div>
      <div class="card"><h3>Description</h3><div class="small" style="white-space:pre-wrap;max-height:180px;overflow-y:auto">${esc(d.desc)}</div></div>
    </div>` : '<div class="empty">Detailed history is kept for games with 20+ players.</div>'}`;
  if (d) {
    const labels = d.h.map(x => x[0].slice(5).replace('T', ' ') + 'h');
    const hourIdx = {}; d.h.forEach((x, i) => hourIdx[x[0]] = i);
    const upd = d.h.map(() => null);
    (d.ups || []).forEach(u => { const k = u.slice(0, 13); if (hourIdx[k] != null) upd[hourIdx[k]] = d.h[hourIdx[k]][1]; });
    lineChart('ch1', labels, [
      { label: 'Players', data: d.h.map(x => x[1]), borderColor: '#8b6cff', backgroundColor: 'rgba(139,108,255,.15)', fill: true, pointRadius: 0, tension: .25 },
      { label: 'Update', data: upd, showLine: false, pointStyle: 'triangle', pointRadius: 7, borderColor: '#ffb547', backgroundColor: '#ffb547' }]);
    if (d.d.length >= 2) lineChart('ch2', d.d.map(x => x[0].slice(5)), [
      { label: 'Daily average', data: d.d.map(x => x[1]), borderColor: '#36c2ff', pointRadius: 2, tension: .25 },
      { label: 'Daily peak', data: d.d.map(x => x[2]), borderColor: '#2fd47a', pointRadius: 2, tension: .25, borderDash: [4, 3] }]);
  }
}
async function openSteam(appid) {
  const S = await loadOpt('steam'); if (!S) return;
  const a = S.apps[appid]; if (!a) return;
  openModal(`<div class="mhead">${a.img ? `<img class="wide" src="${esc(a.img)}" alt="">` : ''}<div><h2>${esc(a.n)}</h2>
      <div class="muted">${esc(a.rel || '')} · ${(a.genres || []).map(esc).join(', ')}</div>
      <div>${(a.tags || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')} ${star('s:' + a.a)} <a href="https://store.steampowered.com/app/${a.a}" target="_blank" rel="noopener">Steam page ↗</a> · <a href="#ideas?q=${encodeURIComponent((a.tags || [])[0] || a.n)}">Check on Roblox →</a></div></div></div>
    <div class="stats">${stat('Players now', fmt(a.c))}${stat('vs 24h ago', pct(s24(a)))}${stat('Avg today', fmt(a.av))}${stat('vs 7 days ago', pct(s7(a)))}
      ${stat('Reviews', a.rev ? fmt(a.rev) : '—')}${stat('Positive', a.pr == null ? '—' : Math.round(a.pr * 100) + '%')}${stat('Owners (est.)', esc(a.own || '—'))}${stat('Price', a.free ? 'Free' : a.price ? '$' + a.price.toFixed(2) : '—')}</div>
    <h3>Daily average players (14 days)</h3><div class="chartbox"><canvas id="ch3"></canvas></div>`);
  lineChart('ch3', a.sp.map((_, i) => i === a.sp.length - 1 ? 'today' : `-${a.sp.length - 1 - i}d`), [{ label: 'Daily average', data: a.sp, borderColor: '#36c2ff', pointRadius: 2, tension: .25, spanGaps: true }]);
}

/* ---------- router ---------- */
async function route() {
  const h = location.hash.slice(1) || 'overview';
  const [page, qs] = h.split('?');
  document.querySelectorAll('#nav a').forEach(a => a.classList.toggle('on', a.dataset.page === page));
  const fn = PAGES[page] || PAGES.overview;
  try { await fn(new URLSearchParams(qs || '')); }
  catch (e) { console.error(e); app.innerHTML = `<div class="empty">Couldn't load this page yet – the first data run may still be in progress. (${esc(e.message)})</div>`; }
  window.scrollTo(0, 0);
}
async function start() {
  try { INFO = await fetch('data/info.json?t=' + Date.now()).then(r => r.json()); }
  catch (e) { app.innerHTML = '<div class="empty">No data yet – the first hourly run will create it.</div>'; return; }
  BUILD = INFO.built || '';
  const R = INFO.roblox || {}, S = INFO.steam || {};
  $('#updated').textContent = `Updated ${ago(INFO.built)} · ${fmt(R.tracked)} Roblox games · ${fmt(S.tracked)} Steam games`;
  window.addEventListener('hashchange', route);
  route();
}
start();
