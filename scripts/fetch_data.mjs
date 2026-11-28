// Pulls everything the dashboard needs from the public FPL API and writes data/latest.json.
// Run by .github/workflows/refresh.yml. Needs Node 20+ (built-in fetch). No packages to install.
// Template note: change league_id / entry_id in config.json to reuse this for another league.
import fs from 'node:fs/promises';

const BASE = process.env.FPL_BASE || 'https://fantasy.premierleague.com/api';
const HEADERS = { 'User-Agent': 'Mozilla/5.0 (compatible; fpl-minileague-dashboard)' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;

async function get(path, { optional = false } = {}) {
  let last;
  for (let i = 0; i < 5; i++) {
    try {
      const res = await fetch(BASE + path, { headers: HEADERS });
      if (res.ok) return await res.json();
      last = new Error(`${path} -> HTTP ${res.status}`);
      if (res.status === 404) break; // not there (e.g. picks before a deadline): no point retrying
    } catch (e) { last = e; }
    await sleep(2000 * 2 ** i); // 2s, 4s, 8s, 16s, 32s: FPL sometimes answers 503 for a while
  }
  if (optional) return null;
  throw last;
}

// run async jobs a few at a time so we stay polite to the API
async function pool(items, size, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
      await sleep(80);
    }
  }));
  return out;
}

const config = JSON.parse(await fs.readFile('config.json', 'utf8'));
let previous = null;
try { previous = JSON.parse(await fs.readFile('data/latest.json', 'utf8')); } catch {}
const boot = await get('/bootstrap-static/');
const current = boot.events.find((e) => e.is_current) || [...boot.events].reverse().find((e) => e.finished);
const curGw = current ? current.id : 1;

// ---- per-gameweek underlying stats for every player who played
const gwNums = Array.from({ length: curGw }, (_, i) => i + 1);
const lives = await pool(gwNums, 4, (g) => get(`/event/${g}/live/`));
const gw = {};
lives.forEach((live, i) => {
  for (const el of live.elements) {
    const s = el.stats;
    if (!s || !s.minutes) continue;
    (gw[el.id] ||= []).push([i + 1, s.minutes, s.total_points, s.goals_scored, s.assists,
      r2(s.expected_goals), r2(s.expected_assists), r2(s.expected_goals_conceded), s.bonus, s.starts || 0,
      s.clean_sheets || 0, s.saves || 0, s.defensive_contribution || 0, s.goals_conceded || 0]);
  }
});

// ---- fixtures
const fixtures = (await get('/fixtures/')).map((f) => ({
  gw: f.event, ko: f.kickoff_time, h: f.team_h, a: f.team_a, hd: f.team_h_difficulty, ad: f.team_a_difficulty,
  fin: !!(f.finished || f.finished_provisional), hs: f.team_h_score, as: f.team_a_score,
}));

// ---- mini league standings + every manager's squad.
// If FPL's league endpoints are down we still publish player/fixture data and keep the last known league data.
let league = [], squads = {}, leagueName = '', leagueStale = false;
try {
  let results = [], page = 1, hasNext = true;
  while (hasNext && page < 20) {
    const st = await get(`/leagues-classic/${config.league_id}/standings/${page > 1 ? '?page_standings=' + page : ''}`);
    leagueName = st.league.name;
    results = results.concat(st.standings.results);
    hasNext = st.standings.has_next;
    page++;
  }
  league = results.map((r) => ({ e: r.entry, team: r.entry_name, mgr: r.player_name, rank: r.rank, last: r.last_rank, gwp: r.event_total, tot: r.total }));
  // falls back one gameweek if the latest picks aren't published yet
  await pool(results, 4, async (r) => {
    let used = curGw;
    let p = await get(`/entry/${r.entry}/event/${curGw}/picks/`, { optional: true });
    if (!p && curGw > 1) { used = curGw - 1; p = await get(`/entry/${r.entry}/event/${used}/picks/`, { optional: true }); }
    if (!p) return;
    // season history: chips played (with gameweek), transfers and point hits
    let hist = null;
    const hh = await get(`/entry/${r.entry}/history/`, { optional: true });
    if (hh) hist = { chips: (hh.chips || []).map((c) => [c.name, c.event]), moves: (hh.current || []).reduce((s, g) => s + (g.event_transfers || 0), 0), hits: (hh.current || []).reduce((s, g) => s + (g.event_transfers_cost || 0), 0) };
    const h = p.entry_history || {};
    squads[r.entry] = {
      gw: used, chip: p.active_chip || null, hist, pts: h.points, val: (h.value || 0) / 10, bank: (h.bank || 0) / 10,
      tr: h.event_transfers, cost: h.event_transfers_cost,
      picks: p.picks.map((k) => [k.element, k.position, k.multiplier, k.is_captain ? 1 : 0, k.is_vice_captain ? 1 : 0]),
    };
  });
} catch (e) {
  console.warn(`League data unavailable (${e.message}). Keeping the previous league data.`);
  leagueStale = true;
  if (previous) { league = previous.league || []; squads = previous.squads || {}; leagueName = (previous.meta.league || {}).name || ''; }
}

const players = boot.elements.map((e) => ({
  id: e.id, name: e.web_name, team: e.team, pos: e.element_type, price: e.now_cost / 10,
  own: Number(e.selected_by_percent) || 0, form: Number(e.form) || 0, pts: e.total_points,
  min: e.minutes, starts: e.starts, g: e.goals_scored, a: e.assists,
  xg: r2(e.expected_goals), xa: r2(e.expected_assists), xgi: r2(e.expected_goal_involvements), xgc: r2(e.expected_goals_conceded),
  bonus: e.bonus, cs: e.clean_sheets, saves: e.saves, dc: e.defensive_contribution, gc: e.goals_conceded, status: e.status,
  chance: e.chance_of_playing_next_round, news: e.news || '',
  pen: e.penalties_order || 0, cor: e.corners_and_indirect_freekicks_order || 0, fk: e.direct_freekicks_order || 0,
  pcg: (e.cost_change_event || 0) / 10, tin: e.transfers_in_event, tout: e.transfers_out_event,
}));

const out = {
  meta: { updated: new Date().toISOString(), gw: curGw, league: { id: config.league_id, name: leagueName }, me: config.entry_id,
    title: config.title, subtitle: config.subtitle, leagueStale },
  teams: boot.teams.map((t) => ({ id: t.id, name: t.name, short: t.short_name, code: t.code })),
  players, gw, fixtures, league, squads,
};

// only rewrite (and so only commit) when something other than the timestamp changed
const strip = (o) => JSON.stringify({ ...o, meta: { ...o.meta, updated: 0 } });
if (previous && strip(previous) === strip(out)) { console.log('No changes.'); process.exit(0); }
await fs.mkdir('data', { recursive: true });
await fs.writeFile('data/latest.json', JSON.stringify(out));
console.log(`Updated: ${players.length} players, ${league.length} managers, gameweek ${curGw}.`);
