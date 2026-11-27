// Generates a synthetic data/latest.json in the same shape as the real fetcher, for offline testing only.
import fs from 'node:fs';
let seed = 42; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const pick = (a) => a[Math.floor(rnd() * a.length)];
const short = ['ARS','AVL','BOU','BRE','BHA','CHE','COV','CRY','EVE','FUL','HUL','IPS','LEE','LIV','MCI','MUN','NEW','NFO','SUN','TOT'];
const teams = short.map((s, i) => ({ id: i + 1, name: s + ' FC', short: s }));
const strength = {}; teams.forEach((t) => { strength[t.id] = 0.7 + rnd() * 1.1; });
const curGw = 11;
// fixtures: simple round robin-ish
const fixtures = [];
for (let g = 1; g <= 38; g++) {
  const ids = teams.map((t) => t.id).sort(() => rnd() - 0.5);
  for (let i = 0; i < 20; i += 2) {
    fixtures.push({ gw: g, ko: `2026-${String(8 + Math.floor(g / 5)).padStart(2,'0')}-${String(1 + (g % 27)).padStart(2,'0')}T15:00:00Z`, h: ids[i], a: ids[i + 1],
      hd: 1 + Math.floor(rnd() * 5), ad: 1 + Math.floor(rnd() * 5), fin: g <= curGw, hs: g <= curGw ? Math.floor(rnd() * 4) : null, as: g <= curGw ? Math.floor(rnd() * 3) : null });
  }
}
const players = [], gw = {}; let id = 1;
const posPlan = [[1, 2, 5.0], [2, 6, 5.0], [3, 6, 7.0], [4, 3, 8.0]];
const first = ['Sa','Ha','Wi','Pa','Mo','Be','Ro','Lu','Ca','Jo'], last = ['lah','land','son','mer','tin','ez','sen','ford','man','ley'];
for (const t of teams) for (const [pos, n, base] of posPlan) for (let k = 0; k < n; k++) {
  const quality = strength[t.id] * (0.5 + rnd());
  const price = Math.round((base - 1 + quality * 3 + rnd() * 2) * 2) / 2;
  const starter = rnd() < (k < (pos === 1 ? 1 : pos === 4 ? 2 : 3) ? 0.9 : 0.3);
  const rows = []; let min = 0, xg = 0, xa = 0, xgc = 0, g = 0, a = 0, pts = 0, starts = 0, bonus = 0;
  for (let w = 1; w <= curGw; w++) {
    if (!starter && rnd() < 0.6) continue;
    const m = starter ? (rnd() < 0.85 ? 90 : 60) : 25 + Math.floor(rnd() * 45);
    const f = (pos === 1 ? 0 : pos === 2 ? 0.05 : pos === 3 ? 0.14 : 0.3) * quality * (m / 90);
    const rxg = Math.round(f * rnd() * 2 * 100) / 100, rxa = Math.round(f * 0.6 * rnd() * 2 * 100) / 100, rxgc = Math.round(rnd() * 2.2 * 100) / 100;
    const rg = rnd() < rxg * 0.9 ? 1 : 0, ra = rnd() < rxa ? 1 : 0, rb = rnd() < 0.15 ? 1 : 0;
    const rp = 2 + rg * (pos === 4 ? 4 : pos === 3 ? 5 : 6) + ra * 3 + rb + (pos <= 2 && rnd() < 0.3 ? 4 : 0);
    const rcs = m >= 60 && rnd() < 0.3 ? 1 : 0, rsv = pos === 1 ? Math.floor(rnd() * 6) : 0, rdc = m >= 60 && pos > 1 && rnd() < 0.25 ? 1 : 0;
    rows.push([w, m, rp, rg, ra, rxg, rxa, rxgc, rb, m >= 60 ? 1 : 0, rcs, rsv, rdc, rcs ? 0 : 1]);
    min += m; xg += rxg; xa += rxa; xgc += rxgc; g += rg; a += ra; pts += rp; bonus += rb; if (m >= 60) starts++;
  }
  if (rows.length) gw[id] = rows;
  const flag = rnd() < 0.06;
  players.push({ id, name: pick(first) + pick(last), team: t.id, pos, price, own: Math.round(rnd() * rnd() * 400) / 10, form: Math.round(rnd() * 80) / 10, pts, min, starts, g, a,
    xg: Math.round(xg * 100) / 100, xa: Math.round(xa * 100) / 100, xgi: Math.round((xg + xa) * 100) / 100, xgc: Math.round(xgc * 100) / 100, bonus, cs: 0,
    status: flag ? (rnd() < 0.5 ? 'i' : 'd') : 'a', chance: flag ? (rnd() < 0.5 ? 0 : 50) : null, news: flag ? 'Knock - 50% chance' : '', pen: 0, cor: 0, fk: 0, pcg: 0, tin: 0, tout: 0 });
  id++;
}
const mgrs = ['Ann','Bob','Cy','Di','Ed','Flo','Gus','Hal','Ivy','Jo','Kit','Lou','Max','Ned','Oli','Pia','Quin','Rae','Sol'];
const league = mgrs.map((m, i) => ({ e: 1000 + i, team: m + "'s XI", mgr: m + ' Test', rank: i + 1, last: i + 1, gwp: 30 + Math.floor(rnd() * 40), tot: 700 - i * 20 }));
league[4].e = 1244348; league[4].team = 'Layton Orient (mock)'; league[4].mgr = 'Chris (mock)';
const squads = {};
for (const m of league) {
  const byPos = { 1: [], 2: [], 3: [], 4: [] }; players.forEach((p) => byPos[p.pos].push(p));
  const chosen = []; const clubCt = {};
  const take = (pos, n) => { let c = 0; const pool = byPos[pos].filter((p) => p.price > 4).sort(() => rnd() - 0.5); for (const p of pool) { if (c >= n) break; if ((clubCt[p.team] || 0) >= 3 || chosen.includes(p)) continue; chosen.push(p); clubCt[p.team] = (clubCt[p.team] || 0) + 1; c++; } };
  take(1, 2); take(2, 5); take(3, 5); take(4, 3);
  const gk = chosen.filter((p) => p.pos === 1), df = chosen.filter((p) => p.pos === 2), md = chosen.filter((p) => p.pos === 3), fw = chosen.filter((p) => p.pos === 4);
  const order = [gk[0], ...df.slice(0, 4), ...md.slice(0, 4), ...fw.slice(0, 2), gk[1], df[4], md[4], fw[2]];
  squads[m.e] = { gw: curGw, chip: null, pts: league.find((x) => x.e === m.e).gwp, val: 100 + rnd() * 3, bank: Math.round(rnd() * 30) / 10, tr: 1, cost: 0,
    picks: order.map((p, i) => [p.id, i + 1, i === 9 ? 2 : i < 11 ? 1 : 0, i === 9 ? 1 : 0, i === 8 ? 1 : 0]) };
}
const out = { meta: { updated: new Date().toISOString(), gw: curGw, league: { id: 18493, name: 'MOCK LEAGUE (test data)' }, me: 1244348, title: 'FPL2K Edge', subtitle: 'TEST DATA' },
  teams, players, gw, fixtures, league, squads };
fs.mkdirSync('data', { recursive: true });
fs.writeFileSync(process.argv[2] || 'test/mock-latest.json', JSON.stringify(out));
console.log('mock written', players.length, 'players');
