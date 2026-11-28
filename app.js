/* Dashboard UI. Loads data/latest.json, runs FPLX.build() (analysis.js) and renders tabs + drill-downs. */
(function () {
  'use strict';
  const $app = document.getElementById('app');
  const SETKEY = 'fplx-settings-v2';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const f1 = (x) => (x == null || !isFinite(x) ? '–' : x.toFixed(1));
  const f2 = (x) => (x == null || !isFinite(x) ? '–' : x.toFixed(2));
  const sgn = (x, d) => (x == null || !isFinite(x) ? '–' : (x > 0 ? '+' : '') + x.toFixed(d == null ? 1 : d));
  const sum = (a) => a.reduce((s, x) => s + x, 0);

  let data, M;
  const state = { tab: 'overview', drill: null, mgr: null, sort: {}, fx: 'att', oppPos: 'ALL', oppMaxRivals: 18, oppMaxOwn: 100, oppMaxPrice: 15, q: '', plPos: 'ALL', settings: {}, wposSel: 2, setOpen: false };
  try { Object.assign(state.settings, JSON.parse(localStorage.getItem(SETKEY) || '{}')); } catch (e) {}

  // ---------- helpers
  function diffColor(d) { const t = Math.max(0, Math.min(1, (d - 1) / 4)); return `hsl(${Math.round(125 - t * 125)} 52% ${Math.round(36 + (0.5 - Math.abs(t - 0.5)) * 6)}%)`; }
  const pos = (p) => `<span class="fx-pos ${p.posName}">${p.posName}</span>`;
  const pl = (p, extra) => `<a class="fx-link" data-act="player" data-id="${p.id}">${esc(p.name)}</a>${extra || ''}`;
  const tm = (id) => esc(M.teamById[id].short);
  function flag(p) { return p.flagged ? ` <span class="fx-tag b" title="${esc(p.news)}">${p.status === 'a' ? (p.chance + '%') : p.status === 'd' ? (p.chance + '%') : p.status.toUpperCase()}</span>` : ''; }
  function saveSettings() { try { localStorage.setItem(SETKEY, JSON.stringify(state.settings)); } catch (e) {} }
  function rebuild() { M = FPLX.build(data, state.settings); state.sim = null; state.fcRes = null; }

  // generic sortable table
  function table(id, cols, rows, o) {
    o = o || {};
    const s = state.sort[id] || o.sort || { k: cols[0].k, d: -1 };
    const col = cols.find((c) => c.k === s.k) || cols[0];
    const val = (r) => (col.v ? col.v(r) : r[col.k]);
    const sorted = rows.slice().sort((a, b) => { const x = val(a), y = val(b); if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1; return (typeof x === 'string' ? x.localeCompare(y) : x - y) * s.d; });
    const lim = o.limit ? sorted.slice(0, o.limit) : sorted;
    return `<div class="fx-scroll" style="${o.maxH ? 'max-height:' + o.maxH : ''}"><table class="fx-t"><thead><tr>${cols.map((c) => `<th class="${c.l ? 'l' : ''} ${c.k === s.k ? 'on' : ''}" data-act="sort" data-table="${id}" data-k="${c.k}" data-d="${c.k === s.k ? -s.d : (c.l ? 1 : -1)}" title="${esc(c.tip || '')}">${c.h}${c.k === s.k ? (s.d < 0 ? ' ↓' : ' ↑') : ''}</th>`).join('')}</tr></thead><tbody>${lim.map((r) => `<tr class="${o.row ? 'click' : ''} ${o.cls ? o.cls(r) : ''}" ${o.row ? `data-act="${o.row.act}" data-id="${o.row.id(r)}"` : ''}>${cols.map((c) => `<td class="${c.l ? 'l' : ''}">${c.r(r)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
  }

  // top N affordable alternatives, comma separated, each with price and score gain vs the current player
  function altList(s) {
    const n = M.opts.altCount || 4, mine = s.p.score === null ? -1 : s.p.score;
    return s.cands.slice(0, n).map((c) => `${pl(c)} <span class="fx-mut">£${f1(c.price)}m</span> <span class="fx-good">${sgn(c.score - mine)}</span>`).join(', ');
  }
  const CLUB = { ARS: '#EF0107', AVL: '#670E36', BOU: '#DA291C', BRE: '#E30613', BHA: '#0057B8', CHE: '#034694', COV: '#59CBE8', CRY: '#1B458F', EVE: '#003399', FUL: '#444444', HUL: '#F5A12D', IPS: '#3A64A3', LEE: '#E5B800', LIV: '#C8102E', MCI: '#6CABDD', MUN: '#DA291C', NEW: '#333333', NFO: '#DD0000', TOT: '#132257', SUN: '#EB172B', BUR: '#6C1D45', WHU: '#7A263A', WOL: '#FDB913', LEI: '#003090' };
  const clubColor = (t) => CLUB[t.short] || '#888888';
  // badge: tries several official badge URLs in turn, then falls back to a coloured circle with the club code
  const BADGE = ['https://resources.premierleague.com/premierleague/badges/70/t{c}.png', 'https://resources.premierleague.com/premierleague25/badges/t{c}.png', 'https://resources.premierleague.com/premierleague25/badges-alt/{c}.svg', 'https://resources.premierleague.com/premierleague/badges/t{c}.svg'];
  window.__badgeNext = (img) => { const i = +img.dataset.i + 1, c = img.dataset.c; if (i < BADGE.length) { img.dataset.i = i; img.src = BADGE[i].replace('{c}', c); } else { const d = document.createElement('span'); d.className = 'fx-badge fx-badge-fb'; d.style.background = img.dataset.col; d.textContent = img.dataset.s; img.replaceWith(d); } };
  const badge = (t) => (t ? (t.code != null ? `<img class="fx-badge" alt="" data-i="0" data-c="${t.code}" data-s="${esc(t.short)}" data-col="${clubColor(t)}" src="${BADGE[0].replace('{c}', t.code)}" onerror="__badgeNext(this)">` : `<span class="fx-badge fx-badge-fb" style="background:${clubColor(t)}">${esc(t.short)}</span>`) : '');
  function keyNums(p) {
    if (p.pos === 1) return `xGC ${f2(p.xgc90b)} · CS ${Math.round(p.csProb * 100)}% · saves ${f1(p.saves90b)}`;
    if (p.pos === 2) return `xGC ${f2(p.xgc90b)} · CS ${Math.round(p.csProb * 100)}% · xGI ${f2(p.xgi90b)} · DC ${f2(p.dc90b)}`;
    return `xGI ${f2(p.xgi90b)} · DC ${f2(p.dc90b)}`;
  }

  // ---------- reusable column sets
  const colsPlayer = () => [
    { k: 'name', h: 'Player', l: 1, v: (p) => p.name, r: (p) => pl(p, flag(p)) },
    { k: 'pos', h: 'Pos', l: 1, v: (p) => p.pos, r: pos },
    { k: 'team', h: 'Club', l: 1, v: (p) => p.teamShort, r: (p) => esc(p.teamShort) },
    { k: 'price', h: '£m', r: (p) => f1(p.price) },
    { k: 'score', h: 'Score', tip: 'Opportunity score (higher = better pick right now): underlying numbers, fixtures, value, regression, minutes security, minus availability worries', v: (p) => p.score, r: (p) => (p.score == null ? '–' : `<b>${sgn(p.score)}</b>`) },
    { k: 'xpts90b', h: 'xPts/90', tip: 'Expected FPL points per 90 from underlying numbers, position-specific (GK/DEF: goals conceded, saves, defensive contributions; MID/FWD: xG, xA). Blend of season and recent, shrunk toward position average', r: (p) => f2(p.xpts90b) },
    { k: 'key', h: 'Key numbers', l: 1, tip: 'The underlying numbers that matter for this position (per 90)', v: (p) => p.xpts90b, r: keyNums },
    { k: 'delta', h: 'Pts vs xPts', tip: 'Points scored (excluding bonus) minus points expected from underlying numbers over the season. Positive = over-performing (regression risk), negative = due', r: (p) => `<span class="${p.delta > 3 ? 'fx-bad' : p.delta < -3 ? 'fx-good' : ''}">${sgn(p.delta)}</span>` },
    { k: 'fixEase', h: 'Fixtures', tip: 'Fixture ease over the chosen horizon for this position (higher = easier)', r: (p) => sgn(p.fixEase, 2) },
    { k: 'security', h: 'Mins %', tip: 'Share of available minutes played over last 3 gameweeks', v: (p) => p.security, r: (p) => Math.round(p.security * 100) + '%' },
    { k: 'own', h: 'Own %', r: (p) => f1(p.own) },
    { k: 'rivals', h: 'Rivals', tip: 'How many of your league rivals own him', r: (p) => p.rivals + (p.mine ? ' <span class="fx-tag g">mine</span>' : '') },
  ];

  // ---------- chart helpers
  function gwChart(p) {
    const rs = M.rows[p.id] || [];
    if (!rs.length) return '<p class="fx-note">No minutes yet.</p>';
    const W = 560, H = 150, pad = 26, n = M.curGw;
    const maxY = Math.max(6, ...rs.map((r) => Math.max(r.pts, (r.xg + r.xa) * 4)));
    const bw = (W - pad * 2) / n;
    let bars = '', dots = '', xl = '';
    for (let g = 1; g <= n; g++) {
      const r = rs.find((q) => q.gw === g), x = pad + (g - 1) * bw;
      if (r) {
        const h = (r.pts / maxY) * (H - pad - 8);
        bars += `<rect x="${x + 2}" y="${H - pad - h}" width="${bw - 4}" height="${h}" fill="currentColor" opacity=".25"><title>GW${g}: ${r.pts} pts, ${r.min} mins, xG ${r.xg} xA ${r.xa}</title></rect>`;
        const y = H - pad - (((r.xg + r.xa) * 4) / maxY) * (H - pad - 8);
        dots += `<circle cx="${x + bw / 2}" cy="${y}" r="4" fill="var(--accent)"><title>GW${g} xGI ${f2(r.xg + r.xa)}</title></circle>`;
      }
      if (g % 2 === 1 || n < 12) xl += `<text x="${x + bw / 2}" y="${H - 8}" text-anchor="middle">${g}</text>`;
    }
    return `<svg class="fx-chart" viewBox="0 0 ${W} ${H}" width="100%" style="color:var(--fg)">${bars}${dots}${xl}<line x1="${pad}" x2="${W - pad}" y1="${H - pad}" y2="${H - pad}" stroke="var(--line)"/></svg>
      <p class="fx-note">Bars = points per gameweek; blue dots = xG+xA (scaled ×4 so they share the axis). Dots well above the bars mean unlucky; bars well above dots mean lucky.</p>`;
  }
  function scatter(list) {
    const W = 640, H = 300, L = 38, B = 28, T = 10, R = 10;
    if (!list.length) return '<p class="fx-note">Nothing matches these filters.</p>';
    const xs = list.map((p) => p.price), ys = list.map((p) => p.xpts90b);
    const x0 = Math.floor(Math.min(...xs)), x1 = Math.ceil(Math.max(...xs)), y1 = Math.max(...ys) * 1.05;
    const X = (v) => L + ((v - x0) / (x1 - x0 || 1)) * (W - L - R), Y = (v) => H - B - (v / y1) * (H - B - T);
    const col = { GK: '#b8860b', DEF: '#2e7d4f', MID: '#2b5fd9', FWD: '#b03a5b' };
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = (y1 / 4) * i; g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${Y(v) + 3}" text-anchor="end">${v.toFixed(2)}</text>`; }
    for (let v = x0; v <= x1; v += Math.max(1, Math.round((x1 - x0) / 8))) g += `<text x="${X(v)}" y="${H - 10}" text-anchor="middle">£${v}</text>`;
    const pts = list.slice(0, 300).map((p) => `<circle data-act="player" data-id="${p.id}" cx="${X(p.price)}" cy="${Y(p.xpts90b)}" r="${p.rivals <= 1 ? 5.5 : 3.5}" fill="${col[p.posName]}" opacity="${p.rivals <= 1 ? 0.95 : 0.45}" style="cursor:pointer"><title>${esc(p.name)} (${p.teamShort}) £${f1(p.price)} xPts/90 ${f2(p.xpts90b)} score ${sgn(p.score)} owned by ${p.rivals} rivals</title></circle>`).join('');
    return `<svg class="fx-chart" viewBox="0 0 ${W} ${H}" width="100%">${g}${pts}</svg><p class="fx-note">Price vs expected points per 90 (position-specific xPts/90). Higher and further left = more output per £. Big solid dots are owned by one rival or fewer. Click a dot for the detail.</p>`;
  }

  // ---------- views
  function viewOverview() {
    const my = M.myM, lead = M.managers.slice().sort((a, b) => a.rank - b.rank)[0];
    const flaggedXI = my && my.has ? my.xi.filter((k) => k.p.flagged) : [];
    const consider = M.swaps.filter((s) => /^(Consider|Swap)/.test(s.verdict));
    const gems = [], traps = [];
    M.data.teams.forEach((t) => M.teamRun[t.id].fixtures.forEach((x) => { if (x.gap >= 1.2 && x.attDiff <= 2.6) gems.push(x); if (x.gap <= -1.2 && x.attDiff >= 3.4) traps.push(x); }));
    const teamsByAtt = M.data.teams.slice().sort((a, b) => M.teamRun[b.id].attEase - M.teamRun[a.id].attEase);
    const under = M.opportunities.filter((p) => p.rivals <= 1 && !p.mine && p.own < 30 && p.status === 'a').slice(0, 6);
    const rivalsSorted = M.managers.filter((m) => m.has && !m.me).sort((a, b) => b.m_score - a.m_score);
    return `<div class="fx-kpis">
      <div class="fx-kpi"><b>${my ? '#' + my.rank : '–'}</b><span>My rank of ${M.managers.length}${my && lead ? ` · ${lead.tot - my.tot} pts behind ${esc(lead.mgr)}` : ''}</span></div>
      <div class="fx-kpi"><b>${flaggedXI.length}</b><span>Flagged players in my XI</span></div>
      <div class="fx-kpi"><b>${consider.length}</b><span>Players worth a look for a swap</span></div>
      <div class="fx-kpi"><b>${M.gaps.length}</b><span>Players several rivals own that I don't</span></div>
      <div class="fx-kpi"><b>${esc(M.teamById[teamsByAtt[0].id].short)}</b><span>Softest attacking run, next ${M.horizonGws.length} GWs</span></div></div>
    <div class="fx-grid">
      <div class="fx-card"><h2>Under-leveraged: strong numbers, almost nobody owns them</h2><p class="fx-note">Owned by 0-1 of your rivals, under 30% overall, available. Ranked by opportunity score.</p>
        ${table('ov-under', colsPlayer().filter((c) => ['name', 'pos', 'team', 'price', 'score', 'xpts90b', 'rivals'].includes(c.k)), under, { row: { act: 'player', id: (p) => p.id }, sort: { k: 'score', d: -1 } })}</div>
      <div class="fx-card"><h2>Fixtures the official FDR gets wrong</h2><p class="fx-note">Model difficulty from real xG vs the official rating, for attackers. "Hidden gems" look hard officially but are soft in practice; "traps" are the reverse.</p>
        <h3>Hidden gems</h3>${fxList(gems.sort((a, b) => b.gap - a.gap).slice(0, 5))}<h3>Traps</h3>${fxList(traps.sort((a, b) => a.gap - b.gap).slice(0, 5))}</div></div>
    <div class="fx-grid">
      <div class="fx-card"><h2>Rival watch</h2><p class="fx-note">Rivals whose XI looks strongest on the numbers right now (not just current points).</p>
        ${rivalsSorted.slice(0, 4).map((m) => `<p><a class="fx-link" data-act="manager" data-id="${m.e}"><b>${esc(m.mgr)}</b></a> <span class="fx-mut">#${m.rank}, ${m.tot} pts</span><br>${m.strengths.slice(0, 2).map((s) => `<span class="fx-tag g">${esc(s)}</span>`).join('')}${m.weaknesses.slice(0, 1).map((s) => `<span class="fx-tag b">${esc(s)}</span>`).join('')}</p>`).join('') || '<p class="fx-note">No squad data yet.</p>'}</div>
      <div class="fx-card"><h2>My squad: what needs attention</h2><p class="fx-note">Only players that are flagged or clearly underperforming the field. Anything else is a hold.</p>
        ${consider.length || flaggedXI.length ? '<ul class="fx-ul">' + M.swaps.filter((s) => s.verdict !== 'Hold' && s.verdict !== 'Not enough data' && s.verdict !== 'Bench (not scored)').map((s) => `<li>${pl(s.p, flag(s.p))}: ${esc(s.verdict)}${s.cands[0] ? ` → ${altList(s)}` : ''}</li>`).join('') + '</ul>' : '<p>Nothing is broken. Hold.</p>'}</div></div>`;
  }
  function fxList(a) {
    if (!a.length) return '<p class="fx-note">None in this window.</p>';
    return '<ul class="fx-ul">' + a.map((x) => `<li><b>${tm(x.team)}</b> GW${x.gw} ${x.venue === 'H' ? 'vs' : '@'} ${esc(x.oppShort)}: official ${x.official}, model ${f1(x.attDiff)}</li>`).join('') + '</ul>';
  }

  const CHN = { wildcard: 'Wildcard', freehit: 'Free Hit', bboost: 'Bench Boost', '3xc': 'Triple Captain' };
  function chipsTable(rows) {
    const withH = rows.filter((m) => m.chipHist);
    if (!withH.length) return '';
    const h1 = withH[0].chipHist.half === 1, gws = withH[0].chipHist.gwsToExpiry;
    const cell = (m, c) => { const u = m.chipHist.used.find((x) => x[0] === c); return u ? `<span class="fx-mut">GW${u[1]}</span>` : `<span class="fx-good">in hand</span>`; };
    const cols = [
      { k: 'mgr', h: 'Manager', l: 1, v: (m) => m.mgr, r: (m) => `<b>${esc(m.mgr)}</b>${m.me ? ' <span class="fx-mut">(you)</span>' : ''}` },
      ...['wildcard', 'freehit', 'bboost', '3xc'].map((c) => ({ k: 'c_' + c, h: CHN[c], tip: 'Used in this gameweek, or still in hand for the current half', v: (m) => (m.chipHist.used.some((x) => x[0] === c) ? 0 : 1), r: (m) => cell(m, c) })),
      { k: 'left', h: 'Chips left', v: (m) => m.chipHist.left.length, r: (m) => m.chipHist.left.length },
      { k: 'moves', h: 'Transfers', tip: 'Total transfers made this season', v: (m) => m.chipHist.moves, r: (m) => m.chipHist.moves },
      { k: 'hits', h: 'Hit pts', tip: 'Points lost to extra transfers this season', v: (m) => m.chipHist.hits, r: (m) => (m.chipHist.hits ? '-' + m.chipHist.hits : 0) },
    ];
    return `<div class="fx-card"><h2>Chips</h2><p class="fx-note">${h1 ? `First-half chips must be played before the GW19 deadline: ${gws} gameweek${gws === 1 ? '' : 's'} to go, and unused chips are lost.` : 'Second-half chips shown.'} A manager with several chips left will have to use them soon, so expect Bench Boost, Triple Captain and Free Hit gameweeks from them.</p>
      ${table('chips', cols, withH, { cls: (m) => (m.me ? 'me' : ''), sort: { k: 'left', d: -1 } })}</div>`;
  }
  function viewRivals() {
    const rows = M.managers.filter((m) => m.has);
    const cols = [
      { k: 'rank', h: '#', r: (m) => m.rank }, { k: 'mgr', h: 'Manager', l: 1, v: (m) => m.mgr, r: (m) => `<b>${esc(m.mgr)}</b> <span class="fx-mut">${esc(m.team)}</span>` },
      { k: 'tot', h: 'Pts', r: (m) => m.tot }, { k: 'gwp', h: 'GW', r: (m) => m.gwp },
      { k: 'r_m_attack', h: 'Attack', tip: 'Rank of XI midfield/forward expected points (xPts/90 adjusted for minutes security). 1 = best', v: (m) => m.r_m_attack, r: (m) => '#' + m.r_m_attack },
      { k: 'r_m_defence', h: 'Defence', tip: 'Rank of XI goalkeeper/defender expected points (clean sheets, saves, defensive contributions). 1 = best', v: (m) => m.r_m_defence, r: (m) => '#' + m.r_m_defence },
      { k: 'r_m_fixtures', h: 'Fixtures', tip: 'Rank of XI fixture outlook over the horizon. 1 = easiest', v: (m) => m.r_m_fixtures, r: (m) => '#' + m.r_m_fixtures },
      { k: 'm_risk', h: 'Risk', tip: 'Flagged + rotation-prone starters (lower is safer)', r: (m) => f1(m.m_risk) },
      { k: 'm_regress', h: 'Over-perf', tip: 'Points scored above xG/xA across their XI (higher = more regression risk)', r: (m) => f1(m.m_regress) },
      { k: 'shared', h: 'Shared w/ me', r: (m) => (m.me ? '–' : m.shared) },
    ];
    let detail = '';
    const sel = M.managers.find((m) => m.e === state.mgr);
    if (sel && sel.has) detail = managerDetail(sel);
    const chipsCard = chipsTable(rows);
    return `<div class="fx-card"><h2>League: strengths and weaknesses</h2><p class="fx-note">Click a manager to drill into their squad. Ranks compare the whole league on underlying numbers, not points so far.</p>
      ${table('rivals', cols, rows, { row: { act: 'manager', id: (m) => m.e }, cls: (m) => (m.me ? 'me' : ''), sort: { k: 'rank', d: 1 } })}</div>${chipsCard}${detail}`;
  }
  function managerDetail(m) {
    const cols = [{ k: 'slot', h: 'Slot', r: (k) => (k.slot <= 11 ? k.slot : 'bench') }].concat(colsPlayer().filter((c) => ['name', 'pos', 'team', 'price', 'score', 'xpts90b', 'delta', 'fixEase', 'security', 'rivals'].includes(c.k)).map((c) => Object.assign({}, c, { v: (k) => (c.v ? c.v(k.p) : k.p[c.k]), r: (k) => c.r(k.p) + (c.k === 'name' ? (k.cap ? ' <span class="fx-tag">C</span>' : k.vice ? ' <span class="fx-tag">V</span>' : '') : '') })));
    return `<div class="fx-card"><button class="fx-btn fx-x" data-act="copy" data-what="manager" data-id="${m.e}">Copy for Claude</button><h2>${esc(m.mgr)} · ${esc(m.team)}</h2>
      <p class="fx-note">#${m.rank} · ${m.tot} pts · squad £${f1(m.val)}m · bank £${f1(m.bank)}m${m.chip ? ' · chip: ' + esc(m.chip) : ''}${m.me ? ' · (you)' : ` · shares ${m.shared} of 15 with you`}</p>
      <div class="fx-grid"><div><h3>Strengths</h3>${m.strengths.length ? m.strengths.map((s) => `<span class="fx-tag g">${esc(s)}</span>`).join('<br>') : '<span class="fx-mut">Nothing stands out</span>'}</div>
      <div><h3>Weaknesses</h3>${m.weaknesses.length ? m.weaknesses.map((s) => `<span class="fx-tag b">${esc(s)}</span>`).join('<br>') : '<span class="fx-mut">Nothing stands out</span>'}</div></div>
      ${table('mgr-squad', cols, m.picks, { sort: { k: 'slot', d: 1 }, row: { act: 'player', id: (k) => k.id } })}
      ${m.me ? '' : `<h3>Players they own that you don't</h3><p>${m.picks.filter((k) => !k.p.mine).map((k) => pl(k.p, '')).join(', ') || '—'}</p>`}</div>`;
  }

  function viewMine() {
    const my = M.myM;
    if (!my || !my.has) return '<div class="fx-err">Your squad isn\'t in the data yet (picks appear after the gameweek deadline).</div>';
    const cols = [
      { k: 'slot', h: 'Slot', v: (s) => s.pick.slot, r: (s) => (s.pick.slot <= 11 ? s.pick.slot : 'bench') },
      { k: 'name', h: 'Player', l: 1, v: (s) => s.p.name, r: (s) => pl(s.p, flag(s.p) + (s.pick.cap ? ' <span class="fx-tag">C</span>' : '')) },
      { k: 'pos', h: 'Pos', l: 1, v: (s) => s.p.pos, r: (s) => pos(s.p) }, { k: 'team', h: 'Club', l: 1, v: (s) => s.p.teamShort, r: (s) => esc(s.p.teamShort) },
      { k: 'price', h: '£m', v: (s) => s.p.price, r: (s) => f1(s.p.price) },
      { k: 'score', h: 'Score', v: (s) => s.p.score, r: (s) => (s.p.score == null ? '–' : sgn(s.p.score)) },
      { k: 'pct', h: 'Rank in pos', tip: 'Percentile among scored players in the same position (not minutes played)', v: (s) => s.p.pct, r: (s) => (s.p.pct == null ? '–' : Math.round(s.p.pct * 100) + '%') },
      { k: 'bandPct', h: 'Rank at price', tip: 'Percentile among same-position players within about £0.5m of his price: judges cheap enablers against cheap peers', v: (s) => s.p.bandPct, r: (s) => (s.p.bandPct == null ? '–' : Math.round(s.p.bandPct * 100) + '%') },
      { k: 'riv', h: 'Rivals', tip: 'How many rivals own him', v: (s) => s.p.rivals, r: (s) => s.p.rivals },
      { k: 'verdict', h: 'Verdict', l: 1, v: (s) => s.verdict, r: (s) => `<span class="${/^Hold/.test(s.verdict) ? 'fx-mut' : /Swap|Consider/.test(s.verdict) ? 'fx-bad' : ''}">${esc(s.verdict)}</span>${s.verdict !== 'Hold' && s.why.length ? `<div class="fx-note" style="margin:.15rem 0 0">${esc(s.why.join(' · '))}</div>` : ''}` },
      { k: 'alt', h: 'Alternatives (best first)', l: 1, v: (s) => (s.cands[0] ? s.gain : -99), r: (s) => (s.cands[0] && /Swap|Consider|Watch/.test(s.verdict) ? altList(s) : '<span class="fx-mut">–</span>') },
    ];
    const exp = M.clubExposure.filter((c) => c.rivalAvg >= 1.2 && c.mine === 0).slice(0, 6);
    return `<div class="fx-card"><button class="fx-btn fx-x" data-act="copy" data-what="manager" data-id="${my.e}">Copy for Claude</button><h2>My squad: hold or fix?</h2>
      <p class="fx-note">Bank £${f1(my.bank)}m. A player is only flagged for a swap if he's below the median for his position (or injured/doubtful) AND an affordable replacement scores at least ${M.opts.swapThreshold} better. Replacement cost uses current prices, not your selling prices, and respects the 3-per-club limit.</p>
      ${table('mine', cols, M.swaps, { sort: { k: 'slot', d: 1 }, row: { act: 'player', id: (s) => s.p.id } })}</div>
      <div class="fx-grid"><div class="fx-card"><h2>Coverage gaps</h2><p class="fx-note">Owned by at least a quarter of your rivals, not by you. If these haul, rivals gain and you don't.</p>
        ${table('gaps', colsPlayer().filter((c) => ['name', 'pos', 'team', 'price', 'score', 'xpts90b', 'rivals'].includes(c.k)), M.gaps, { sort: { k: 'rivals', d: -1 }, row: { act: 'player', id: (p) => p.id }, maxH: '22rem' })}</div>
      <div class="fx-card"><h2>Clubs rivals own that I don't</h2><p class="fx-note">Average rival players per club vs mine, with the club's attacking fixture run.</p>
        ${exp.length ? '<ul class="fx-ul">' + exp.map((c) => `<li><b>${esc(c.team.short)}</b>: rivals avg ${f1(c.rivalAvg)} players, me 0 · attack run ${sgn(c.run.attEase, 2)}, defence run ${sgn(c.run.defEase, 2)}</li>`).join('') + '</ul>' : '<p>No big club gaps.</p>'}
        <h3>My differentials</h3><p class="fx-note">Players only you own.</p><p>${M.myUnique.map((p) => pl(p)).join(', ') || '—'}</p></div></div>`;
  }

  function viewOpps() {
    let list = M.opportunities.filter((p) => (state.oppPos === 'ALL' || p.posName === state.oppPos) && p.rivals <= state.oppMaxRivals && p.own <= state.oppMaxOwn && p.price <= state.oppMaxPrice);
    const chips = ['ALL', 'GK', 'DEF', 'MID', 'FWD'].map((x) => `<button class="fx-chip" aria-pressed="${state.oppPos === x}" data-act="oppPos" data-v="${x}">${x}</button>`).join('');
    return `<div class="fx-card"><h2>Opportunities</h2><p class="fx-note">Every scored player ranked by opportunity score. Use the filters to hunt for under-owned or cheaper options.</p>
      <div class="fx-chips">${chips}
        <label class="fx-mut">Max rivals owning <input class="fx-in" type="number" min="0" max="18" style="width:4rem" value="${state.oppMaxRivals}" data-act="oppNum" data-v="oppMaxRivals"></label>
        <label class="fx-mut">Max overall own % <input class="fx-in" type="number" min="0" max="100" style="width:4.5rem" value="${state.oppMaxOwn}" data-act="oppNum" data-v="oppMaxOwn"></label>
        <label class="fx-mut">Max price £m <input class="fx-in" type="number" min="3.5" max="15" step="0.5" style="width:4.5rem" value="${state.oppMaxPrice}" data-act="oppNum" data-v="oppMaxPrice"></label></div>
      ${scatter(list)}</div>
      <div class="fx-card"><h2>${list.length} players</h2>${table('opps', colsPlayer(), list, { sort: { k: 'score', d: -1 }, row: { act: 'player', id: (p) => p.id }, limit: 150 })}</div>`;
  }

  function viewFixtures() {
    const modes = [['att', 'Attack (model)'], ['def', 'Defence (model)'], ['off', 'Official FDR'], ['gap', 'Official vs model']];
    const key = (x) => (state.fx === 'att' ? x.attDiff : state.fx === 'def' ? x.defDiff : state.fx === 'off' ? x.official : 3 + (x.gap / 2));
    const rows = M.data.teams.slice().sort((a, b) => {
      const ra = M.teamRun[a.id], rb = M.teamRun[b.id];
      const f = state.fx === 'def' ? 'defEase' : state.fx === 'off' ? 'officialEase' : 'attEase';
      return rb[f] - ra[f];
    });
    const head = M.horizonGws.map((g) => `<th>GW${g}</th>`).join('');
    const body = rows.map((t) => {
      const r = M.teamRun[t.id];
      return `<tr><td class="l"><a class="fx-link" data-act="team" data-id="${t.id}"><b>${esc(t.short)}</b></a></td>${M.horizonGws.map((g) => {
        const fx = r.fixtures.filter((x) => x.gw === g);
        if (!fx.length) return '<td class="c blank">–</td>';
        return `<td class="c" style="background:${fx.length === 1 ? diffColor(key(fx[0])) : 'linear-gradient(90deg,' + fx.map((x) => diffColor(key(x))).join(',') + ')'}" title="${esc(fx.map((x) => `${x.venue === 'H' ? 'vs' : '@'} ${x.oppShort}: official ${x.official}, model att ${f1(x.attDiff)} / def ${f1(x.defDiff)}`).join('\n'))}">${fx.map((x) => `${esc(x.oppShort)}<small>${x.venue}${state.fx === 'off' ? ' ' + x.official : state.fx === 'gap' ? ' ' + sgn(x.gap) : ' ' + f1(state.fx === 'def' ? x.defDiff : x.attDiff)}</small>`).join('')}</td>`;
      }).join('')}<td>${sgn(r.attEase, 2)}</td><td>${sgn(r.defEase, 2)}</td><td>${sgn(r.officialEase, 2)}</td></tr>`;
    }).join('');
    return `<div class="fx-card"><h2>Fixture runs: model vs official</h2>
      <p class="fx-note">Model difficulty comes from what each opponent actually concedes/creates (xG), split by home and away and blended with recent form (settings below). Green = easy, red = hard. Doubles show two fixtures, blanks show –. Teams are sorted by run ease for the selected view.</p>
      <div class="fx-chips">${modes.map((m) => `<button class="fx-chip" aria-pressed="${state.fx === m[0]}" data-act="fxMode" data-v="${m[0]}">${m[1]}</button>`).join('')}</div>
      <div class="fx-scroll"><table class="fx-t fx-heat"><thead><tr><th class="l">Team</th>${head}<th title="Attacking fixture ease over horizon (higher = easier)">Att ease</th><th title="Defensive fixture ease over horizon">Def ease</th><th title="Official FDR ease over horizon">Official</th></tr></thead><tbody>${body}</tbody></table></div></div>`;
  }

  function workedExample() {
    const mineIds = M.myM && M.myM.has ? M.myM.picks.map((k) => k.p) : [];
    const list = mineIds.concat(M.opportunities.slice(0, 15)).filter((p, i, a) => p.work && a.findIndex((q) => q.id === p.id) === i);
    if (!list.length) return '';
    let p = list.find((q) => q.id === state.exId) || list[0];
    const c = p.comp, W = p.work, n = (x, d) => (+x).toFixed(d == null ? 2 : d), pn = POSN[p.pos];
    const xgc = n(c.xgc), cs = n(Math.exp(-c.xgc));
    const F = {
      1: [`2 − ${xgc}/2 + 4×${cs} + ${n(c.saves)}/3`, 'base 2 pts, minus half the goals conceded, plus 4 pts × clean-sheet chance, plus a third of saves'],
      2: [`2 − ${xgc}/2 + 4×${cs} + 6×${n(c.xg)} + 3×${n(c.xa)} + 2×${n(c.hits)}`, 'base 2, goals conceded, clean-sheet chance, then xG (6 pts a goal), xA (3 pts an assist) and defensive-contribution hits (2 pts each)'],
      3: [`2 + ${cs} + 5×${n(c.xg)} + 3×${n(c.xa)} + 2×${n(c.hits)}`, 'base 2, clean-sheet chance (1 pt), xG (5 pts a goal), xA (3 pts), defensive-contribution hits (2 pts each)'],
      4: [`2 + 4×${n(c.xg)} + 3×${n(c.xa)} + 2×${n(c.hits)}`, 'base 2, xG (4 pts a goal), xA (3 pts), defensive-contribution hits (2 pts each)'],
    }[p.pos];
    const lab = { xpts: ['Expected points (xPts/90)', n(W.raw.xpts)], fixtures: ['Fixture ease (next ' + M.horizonGws.length + ' GWs)', sgn(W.raw.fixtures, 2)], value: ['Value (xPts/90 per £m)', n(W.raw.value, 3)], regress: ['Due for returns (minus points vs expected)', sgn(-W.raw.regress)], security: ['Minutes security', Math.round(W.raw.security * 100) + '%'] };
    const rows = Object.keys(lab).map((k) => `<tr><td class="l">${lab[k][0]}</td><td>${lab[k][1]}</td><td>${sgn(W.z[k], 2)}</td><td>× ${n(W.w[k])}</td><td>${sgn(W.w[k] * W.z[k], 2)}</td></tr>`).join('');
    const tot = Object.keys(W.w).reduce((s2, k) => s2 + W.w[k] * W.z[k], 0);
    return `<h3>Worked example: how a score is built</h3>
      <p class="fx-note">Pick a player (your squad first, then top opportunities): <select data-act="exPick">${list.map((q) => `<option value="${q.id}" ${q.id === p.id ? 'selected' : ''}>${esc(q.name)} (${POSN[q.pos]}, ${esc(q.teamShort)})</option>`).join('')}</select></p>
      <p><b>Step 1: expected points per 90.</b> For a ${pn}, using his blended season and recent per-90 rates (shrunk toward the position average if he has few minutes):</p>
      <p class="fx-note">xPts/90 = ${F[0]} = <b>${n(p.xpts90b)}</b><br>(${F[1]})</p>
      <p><b>Step 2: compare with other ${pn}s.</b> Each ingredient becomes a z-score: how many standard deviations above (+) or below (−) the average ${pn}. Each z-score is multiplied by this position's weight (change them in Settings).</p>
      <div class="fx-scroll"><table class="fx-t"><thead><tr><th class="l">Ingredient</th><th>His value</th><th>z-score</th><th>Weight</th><th>Contribution</th></tr></thead><tbody>${rows}<tr><td class="l"><b>Total</b></td><td></td><td></td><td>${n(W.wsum)}</td><td><b>${sgn(tot, 2)}</b></td></tr></tbody></table></div>
      <p><b>Step 3: scale.</b> Score = total ÷ sum of weights × 3 − availability penalty = ${sgn(tot, 2)} ÷ ${n(W.wsum)} × 3 − ${n(p.availPenalty)} = <b>${p.score == null ? '–' : sgn(p.score, 2)}</b>. The ×3 just stretches the scale so a good player sits around +1 and a standout around +3.</p>
      <p><b>Step 4: rank.</b> His score puts him at the ${Math.round(p.pct * 100)}th percentile of ${pn}s overall and the ${Math.round(p.bandPct * 100)}th among ${pn}s of similar price. That, plus a clearly better affordable alternative, is what the My team tab uses for Hold or Consider swap. Value per £ is simply xPts/90 ÷ price (${n(p.xpts90b)} ÷ ${n(p.price, 1)} = ${n(p.value, 3)}), and is then turned into a z-score like the rest.</p>`;
  }
  // ---------- forecast: Monte Carlo of the next gameweeks
  const pc = (x) => (x > 0 && x < 0.01 ? '<1%' : Math.round(x * 100) + '%');
  function ensureSim() {
    if (state.sim) return true;
    if (!state.simBusy) {
      state.simBusy = true;
      setTimeout(() => { try { state.sim = FPLSIM.run(M, { n: 3000 }); } catch (err) { state.simErr = String(err); } state.simBusy = false; if (state.tab === 'forecast') keepScroll(render); }, 30);
    }
    return false;
  }
  function fanChart(fan, now) {
    const W = 640, H = 230, L = 46, R = 12, T = 14, B = 28;
    const pts = [{ gw: 'now', p10: now, p50: now, p90: now }].concat(fan);
    const lo = Math.min(0, ...pts.map((p) => p.p10)), hi = Math.max(0, ...pts.map((p) => p.p90));
    const pad = (hi - lo) * 0.08 || 5, y0 = lo - pad, y1 = hi + pad;
    const X = (i) => L + (i / (pts.length - 1)) * (W - L - R), Y = (v) => T + (1 - (v - y0) / (y1 - y0)) * (H - T - B);
    const band = pts.map((p, i) => `${X(i)},${Y(p.p90)}`).concat(pts.slice().reverse().map((p, i) => `${X(pts.length - 1 - i)},${Y(p.p10)}`)).join(' ');
    const line = pts.map((p, i) => `${X(i)},${Y(p.p50)}`).join(' ');
    const ticks = [y0, (y0 + y1) / 2, y1].map((v) => Math.round(v / 5) * 5);
    return `<svg viewBox="0 0 ${W} ${H}" class="fx-svg" role="img" aria-label="Projected points gap to the leader">
      ${ticks.map((v) => `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="currentColor" opacity=".1"/><text x="${L - 6}" y="${Y(v) + 4}" text-anchor="end" font-size="10" fill="currentColor" opacity=".6">${v}</text>`).join('')}
      <line x1="${L}" x2="${W - R}" y1="${Y(0)}" y2="${Y(0)}" stroke="currentColor" opacity=".55" stroke-dasharray="4 3"/><text x="${W - R}" y="${Y(0) - 4}" text-anchor="end" font-size="10" fill="currentColor" opacity=".7">level with the leader</text>
      <polygon points="${band}" fill="currentColor" opacity=".13"/><polyline points="${line}" fill="none" stroke="currentColor" stroke-width="2"/>
      ${pts.map((p, i) => `<text x="${X(i)}" y="${H - 8}" text-anchor="middle" font-size="10" fill="currentColor" opacity=".7">${i === 0 ? 'now' : 'GW' + p.gw}</text>`).join('')}</svg>`;
  }
  function viewForecast() {
    if (!M.myM || !M.myM.has) return `<div class="fx-card"><h2>Forecast</h2><p class="fx-note">Pick your team using the "Viewing as" dropdown first.</p></div>`;
    if (!ensureSim()) return `<div class="fx-card"><h2>Forecast</h2><p class="fx-note">${state.simErr ? 'Could not run the simulation: ' + esc(state.simErr) : 'Simulating the next ' + M.horizonGws.length + ' gameweeks (3,000 runs)…'}</p></div>`;
    const R = state.sim, B = R.baseline, me = B.me, myM = M.myM, G = R.gws;
    const lead = B.rows.filter((r) => r.e !== myM.e).sort((a, b) => b.tot - a.tot)[0];
    const nowGap = myM.tot - lead.tot, last = B.fan[B.fan.length - 1];
    const rows = B.rows.slice().sort((a, b) => b.p50 - a.p50);
    const cols = [
      { k: 'mgr', h: 'Manager', l: 1, v: (r) => r.name, r: (r) => `<b>${esc(r.name)}</b>${r.e === myM.e ? ' <span class="fx-mut">(you)</span>' : ''}` },
      { k: 'tot', h: 'Pts now', r: (r) => r.tot },
      { k: 'p50', h: 'Median GW' + G[G.length - 1], tip: 'Median simulated points total after the last gameweek of the horizon', r: (r) => Math.round(r.p50) },
      { k: 'rng', h: 'Range (10-90%)', v: (r) => r.p90 - r.p10, r: (r) => Math.round(r.p10) + '–' + Math.round(r.p90) },
      { k: 'p1', h: 'Win chance', tip: 'Chance of being top of the league after the horizon', r: (r) => pc(r.p1) },
      { k: 'top3', h: 'Top 3', r: (r) => pc(r.top3) },
      { k: 'mr', h: 'Avg rank', r: (r) => f1(r.meanRank) },
    ];
    const vsCols = [
      { k: 'name', h: 'Rival', l: 1, v: (r) => r.name, r: (r) => esc(r.name) },
      { k: 'now', h: 'You are now', tip: 'Your points minus theirs today', r: (r) => sgn(r.now, 0) },
      { k: 'median', h: 'Median after GW' + G[G.length - 1], r: (r) => sgn(r.median, 0) },
      { k: 'rng', h: 'Range (10-90%)', v: (r) => r.p90 - r.p10, r: (r) => sgn(r.p10, 0) + ' to ' + sgn(r.p90, 0) },
      { k: 'pAhead', h: 'Chance you finish ahead', r: (r) => `<b>${pc(r.pAhead)}</b>` },
    ];
    return `<div class="fx-card"><h2>Forecast: next ${G.length} gameweeks (GW${G[0]}–${G[G.length - 1]})</h2>
      <p class="fx-note">${R.N.toLocaleString()} simulated runs. Every remaining fixture is simulated using each player's position-specific numbers, the opponent, teammates sharing clean sheets and goals, minutes risk, captaincy and automatic substitutions. <b>Assumes every rival keeps their current squad, captain and chips</b>, so treat it as "what happens if nobody changes anything", not a prediction. In particular it does <b>not</b> include rivals playing their unused first-half chips (see the Chips table on the Rivals tab; they expire at the GW19 deadline), which will add upside for some of them. The further out, the less reliable.</p>
      <p><b>You:</b> ${sgn(nowGap, 0)} pts vs the leader today. Median after GW${G[G.length - 1]}: ${sgn(last.p50, 0)} (range ${sgn(last.p10, 0)} to ${sgn(last.p90, 0)}). Chance of ${pc(me.p1)} to lead, ${pc(me.top3)} for top 3, average finish ${f1(me.meanRank)}.</p>
      <h3>Your gap to the best of the others</h3>${fanChart(B.fan, nowGap)}
      <p class="fx-note">Line = median, shaded = 10th–90th percentile. Above the dashed line means you would be leading.</p>
      <h3>League outlook</h3>${table('fcRank', cols, rows, { cls: (r) => (r.e === myM.e ? 'me' : ''), sort: { k: 'p50', d: -1 } })}
      <h3>You against each rival</h3>${table('fcVs', vsCols, B.vs, { sort: { k: 'pAhead', d: 1 } })}</div>
      ${scenarioCard(R, myM)}`;
  }
  function scenarioCard(R, myM) {
    const fc = state.fc = state.fc || { out: null, in: null, cap: null, chipType: '', chipGw: R.gws[0], hit: 0 };
    const picks = myM.picks.slice().sort((a, b) => a.slot - b.slot);
    const outP = picks.find((k) => k.id === fc.out);
    const cand = outP ? Object.values(M.P).filter((p) => p.pos === outP.p.pos && !p.mine && R.pidx[p.id] !== undefined).sort((a, b) => b.score - a.score) : [];
    const sel = (key, opts, val) => `<select data-fc="${key}"><option value="">–</option>${opts.map((o) => `<option value="${o[0]}" ${String(o[0]) === String(val) ? 'selected' : ''}>${esc(o[1])}</option>`).join('')}</select>`;
    const inP = fc.in ? M.P[fc.in] : null;
    let warn = '';
    if (outP && inP) {
      const need = inP.price - outP.p.price - myM.bank;
      if (need > 1e-9) warn += `Not affordable: needs £${f1(need)}m more than your bank. `;
      const clubN = myM.picks.filter((k) => k.p.team === inP.team && k.id !== outP.id).length;
      if (clubN >= 3) warn += `You would have more than 3 players from ${esc(M.teamById[inP.team].short)}. `;
    }
    const res = state.fcRes;
    let out = '';
    if (res) {
      const B = R.baseline.me, S = res.me, d = (a, b) => (a - b) * 100;
      const dPct = (a, b) => { const v = d(a, b); return (v > 0 ? '+' : '') + Math.round(v) + ' pts'; };
      const dExp = res.expPoints - R.baseline.expPoints;
      const rivalRows = R.baseline.vs.map((v) => { const sv = res.vs.find((x) => x.e === v.e); return { name: v.name, base: v.pAhead, scen: sv.pAhead, d: sv.pAhead - v.pAhead }; }).filter((r) => Math.abs(r.d) >= 0.02).sort((a, b) => b.d - a.d);
      const sdOf = (r) => r.p90 - r.p10;
      out = `<div class="fx-sum"><p><b>Result of your scenario</b> (versus holding):</p>
        <p>Expected points over the horizon: <b>${sgn(dExp, 1)}</b>. Median finishing total ${sgn(S.p50 - B.p50, 0)}. Range width ${Math.round(sdOf(S))} vs ${Math.round(sdOf(B))} (wider means more variance).</p>
        <p>Win chance ${pc(B.p1)} → <b>${pc(S.p1)}</b> · Top 3 ${pc(B.top3)} → <b>${pc(S.top3)}</b> · Average finish ${f1(B.meanRank)} → <b>${f1(S.meanRank)}</b>.</p>
        ${rivalRows.length ? `<p>Chance of finishing ahead of: ${rivalRows.map((r) => `${esc(r.name)} ${pc(r.base)} → <b>${pc(r.scen)}</b>`).join(' · ')}.</p>` : '<p>No rival changes by more than 2 percentage points.</p>'}
        ${Math.abs(dExp) < 1 ? '<p class="fx-note">A difference this small is within the noise of the simulation. If the change gains little, "if it ain\'t broke" probably applies.</p>' : ''}</div>`;
    }
    return `<div class="fx-card"><h2>Try a scenario</h2><p class="fx-note">Change something for your team only and compare it with holding. The same simulated results are used for both, so the difference is the change itself, including how it moves you relative to rivals who own the same players.</p>
      <div class="fx-setg">
        <label>Player out ${sel('out', picks.map((k) => [k.id, `${k.p.name} (${POSN[k.p.pos]}, £${f1(k.p.price)}m)`]), fc.out)}</label>
        <label>Player in ${sel('in', cand.map((p) => [p.id, `${p.name} (${esc(M.teamById[p.team].short)}, £${f1(p.price)}m, score ${sgn(p.score)}, ${p.rivals} rivals)`]), fc.in)}</label>
        <label>Transfer cost ${sel('hit', [[0, 'Free transfer'], [4, 'Take a hit (-4)']], fc.hit)}</label>
        <label>Captain ${sel('cap', picks.filter((k) => k.slot <= 11).map((k) => [k.id, k.p.name + (k.cap ? ' (current)' : '')]), fc.cap)}</label>
        <label>Chip ${sel('chipType', [['bboost', 'Bench Boost'], ['3xc', 'Triple Captain']], fc.chipType)}</label>
        <label>Chip gameweek ${sel('chipGw', R.gws.map((g) => [g, 'GW' + g]), fc.chipGw)}</label>
      </div>
      ${warn ? `<p class="fx-bad">${warn}The simulation will still run.</p>` : ''}
      <p><button class="fx-btn on" data-act="fcRun">Run scenario</button> <button class="fx-btn" data-act="fcReset">Clear</button></p>${out}</div>`;
  }
  function viewGuide() {
    const dl = (rows) => '<dl class="fx-gl">' + rows.map((r) => `<dt>${r[0]}</dt><dd>${r[1]}</dd>`).join('') + '</dl>';
    return `<div class="fx-card"><h2>Guide: what the fields mean</h2><p class="fx-note">Hover (desktop) or use this page (phone) for the full definitions. Click any player or club anywhere to drill into the detail.</p>
      ${workedExample()}
      <h3>Player columns</h3>${dl([
        ['£m', 'Current price in millions (market price, not a manager\'s selling price).'],
        ['Score', 'Opportunity score: higher = better pick right now. Combines xPts/90, fixtures, value per £, due-for-returns and minutes security, minus availability worries. Compared within the same position. Weights are set per position in Settings.'],
        ['xPts/90', 'Expected FPL points per 90 minutes from underlying numbers, blended season/recent and pulled toward the position average when minutes are few. GK/DEF: goals conceded, clean sheets, saves. MID/FWD: xG, xA. All: defensive contributions. About 2.5 is poor, 4.5+ is excellent.'],
        ['Key numbers', 'The underlying stats that matter for that position, per 90. xGC = expected goals conceded while on the pitch, CS = clean-sheet chance per match, xGI = expected goals + assists, DC = defensive-contribution hits (2 pts for 10+ actions as a DEF, 12+ as MID/FWD).'],
        ['Pts vs xPts', 'Season points (excluding bonus) minus what the numbers predicted. Red/positive = running hot, regression risk. Green/negative = under-delivering, due returns. Near zero = points match the numbers.'],
        ['Fixtures', 'Ease of his club\'s next N gameweeks (set N in Settings) from my own model, tailored to position (attacking ease for forwards, defensive ease for keepers). Positive = easier than average. Small numbers: +0.4 is good, -0.5 is tough.'],
        ['Mins %', 'Share of available minutes played in the last 3 gameweeks. 100% = nailed on, under about 85% = rotation risk, 0% = not playing.'],
        ['Own %', 'Ownership across all FPL managers.'],
        ['Rivals', 'How many of the other managers in your league own him. A green "mine" tag means you own him too.'],
        ['Status badges', 'Red % badge = chance of playing (flagged). Orange I/S/U = injured/suspended/unavailable.']])}
      <h3>My team tab</h3>${dl([
        ['Verdict', 'Hold = performing at least at the position median and not flagged, so leave him alone. Consider swap / Swap: availability = a clearly better affordable alternative exists. Watch: flagged = injury or rotation news but no better option yet.'],
        ['Rank in pos / Rank at price', 'Percentile (0-100%) of his score among all players in his position, and among same-position players within about £0.5m of his price. Hold needs either at 50% or better, so a cheap enabler is judged against cheap peers. Neither is minutes played.'],
        ['Minutes floor', 'Alternatives, Opportunities and cheaper-option lists only include players who played at least 70% of available minutes over the last 3 gameweeks and at least 40% of all possible season minutes. Both are adjustable in Settings. Players below the floor can still be scored and shown in the Players tab.'],
        ['Gain needed', 'The score gain an alternative must show before a swap is suggested. It is raised when many rivals own the player, because swapping away from a template player is a gamble. Injury-flagged players skip that extra caution. Adjust in Settings. Bench players are only compared with similarly priced alternatives, so the bank is not spent on the bench.'],
        ['Alternatives (best first)', 'Up to N affordable same-position players (N in Settings), ordered by score. Each shows price and the score gain over your current player. Affordable = within your player\'s price plus your bank, and no more than 3 from one club.'],
        ['Squad exposure', 'Clubs many rivals own heavily that you do not: a coverage gap if that club does well.']])}
      <h3>Rivals tab</h3>${dl([
        ['Attack / Defence', 'Rank (1 = best in the league) of the starting XI\'s midfielders and forwards (Attack) or goalkeeper and defenders (Defence), by xPts/90 adjusted for minutes security.'],
        ['Fixtures / Risk / Regression', 'Rank for upcoming fixture ease, injury and rotation exposure, and reliance on over-performing players.'],
        ['Shared w/ me', 'How many of the 15 players the two squads have in common.']])}
      <h3>Fixtures tab</h3>${dl([
        ['Model att / def difficulty', '1 (easy) to 5 (hard). Att = how hard it is to score against that opponent (from their xG conceded). Def = how likely they are to score (from their xG for). Both blend season, home/away and recent form. Compare with the official FDR, which is a subjective rating.'],
        ['Ease', 'Average of the above across the horizon, centred on zero. Positive = easy run.']])}
      <h3>Opportunities tab</h3>${dl([
        ['Under-leveraged', 'High score with few rivals and low overall ownership: the picks the league is overlooking.'],
        ['Price vs xPts/90 chart', 'Higher and further left = more output per pound. Large solid dots are owned by one rival or fewer.']])}
      <h3>Forecast tab</h3>${dl([
        ['Win chance / Top 3 / Avg rank', 'Share of the simulated runs in which the manager tops the league, finishes in the top three, and their average finishing position after the horizon.'],
        ['Range (10-90%)', 'The middle 80% of simulated outcomes: 1 run in 10 ends below the first number, 1 in 10 above the second. A wide range means a squad with more variance.'],
        ['Gap to the best of the others', 'Your points minus the points of whoever is top among the others. Above the dashed line means you would lead.'],
        ['Scenario', 'Change a player, captain, or chip for your team only, then compare it with holding. Both use the same simulated results, so the difference comes from the change alone. Rivals are assumed to hold.']])}
      <h3>Limits</h3><p class="fx-note">xG comes from the official FPL feed. Bonus points, cards and penalties are not modelled. The score is a second opinion built from a model, not a prediction; use judgement on injuries and team news.</p></div>`;
  }
  function viewPlayers() {
    let list = Object.values(M.P).filter((p) => (state.plPos === 'ALL' || p.posName === state.plPos) && (!state.q || p.name.toLowerCase().includes(state.q.toLowerCase()) || p.teamShort.toLowerCase() === state.q.toLowerCase()) && p.min > 0);
    return `<div class="fx-card"><h2>All players</h2><div class="fx-chips">${['ALL', 'GK', 'DEF', 'MID', 'FWD'].map((x) => `<button class="fx-chip" aria-pressed="${state.plPos === x}" data-act="plPos" data-v="${x}">${x}</button>`).join('')}
      <input class="fx-in" id="q" placeholder="Search name or club (e.g. ARS)" value="${esc(state.q)}"></div>
      ${table('players', colsPlayer(), list, { sort: { k: 'score', d: -1 }, row: { act: 'player', id: (p) => p.id }, limit: 200 })}</div>`;
  }

  // ---------- drawers
  // plain-English read of a player's numbers
  function playerSummary(p) {
    const pn = POSN[p.pos], avg = M.posAvg[p.pos], N = M.horizonGws.length, out = [];
    const peers = Object.values(M.P).filter((q) => q.pos === p.pos && q.eligible);
    const avgX = peers.length ? sum(peers.map((q) => q.xpts90b)) / peers.length : p.xpts90b;
    const pctTxt = (x) => { const v = Math.round(x * 100); return v + (v % 10 === 1 && v !== 11 ? 'st' : v % 10 === 2 && v !== 12 ? 'nd' : v % 10 === 3 && v !== 13 ? 'rd' : 'th'); };
    if (p.score == null) return `<p>${esc(p.name)} (£${f1(p.price)}m ${pn}) hasn't played enough minutes this season to be scored reliably, so treat the numbers below as indicative only.</p>`;
    // headline
    const tier = p.pct >= 0.8 ? 'one of the better' : p.pct >= 0.5 ? 'an above-average' : p.pct >= 0.25 ? 'a below-average' : 'one of the weaker';
    const pnS = /^one/.test(tier) ? pn + 's' : pn;
    out.push(`<b>${esc(p.name)}</b> is ${tier} ${pnS} right now: score ${sgn(p.score)}, ${pctTxt(p.pct)} percentile among ${pn}s and ${pctTxt(p.bandPct)} among ${pn}s at a similar price (£${f1(p.price)}m).`);
    // underlying output
    const better = (v, a, lowIsGood) => ((lowIsGood ? a - v : v - a) / (a || 1) > 0.1 ? 'better than' : (lowIsGood ? a - v : v - a) / (a || 1) < -0.1 ? 'worse than' : 'close to');
    if (p.pos <= 2) {
      out.push(`His team concedes ${f2(p.xgc90b)} expected goals per 90 while he is on the pitch (${better(p.xgc90b, avg.xgc, true)} the average ${pn}), which is a ${Math.round(p.csProb * 100)}% chance of a clean sheet per match.${p.pos === 1 ? ` He averages ${f1(p.saves90b)} saves per 90.` : ` His attacking threat is ${f2(p.xgi90b)} xGI per 90 (${better(p.xgi90b, avg.xg + avg.xa, false)} average), and he hits the defensive-contribution threshold in about ${Math.round(p.dc90b * 100)}% of 90s.`}`);
    } else {
      out.push(`He creates ${f2(p.xgi90b)} expected goal involvements per 90 (${better(p.xgi90b, avg.xg + avg.xa, false)} the average ${pn}), from ${f2(p.xg)} xG and ${f2(p.xa)} xA this season against ${p.g} goals and ${p.a} assists.`);
    }
    out.push(`Overall that is worth ${f2(p.xpts90b)} expected points per 90, ${p.xpts90b > avgX * 1.1 ? 'above' : p.xpts90b < avgX * 0.9 ? 'below' : 'around'} the ${f2(avgX)} typical for a ${pn}.`);
    // luck
    if (p.delta > 3) out.push(`He has scored ${f1(p.delta)} more points than those numbers justify, so some of his return looks like good fortune and there is a regression risk.`);
    else if (p.delta < -3) out.push(`He has scored ${f1(-p.delta)} fewer points than his numbers suggest, so he looks unlucky and due some returns.`);
    else out.push('His points are in line with his underlying numbers, so there is no obvious luck to unwind.');
    // recent form
    if (p.recMin > 0 && p.pos > 1) out.push(`Over the last ${M.opts.recent} gameweeks he has ${p.recPts} points from ${f2(p.recXgi)} expected goal involvements.`);
    // minutes
    const sec = Math.round(p.security * 100), ss = Math.round(p.seasonShare * 100);
    out.push(p.reliable ? `Minutes look safe: ${sec}% of available minutes over the last 3 gameweeks and ${ss}% across the season.` : `Minutes are a concern: ${sec}% of available minutes over the last 3 gameweeks and ${ss}% across the season, below your floor, so he is left out of recommendations.`);
    if (p.flagged) out.push(`Availability: ${p.news ? esc(p.news) : 'flagged'}${p.chance != null ? ' (' + p.chance + '% chance of playing)' : ''}.`);
    // fixtures
    const fx = M.teamFixtures[p.team].slice(0, N), key = p.pos <= 2 ? 'defDiff' : 'attDiff';
    if (fx.length) { const easy = fx.filter((x) => x[key] <= 2.5).length, hard = fx.filter((x) => x[key] >= 3.5).length;
      out.push(`Fixtures: of the next ${fx.length}, ${easy} ${easy === 1 ? 'looks' : 'look'} easy and ${hard} ${hard === 1 ? 'looks' : 'look'} tough on my model (${p.fixEase > 0.15 ? 'a favourable run' : p.fixEase < -0.15 ? 'a difficult run' : 'a fairly neutral run'}).`); }
    // league context
    const own = `${p.rivals} of ${M.rivals.length} rivals own him`;
    const sw = M.swaps.find((x) => x.p.id === p.id);
    if (p.mine && sw) out.push(`In your squad: ${esc(sw.verdict)}${sw.why && sw.why.length && sw.verdict !== 'Hold' ? ' (' + esc(sw.why.join('; ')) + ')' : ''}.${sw.why && sw.why.some((w) => /rivals own/.test(w)) ? '' : ' ' + own + '.'}`);
    else out.push(`${own}${p.rivals <= 1 && p.score > 1 ? ', so he is a genuine differential' : p.rivals >= M.rivals.length * 0.6 ? ', so he is close to a template pick' : ''}.`);
    return out.map((t) => `<p>${t}</p>`).join('');
  }
  function drawerPlayer(p) {
    const fx = M.teamFixtures[p.team].slice(0, 8);
    const owners = M.managers.filter((m) => m.has && m.picks.some((k) => k.id === p.id));
    const alts = M.cheaperAlternatives(p.id);
    const tile = (b, s) => `<div class="fx-tile"><b>${b}</b><span>${s}</span></div>`;
    return `<button class="fx-btn fx-x" data-act="close">Close ✕</button><div class="fx-hd" style="border-top:4px solid ${clubColor(M.teamById[p.team])}">${badge(M.teamById[p.team])}<h2 style="font-size:1.25rem">${esc(p.name)} ${flag(p)}</h2></div>
      <p class="fx-note">${pos(p)} ${esc(M.teamById[p.team].name)} · £${f1(p.price)}m · ${f1(p.own)}% owned overall${p.news ? ' · ' + esc(p.news) : ''}${p.pen ? ' · pens #' + p.pen : ''}${p.cor ? ' · corners #' + p.cor : ''}</p>
      <div class="fx-sum">${playerSummary(p)}</div>
      <div class="fx-tiles">${tile(p.score == null ? '–' : sgn(p.score), 'Opportunity score' + (p.pct != null ? ' (' + Math.round(p.pct * 100) + 'th pct in pos)' : ''))}${tile(f2(p.xpts90b), 'xPts/90 (blended)')}${p.pos <= 2 ? tile(f2(p.xgc90b), 'xGC/90 (chances conceded while on pitch)') + tile(Math.round(p.csProb * 100) + '%', 'Clean-sheet probability per match') : tile(f2(p.xgi90b), 'xGI/90 (blended)')}${p.pos === 1 ? tile(f1(p.saves90b), 'Saves/90') : p.pos === 2 ? tile(f2(p.xgi90b), 'xGI/90 (attacking threat)') : tile(`${f2(p.xg)} / ${f2(p.xa)}`, 'Season xG / xA')}${p.pos > 1 ? tile(f2(p.dc90b), 'Defensive-contribution hits/90 (' + (p.pos === 2 ? '10' : '12') + '+ in a match = 2 pts)') : ''}${tile(sgn(p.delta), 'Points vs expected (season)')}${tile(Math.round(p.security * 100) + '%', 'Minutes security (last 3 GW)')}${tile(`${p.g} goals / ${p.a} assists`, 'Season returns')}${tile(p.rivals + ' of ' + M.rivals.length, 'Rivals owning him')}</div>
      ${gwChart(p)}
      <h3>Score breakdown</h3><p class="fx-note">${p.parts ? Object.keys(p.parts).map((k) => `${k} ${sgn(p.parts[k], 2)}`).join(' · ') + (p.availPenalty ? ` · availability −${f1(p.availPenalty)}` : '') : 'Not enough minutes to score yet.'}</p>
      <h3>Upcoming fixtures</h3><table class="fx-t"><thead><tr><th class="l">GW</th><th class="l">Opp</th><th>Official</th><th>Model att</th><th>Model def</th></tr></thead><tbody>${fx.map((x) => `<tr><td class="l">${x.gw}</td><td class="l">${x.venue === 'H' ? 'vs' : '@'} ${esc(x.oppShort)}</td><td>${x.official}</td><td style="color:${x.attDiff <= 2.5 ? 'var(--good)' : x.attDiff >= 3.5 ? 'var(--bad)' : 'inherit'}">${f1(x.attDiff)}</td><td style="color:${x.defDiff <= 2.5 ? 'var(--good)' : x.defDiff >= 3.5 ? 'var(--bad)' : 'inherit'}">${f1(x.defDiff)}</td></tr>`).join('')}</tbody></table>
      <h3>Owned by</h3><p>${owners.map((m) => esc(m.mgr)).join(', ') || 'No one in your league.'}</p>
      <h3>Similar output, cheaper</h3>${alts.length ? '<ul class="fx-ul">' + alts.map((c) => `<li>${pl(c)} (${esc(c.teamShort)}) £${f1(c.price)}m · xPts/90 ${f2(c.xpts90b)} vs ${f2(p.xpts90b)} · score ${sgn(c.score)} vs ${sgn(p.score)} · ${c.rivals} rivals</li>`).join('') + '</ul>' : '<p class="fx-note">No clearly cheaper player with similar output.</p>'}
      <p><button class="fx-btn" data-act="copy" data-what="player" data-id="${p.id}">Copy for Claude</button></p>`;
  }
  function drawerTeam(t) {
    const pr = M.teamProfile[t.id], run = M.teamRun[t.id];
    const ps = Object.values(M.P).filter((p) => p.team === t.id && p.min > 0 && p.score !== null).sort((a, b) => b.score - a.score).slice(0, 10);
    return `<button class="fx-btn fx-x" data-act="close">Close ✕</button><div class="fx-hd" style="border-top:4px solid ${clubColor(t)}">${badge(t)}<h2 style="font-size:1.25rem">${esc(t.name)}</h2></div>
      <div class="fx-tiles"><div class="fx-tile"><b>${f2(pr.all.xgf)} / ${f2(pr.all.xga)}</b><span>xG for / against per match (season)</span></div><div class="fx-tile"><b>${f2(pr.recent.xgf)} / ${f2(pr.recent.xga)}</b><span>Last ${pr.recent.n} matches</span></div>
      <div class="fx-tile"><b>${pr.venue.H.rawXgf == null ? '–' : f2(pr.venue.H.rawXgf)} / ${pr.venue.H.rawXga == null ? '–' : f2(pr.venue.H.rawXga)}</b><span>Home xG for / against</span></div><div class="fx-tile"><b>${pr.venue.A.rawXgf == null ? '–' : f2(pr.venue.A.rawXgf)} / ${pr.venue.A.rawXga == null ? '–' : f2(pr.venue.A.rawXga)}</b><span>Away xG for / against</span></div>
      <div class="fx-tile"><b>${sgn(run.attEase, 2)} / ${sgn(run.defEase, 2)}</b><span>Attack / defence fixture ease (next ${M.horizonGws.length})</span></div></div>
      <p class="fx-note">League average ${f2(M.lgXG)} xG per team per match. Team xG is summed from player xG; double gameweeks are averaged per match.</p>
      <h3>Best-scoring players</h3>${table('teamP', colsPlayer().filter((c) => ['name', 'pos', 'price', 'score', 'xpts90b', 'rivals'].includes(c.k)), ps, { sort: { k: 'score', d: -1 }, row: { act: 'player', id: (p) => p.id } })}`;
  }

  // ---------- copy for Claude
  function copyText(what, id) {
    id = +id;
    if (what === 'player') {
      const p = M.P[id], fx = M.teamFixtures[p.team].slice(0, M.opts.horizon);
      return `FPL player check: ${p.name} (${p.teamShort}, ${p.posName}, £${f1(p.price)}m, ${f1(p.own)}% owned, ${p.rivals}/${M.rivals.length} rivals own him).
Season: ${p.min} mins, ${p.g}G ${p.a}A, xG ${f2(p.xg)}, xA ${f2(p.xa)}, ${p.pts} pts. xPts/90 blended ${f2(p.xpts90b)} (${keyNums(p)}); points vs expected ${sgn(p.delta)}.
Last ${M.opts.recent} GW: xGI ${f2(p.recXgi)}, points ${p.recPts}. Minutes security ${Math.round(p.security * 100)}%. Status: ${p.status}${p.news ? ' (' + p.news + ')' : ''}.
Opportunity score ${p.score == null ? 'n/a' : sgn(p.score)}. Next fixtures (official FDR / model attack difficulty): ${fx.map((x) => `GW${x.gw} ${x.venue === 'H' ? 'vs' : '@'} ${x.oppShort} ${x.official}/${f1(x.attDiff)}`).join(', ')}.
Question: is he worth buying/holding/selling for my mini league, and what is the risk?`;
    }
    const m = M.managers.find((x) => x.e === id);
    return `FPL mini-league manager check: ${m.mgr} (${m.team}), rank #${m.rank}, ${m.tot} pts, bank £${f1(m.bank)}m${m.chip ? ', chip ' + m.chip : ''}.
XI: ${m.xi.map((k) => `${k.p.name}${k.cap ? ' (C)' : ''}`).join(', ')}. Bench: ${m.bench.map((k) => k.p.name).join(', ')}.
Strengths: ${m.strengths.join('; ') || 'none flagged'}. Weaknesses: ${m.weaknesses.join('; ') || 'none flagged'}.
Shared with me: ${m.me ? 'n/a' : m.shared + ' of 15'}.
Question: what are this squad's biggest strengths/weaknesses and how should I position against it${m.me ? ' (this is my own squad)' : ''}?`;
  }
  function toast(msg) { const d = document.createElement('div'); d.className = 'fx-toast'; d.textContent = msg; document.body.appendChild(d); setTimeout(() => d.remove(), 2200); }
  function copy(text) {
    const done = () => toast('Copied. Paste it into Claude.');
    try { navigator.clipboard.writeText(text).then(done, fallback); } catch (e) { fallback(); }
    function fallback() { const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { toast('Copy failed: select the text manually'); } ta.remove(); }
  }

  // ---------- settings
  const POSN = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
  const WLAB = { xpts: 'expected points (xPts/90)', fixtures: 'fixture ease', value: 'value per £', regress: 'due for returns', security: 'minutes security' };
  function settingsHtml() {
    const o = M.opts, ps = state.wposSel, w = o.wpos[ps];
    const rng = (id, label, min, max, step, val) => `<label>${label}: <b id="v-${id}">${val}</b><input type="range" data-act="set" data-k="${id}" min="${min}" max="${max}" step="${step}" value="${val}"></label>`;
    return `<details class="fx-set" ${state.setOpen ? 'open' : ''}><summary>Settings: horizon, form window, score weights by position</summary><div class="fx-setg">
      ${rng('horizon', 'Fixture horizon (gameweeks)', 1, 12, 1, o.horizon)}${rng('recent', 'Recent-form window (gameweeks)', 2, 10, 1, o.recent)}
      ${rng('recentWeight', 'Weight on recent form vs season', 0, 1, 0.1, o.recentWeight)}${rng('minMinutes', 'Minimum season minutes to be scored', 0, 900, 90, o.minMinutes)}
      ${rng('swapThreshold', 'Score gain needed to suggest a swap', 0.5, 4, 0.1, o.swapThreshold)}${rng('templateWeight', 'Extra caution when many rivals own a player (0 = none)', 0, 3, 0.5, o.templateWeight)}${rng('minSecurity', 'Minimum minutes security for recommendations (last 3 GWs)', 0, 1, 0.05, o.minSecurity)}${rng('minSeasonShare', 'Minimum share of season minutes for recommendations', 0, 1, 0.05, o.minSeasonShare)}${rng('altCount', 'Alternatives to list per swap', 1, 5, 1, o.altCount || 4)}
      </div>
      <p class="fx-note" style="margin-top:.8rem">Score weights are set per position. Choose a position:</p>
      <p>${[1, 2, 3, 4].map((n) => `<button class="fx-btn ${ps === n ? 'on' : ''}" data-act="wposSel" data-v="${n}">${POSN[n]}</button>`).join(' ')}</p>
      <div class="fx-setg">${['xpts', 'fixtures', 'value', 'regress', 'security'].map((k) => rng('wp_' + k, 'Weight (' + POSN[ps] + '): ' + WLAB[k], 0, 1, 0.05, w[k])).join('')}</div>
      <p><button class="fx-btn" data-act="reset">Reset to defaults</button></p></details>`;
  }

  // ---------- render
  const TABS = [['overview', 'Overview'], ['rivals', 'Rivals'], ['mine', 'My team'], ['opps', 'Opportunities'], ['fixtures', 'Fixtures'], ['forecast', 'Forecast'], ['players', 'Players'], ['guide', 'Guide']];
  function render() {
    const views = { overview: viewOverview, rivals: viewRivals, mine: viewMine, opps: viewOpps, fixtures: viewFixtures, forecast: viewForecast, players: viewPlayers, guide: viewGuide };
    const m = data.meta;
    let drawer = '';
    if (state.drill) {
      const inner = state.drill.type === 'player' ? drawerPlayer(M.P[state.drill.id]) : drawerTeam(M.teamById[state.drill.id]);
      drawer = `<div class="fx-over" data-act="close"></div><aside class="fx-draw">${inner}</aside>`;
    }
    $app.innerHTML = `<div class="fx-top"><div><h1>${esc(m.title || 'FPL Edge')}</h1><p class="fx-sub">${esc(m.league.name)} · gameweek ${m.gw} · next fixtures GW${M.nextGw}</p><p class="fx-note"><label>Viewing as: <select data-act="pickMe">${M.managers.slice().sort((a, b) => a.rank - b.rank).map((x) => `<option value="${x.e}" ${x.me ? 'selected' : ''}>#${x.rank} ${esc(x.mgr)} (${esc(x.team)})</option>`).join('')}</select></label> Pick your own team to get your own view: swaps, gaps and rival comparisons all switch to you (saved in this browser). Unsure what a column means? See the <a class="fx-link" data-act="tab" data-id="guide">Guide</a>.</p><p class="fx-note">Data updated ${new Date(m.updated).toLocaleString()} · xG from the official FPL feed · difficulty and scores are model estimates, treat them as a second opinion, not gospel.</p>${m.leagueStale ? '<p class="fx-note fx-bad">Rival and league data is from an earlier refresh: the FPL league service was unavailable on the latest run.</p>' : ''}</div></div>
      <div class="fx-tabs" role="tablist">${TABS.map((t) => `<button class="fx-tab" role="tab" aria-selected="${state.tab === t[0]}" data-act="tab" data-id="${t[0]}">${t[1]}</button>`).join('')}</div>
      ${views[state.tab]()}${settingsHtml()}${drawer}`;
    const q = document.getElementById('q');
    if (q && state.focusQ) { q.focus(); q.setSelectionRange(q.value.length, q.value.length); }
  }
  const keepScroll = (fn) => { const y = window.scrollY; fn(); window.scrollTo(0, y); };

  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act, id = el.dataset.id;
    if (a === 'tab') { state.tab = id; state.drill = null; render(); window.scrollTo(0, 0); }
    else if (a === 'player') { state.drill = { type: 'player', id: +id }; render(); }
    else if (a === 'team') { state.drill = { type: 'team', id: +id }; render(); }
    else if (a === 'manager') { state.tab = 'rivals'; state.mgr = +id; state.drill = null; render(); setTimeout(() => window.scrollTo({ top: 360, behavior: 'smooth' }), 0); }
    else if (a === 'close') { if (e.target.closest('.fx-draw') && !el.classList.contains('fx-x')) return; state.drill = null; keepScroll(render); }
    else if (a === 'sort') { state.sort[el.dataset.table] = { k: el.dataset.k, d: +el.dataset.d }; keepScroll(render); }
    else if (a === 'oppPos') { state.oppPos = el.dataset.v; keepScroll(render); }
    else if (a === 'wposSel') { state.wposSel = +el.dataset.v; state.setOpen = true; keepScroll(render); }
    else if (a === 'fcRun') {
      const fc = state.fc || {};
      state.fcRes = state.sim.scenario({ out: fc.out || null, in: fc.out && fc.in ? +fc.in : null, cap: fc.cap ? +fc.cap : null, hit: +fc.hit || 0, chip: fc.chipType ? { type: fc.chipType, gw: +fc.chipGw } : null });
      keepScroll(render);
    }
    else if (a === 'fcReset') { state.fc = null; state.fcRes = null; keepScroll(render); }
    else if (a === 'plPos') { state.plPos = el.dataset.v; keepScroll(render); }
    else if (a === 'fxMode') { state.fx = el.dataset.v; keepScroll(render); }
    else if (a === 'copy') { copy(copyText(el.dataset.what, id)); }
    else if (a === 'reset') { state.settings = {}; saveSettings(); rebuild(); keepScroll(render); }
  });
  document.addEventListener('change', (e) => {
    const k = e.target.dataset && e.target.dataset.fc; if (!k) return;
    const fc = state.fc = state.fc || {}; const v = e.target.value;
    fc[k] = v === '' ? null : (k === 'chipType' ? v : +v);
    if (k === 'out') fc.in = null;
    state.fcRes = null; keepScroll(render);
  });
  document.addEventListener('change', (e) => { if (e.target.dataset && e.target.dataset.act === 'exPick') { state.exId = +e.target.value; keepScroll(render); } });
  document.addEventListener('change', (e) => { if (e.target.dataset && e.target.dataset.act === 'pickMe') { state.settings.me = +e.target.value; saveSettings(); rebuild(); state.drill = null; state.mgr = null; render(); window.scrollTo(0, 0); } });
  document.addEventListener('input', (e) => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    if (el.dataset.act === 'set') {
      const k = el.dataset.k, v = +el.value;
      if (k.startsWith('wp_')) { const ws = state.settings.wpos = state.settings.wpos || {}; ws[state.wposSel] = Object.assign({}, ws[state.wposSel] || {}, { [k.slice(3)]: v }); } else state.settings[k] = v;
      const out = document.getElementById('v-' + k); if (out) out.textContent = v;
      clearTimeout(state.t); state.t = setTimeout(() => { saveSettings(); rebuild(); keepScroll(render); }, 200);
    } else if (el.dataset.act === 'oppNum') { state[el.dataset.v] = +el.value; clearTimeout(state.t2); state.t2 = setTimeout(() => keepScroll(render), 300); }
  });
  document.addEventListener('input', (e) => { if (e.target.id === 'q') { state.q = e.target.value; state.focusQ = true; clearTimeout(state.t3); state.t3 = setTimeout(() => { render(); }, 150); } });
  document.addEventListener('toggle', (e) => { if (e.target.classList && e.target.classList.contains('fx-set')) state.setOpen = e.target.open; }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.drill) { state.drill = null; keepScroll(render); } });

  fetch('data/latest.json?_=' + Date.now()).then((r) => { if (!r.ok) throw new Error('data/latest.json not found yet. Run the "Refresh data" workflow once from the Actions tab.'); return r.json(); })
    .then((d) => { data = d; rebuild(); render(); })
    .catch((err) => { $app.innerHTML = `<div class="fx-err"><b>Couldn't load data.</b><br>${esc(err.message)}</div>`; });
})();
