/* Analytics engine. Runs in the browser (window.FPLX) and in Node (module.exports) so it can be tested.
 * Everything is recomputed from data/latest.json whenever a setting changes (horizon, form window, weights...).
 *
 * Difficulty scale matches the official FDR: 1 = easiest, 5 = hardest. Unlike the official FDR (a fixed
 * rating per club), this is built from what teams actually produce/concede (xG), split by home/away,
 * blended with recent form, and shrunk toward the league average while samples are small.
 */
(function (root) {
  'use strict';

  const POS = { 1: 'GK', 2: 'DEF', 3: 'MID', 4: 'FWD' };
  const GOAL_PTS = { 1: 6, 2: 6, 3: 5, 4: 4 };
  // how much each position cares about attack-fixture ease vs defence-fixture ease
  const FIX_MIX = { 1: [0, 1], 2: [0.35, 0.65], 3: [0.75, 0.25], 4: [1, 0] };

  const DEFAULTS = {
    horizon: 6,          // gameweeks ahead
    recent: 6,           // gameweeks counted as "recent form"
    recentWeight: 0.5,   // 0 = season only, 1 = recent only
    minMinutes: 270,     // season minutes needed to be scored
    shrinkMatches: 3,    // pseudo-matches pulling team ratings toward league average
    shrinkMinutes: 270,  // pseudo-minutes pulling player rates toward position average
    minSecurity: 0.7,    // recommendations only include players who played at least this share of available minutes over the last 3 GWs
    minSeasonShare: 0.4, // ...and at least this share of all possible season minutes
    templateWeight: 1.5, // raises the swap bar for players many rivals own (swapping away from the template is a gamble)
    swapThreshold: 1.5,  // "if it ain't broke": minimum score gain needed before a swap is suggested
    // score weights per position (GK, DEF, MID, FWD): expected points, fixtures, value, due-for-returns, minutes security
    wpos: {
      1: { xpts: 0.30, fixtures: 0.30, value: 0.10, regress: 0.10, security: 0.20 },
      2: { xpts: 0.35, fixtures: 0.25, value: 0.15, regress: 0.10, security: 0.15 },
      3: { xpts: 0.35, fixtures: 0.25, value: 0.15, regress: 0.15, security: 0.10 },
      4: { xpts: 0.35, fixtures: 0.25, value: 0.15, regress: 0.15, security: 0.10 },
    },
  };

  const mean = (a) => (a.length ? a.reduce((s, x) => s + x, 0) / a.length : 0);
  const sum = (a) => a.reduce((s, x) => s + x, 0);
  const std = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((x) => (x - m) ** 2))) || 1; };
  const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
  const zfn = (vals) => { const m = mean(vals), s = std(vals); return (v) => (v - m) / s; };

  function build(data, userOpts) {
    const opts = Object.assign({}, DEFAULTS, userOpts || {});
    opts.wpos = {};
    [1, 2, 3, 4].forEach((k) => { opts.wpos[k] = Object.assign({}, DEFAULTS.wpos[k], ((userOpts && userOpts.wpos) || {})[k] || {}); });
    const curGw = data.meta.gw;
    const me = (userOpts && userOpts.me) || data.meta.me;

    const teamById = {}; data.teams.forEach((t) => { teamById[t.id] = t; });
    const P = {}; data.players.forEach((p) => { P[p.id] = Object.assign({}, p, { posName: POS[p.pos], teamShort: teamById[p.team].short }); });

    // ---------- per-gameweek rows
    const rows = {};
    Object.keys(data.gw).forEach((id) => {
      rows[id] = data.gw[id].map((r) => ({ gw: r[0], min: r[1], pts: r[2], g: r[3], a: r[4], xg: r[5], xa: r[6], xgc: r[7], bonus: r[8], starts: r[9],
        cs: r[10] || 0, saves: r[11] || 0, dc: r[12] || 0, gc: r[13] || 0 }));
    });

    // ---------- fixtures & team-level xG
    const fixtures = data.fixtures.filter((f) => f.gw);
    const finished = fixtures.filter((f) => f.fin);
    const nMatches = {}; // team -> gw -> finished matches
    finished.forEach((f) => {
      [f.h, f.a].forEach((t) => { nMatches[t] = nMatches[t] || {}; nMatches[t][f.gw] = (nMatches[t][f.gw] || 0) + 1; });
    });
    const teamGwXg = {}; // team -> gw -> summed player xG
    Object.keys(rows).forEach((id) => {
      const t = P[id].team;
      rows[id].forEach((r) => { teamGwXg[t] = teamGwXg[t] || {}; teamGwXg[t][r.gw] = (teamGwXg[t][r.gw] || 0) + r.xg; });
    });
    const teamMatches = {}; data.teams.forEach((t) => { teamMatches[t.id] = []; });
    finished.slice().sort((x, y) => x.gw - y.gw || String(x.ko).localeCompare(String(y.ko))).forEach((f) => {
      const hx = ((teamGwXg[f.h] || {})[f.gw] || 0) / (nMatches[f.h][f.gw] || 1);
      const ax = ((teamGwXg[f.a] || {})[f.gw] || 0) / (nMatches[f.a][f.gw] || 1);
      teamMatches[f.h].push({ gw: f.gw, opp: f.a, venue: 'H', xgf: hx, xga: ax, gf: f.hs, ga: f.as });
      teamMatches[f.a].push({ gw: f.gw, opp: f.h, venue: 'A', xgf: ax, xga: hx, gf: f.as, ga: f.hs });
    });
    const allTM = [].concat(...Object.values(teamMatches));
    const lgXG = allTM.length ? mean(allTM.map((m) => m.xgf)) : 1.3;

    const shrink = (val, n, prior, k) => (n + k ? (val * n + prior * k) / (n + k) : prior);
    const teamProfile = {};
    data.teams.forEach((t) => {
      const ms = teamMatches[t.id];
      const all = { xgf: ms.length ? mean(ms.map((m) => m.xgf)) : lgXG, xga: ms.length ? mean(ms.map((m) => m.xga)) : lgXG, n: ms.length };
      const rec = ms.slice(-opts.recent);
      const recent = { xgf: rec.length ? mean(rec.map((m) => m.xgf)) : all.xgf, xga: rec.length ? mean(rec.map((m) => m.xga)) : all.xga, n: rec.length };
      const venue = {};
      ['H', 'A'].forEach((v) => {
        const vm = ms.filter((m) => m.venue === v);
        const base = { xgf: shrink(all.xgf, all.n, lgXG, opts.shrinkMatches), xga: shrink(all.xga, all.n, lgXG, opts.shrinkMatches) };
        const vs = {
          xgf: vm.length ? shrink(mean(vm.map((m) => m.xgf)), vm.length, base.xgf, opts.shrinkMatches) : base.xgf,
          xga: vm.length ? shrink(mean(vm.map((m) => m.xga)), vm.length, base.xga, opts.shrinkMatches) : base.xga,
          n: vm.length,
        };
        const rs = { xgf: shrink(recent.xgf, recent.n, base.xgf, opts.shrinkMatches), xga: shrink(recent.xga, recent.n, base.xga, opts.shrinkMatches) };
        venue[v] = {
          xgf: (1 - opts.recentWeight) * vs.xgf + opts.recentWeight * rs.xgf,
          xga: (1 - opts.recentWeight) * vs.xga + opts.recentWeight * rs.xga,
          n: vs.n, rawXgf: vm.length ? mean(vm.map((m) => m.xgf)) : null, rawXga: vm.length ? mean(vm.map((m) => m.xga)) : null,
        };
      });
      teamProfile[t.id] = { all, recent, venue, matches: ms, id: t.id, name: t.name, short: t.short };
    });

    // ---------- upcoming fixtures with model difficulty
    const upcoming = fixtures.filter((f) => !f.fin).sort((x, y) => x.gw - y.gw || String(x.ko).localeCompare(String(y.ko)));
    const nextGw = upcoming.length ? upcoming[0].gw : curGw + 1;
    const lastGw = Math.max.apply(null, fixtures.map((f) => f.gw));
    const horizonGws = [];
    for (let g = nextGw; g < nextGw + opts.horizon && g <= lastGw; g++) horizonGws.push(g);

    const toDiff = (ratio, hardIfHigh) => clamp(3 + (hardIfHigh ? 1 : -1) * (ratio - 1) * 4, 1, 5);
    const teamFixtures = {}; data.teams.forEach((t) => { teamFixtures[t.id] = []; });
    upcoming.forEach((f) => {
      [['H', f.h, f.a, f.hd], ['A', f.a, f.h, f.ad]].forEach(([venue, t, o, official]) => {
        const oppV = venue === 'H' ? 'A' : 'H';
        const op = teamProfile[o].venue[oppV];
        const attDiff = toDiff(op.xga / lgXG, false);  // opponent concedes a lot -> easy for my attackers
        const defDiff = toDiff(op.xgf / lgXG, true);   // opponent creates a lot -> hard for my defenders/keeper
        teamFixtures[t].push({ gw: f.gw, ko: f.ko, team: t, opp: o, oppShort: teamById[o].short, venue, official, attDiff, defDiff,
          gap: official - attDiff, oppXga: op.xga, oppXgf: op.xgf });
      });
    });
    const teamRun = {};
    data.teams.forEach((t) => {
      const fx = teamFixtures[t.id].filter((x) => horizonGws.indexOf(x.gw) >= 0);
      const hz = Math.max(1, horizonGws.length);
      teamRun[t.id] = {
        fixtures: fx,
        attEase: sum(fx.map((x) => 3 - x.attDiff)) / hz,   // blanks count as neutral (0), doubles add up
        defEase: sum(fx.map((x) => 3 - x.defDiff)) / hz,
        officialEase: sum(fx.map((x) => 3 - x.official)) / hz,
        avgAtt: fx.length ? mean(fx.map((x) => x.attDiff)) : null,
        avgDef: fx.length ? mean(fx.map((x) => x.defDiff)) : null,
        avgOfficial: fx.length ? mean(fx.map((x) => x.official)) : null,
        blanks: horizonGws.filter((g) => !fx.some((x) => x.gw === g)),
        doubles: horizonGws.filter((g) => fx.filter((x) => x.gw === g).length > 1),
      };
    });

    // ---------- player metrics: position-aware expected points per 90 (xPts/90)
    // GK  : appearance + clean-sheet probability + saves - goals conceded
    // DEF : GK terms + xG/xA + defensive-contribution points
    // MID : appearance + 1pt clean-sheet probability + xG/xA + defensive contribution
    // FWD : appearance + xG/xA (+ defensive contribution, rare)
    // Bonus points, cards and penalty events are not modelled.
    const DC_THR = { 2: 10, 3: 12, 4: 12 }; // actions per match for the 2 defensive-contribution points (GKs ineligible)
    const sumRows = (rs, pos) => {
      const o = { min: 0, xg: 0, xa: 0, xgc: 0, saves: 0, hits: 0 };
      rs.forEach((r) => {
        o.min += r.min; o.xg += r.xg; o.xa += r.xa; o.xgc += r.xgc; o.saves += r.saves;
        if (DC_THR[pos]) o.hits += Math.min(Math.max(1, Math.round(r.min / 90)), Math.floor(r.dc / DC_THR[pos]));
      });
      return o;
    };
    const posAvg = {};
    [1, 2, 3, 4].forEach((pos) => {
      const tot = { min: 0, xg: 0, xa: 0, xgc: 0, saves: 0, hits: 0 };
      Object.values(P).filter((p) => p.pos === pos && p.min >= 450).forEach((p) => {
        const s = sumRows(rows[p.id] || [], pos);
        Object.keys(tot).forEach((k) => { tot[k] += s[k]; });
      });
      const m = tot.min;
      posAvg[pos] = m ? { xg: tot.xg / m * 90, xa: tot.xa / m * 90, xgc: tot.xgc / m * 90, saves: tot.saves / m * 90, hits: tot.hits / m * 90 }
        : { xg: 0.05, xa: 0.05, xgc: 1.3, saves: pos === 1 ? 2.5 : 0, hits: 0.2 };
    });
    // per-90 component rates, optionally shrunk toward the position average (small samples)
    const comps = (s, pos, doShrink) => {
      const k = doShrink ? opts.shrinkMinutes : 0, pa = posAvg[pos];
      const r = (v, prior) => (s.min + k > 0 ? (v + prior * k / 90) / (s.min + k) * 90 : prior);
      return { xg: r(s.xg, pa.xg), xa: r(s.xa, pa.xa), xgc: r(s.xgc, pa.xgc), saves: r(s.saves, pa.saves), hits: r(s.hits, pa.hits) };
    };
    const xpts = (c, pos) => {
      const cs = Math.exp(-c.xgc); // chance of a clean sheet from expected goals conceded
      if (pos === 1) return 2 - c.xgc / 2 + 4 * cs + c.saves / 3;
      if (pos === 2) return 2 - c.xgc / 2 + 4 * cs + 6 * c.xg + 3 * c.xa + 2 * c.hits;
      if (pos === 3) return 2 + cs + 5 * c.xg + 3 * c.xa + 2 * c.hits;
      return 2 + 4 * c.xg + 3 * c.xa + 2 * c.hits;
    };
    const blend = (x, y) => (1 - opts.recentWeight) * x + opts.recentWeight * y;

    Object.values(P).forEach((p) => {
      const rs = rows[p.id] || [];
      const seas = sumRows(rs, p.pos);
      seas.min = p.min || seas.min; seas.xg = p.xg; seas.xa = p.xa; seas.xgc = p.xgc;
      if (p.saves !== undefined && p.saves !== null) seas.saves = p.saves;
      const cS = comps(seas, p.pos, true);
      const rec = rs.filter((r) => r.gw > curGw - opts.recent);
      const recS = sumRows(rec, p.pos);
      const cR = recS.min > 0 ? comps(recS, p.pos, true) : cS;
      const cB = { xg: blend(cS.xg, cR.xg), xa: blend(cS.xa, cR.xa), xgc: blend(cS.xgc, cR.xgc), saves: blend(cS.saves, cR.saves), hits: blend(cS.hits, cR.hits) };
      p.comp = cB;
      p.xpts90 = xpts(cS, p.pos);
      p.xpts90b = xpts(cB, p.pos);
      p.xgi90 = cS.xg + cS.xa;
      p.xgi90b = cB.xg + cB.xa;
      p.xgc90b = cB.xgc; p.saves90b = cB.saves; p.dc90b = cB.hits;   // dc90b = defensive-contribution hits per 90
      p.csProb = Math.exp(-cB.xgc);
      p.recMin = recS.min; p.recXgi = recS.xg + recS.xa; p.recPts = sum(rec.map((r) => r.pts));
      p.pts90 = p.min ? p.pts / p.min * 90 : 0;
      p.seasonShare = curGw ? Math.min(1, (p.min || 0) / (curGw * 90)) : 0;
      // luck: points actually scored (excluding bonus) minus the points the underlying numbers imply, over the season
      const raw = comps(seas, p.pos, false);
      p.xptsRaw90 = xpts(raw, p.pos);
      p.actual90 = p.min ? (p.pts - p.bonus) / p.min * 90 : 0;
      p.delta = (p.actual90 - p.xptsRaw90) * p.min / 90;   // + = over-performing (regression risk), - = due
      p.deltaGA = (p.g + p.a) - (p.xg + p.xa);
      // minutes security: share of available minutes over the last 3 gameweeks
      let avail = 0, played = 0;
      for (let g = curGw - 2; g <= curGw; g++) {
        const n = (nMatches[p.team] || {})[g] || 0;
        avail += n * 90;
        played += sum(rs.filter((r) => r.gw === g).map((r) => r.min));
      }
      p.security = avail ? clamp(played / avail, 0, 1) : (p.min ? 0.8 : 0);
      p.flagged = p.status !== 'a' || (p.chance !== null && p.chance !== undefined && p.chance < 100);
      p.availPenalty = p.status === 'a' && (p.chance === null || p.chance === undefined || p.chance >= 100) ? 0
        : (p.status === 'i' || p.status === 's' || p.status === 'u' || p.status === 'n' || (p.chance !== null && p.chance <= 25)) ? 1.5
        : (p.chance !== null && p.chance !== undefined && p.chance <= 50) ? 0.9 : 0.4;
      const run = teamRun[p.team], mix = FIX_MIX[p.pos];
      p.fixEase = mix[0] * run.attEase + mix[1] * run.defEase;
      p.value = p.price ? p.xpts90b / p.price : 0;
      p.pctOwned = p.own;
      p.eligible = p.min >= opts.minMinutes;
    });

    // z-scores within position over eligible players, using that position's own weights
    [1, 2, 3, 4].forEach((pos) => {
      const ps = Object.values(P).filter((p) => p.pos === pos && p.eligible);
      if (ps.length < 3) { Object.values(P).filter((p) => p.pos === pos).forEach((p) => { p.score = null; p.parts = null; }); return; }
      const zx = zfn(ps.map((p) => p.xpts90b)), zf = zfn(ps.map((p) => p.fixEase)), zv = zfn(ps.map((p) => p.value)),
        zr = zfn(ps.map((p) => p.delta)), zs = zfn(ps.map((p) => p.security));
      const w = opts.wpos[pos], wsum = sum(Object.values(w)) || 1;
      const zset = { xpts: zx, fixtures: zf, value: zv, regress: (v) => -zr(v), security: zs };
      Object.values(P).filter((p) => p.pos === pos).forEach((p) => {
        if (!p.eligible) { p.score = null; p.parts = null; return; }
        p.parts = { xpts: w.xpts * zx(p.xpts90b), fixtures: w.fixtures * zf(p.fixEase), value: w.value * zv(p.value),
          regress: w.regress * -zr(p.delta), security: w.security * zs(p.security) };
        p.work = { w, wsum, z: { xpts: zx(p.xpts90b), fixtures: zf(p.fixEase), value: zv(p.value), regress: -zr(p.delta), security: zs(p.security) }, raw: { xpts: p.xpts90b, fixtures: p.fixEase, value: p.value, regress: p.delta, security: p.security } };
        p.score = (sum(Object.values(p.parts)) / wsum) * 3 - p.availPenalty; // x3 so a typical "good" player sits around +1
      });
      const sc = ps.map((p) => p.score).sort((x, y) => x - y);
      ps.forEach((p) => { p.pct = sc.filter((x) => x < p.score).length / Math.max(1, sc.length - 1); });
      // price-aware rank: percentile among same-position players of similar price (cheap enablers are judged against cheap peers)
      ps.forEach((p) => {
        let peers = ps.filter((x) => x !== p && Math.abs(x.price - p.price) <= 0.5);
        if (peers.length < 6) peers = ps.filter((x) => x !== p && Math.abs(x.price - p.price) <= 1.0);
        p.bandN = peers.length;
        p.bandPct = peers.length >= 3 ? peers.filter((x) => x.score < p.score).length / peers.length : p.pct;
      });
    });

    // ---------- ownership across the league
    const mySquad = data.squads[me];
    const mine = new Set(mySquad ? mySquad.picks.map((k) => k[0]) : []);
    const rivals = data.league.filter((m) => m.e !== me && data.squads[m.e]);
    const rivalCount = {}, rivalXI = {}, rivalCaptain = {};
    rivals.forEach((m) => {
      data.squads[m.e].picks.forEach((k) => {
        rivalCount[k[0]] = (rivalCount[k[0]] || 0) + 1;
        if (k[1] <= 11) rivalXI[k[0]] = (rivalXI[k[0]] || 0) + 1;
        if (k[3]) rivalCaptain[k[0]] = (rivalCaptain[k[0]] || 0) + 1;
      });
    });
    Object.values(P).forEach((p) => { p.rivals = rivalCount[p.id] || 0; p.rivalsXI = rivalXI[p.id] || 0; p.rivalCaps = rivalCaptain[p.id] || 0; p.mine = mine.has(p.id); });

    // ---------- managers
    const managers = data.league.map((m) => {
      const sq = data.squads[m.e];
      const o = { e: m.e, team: m.team, mgr: m.mgr, rank: m.rank, tot: m.tot, gwp: m.gwp, me: m.e === me, has: !!sq };
      if (!sq) return o;
      const picks = sq.picks.map((k) => ({ id: k[0], slot: k[1], mult: k[2], cap: !!k[3], vice: !!k[4], p: P[k[0]] }));
      const xi = picks.filter((k) => k.slot <= 11), bench = picks.filter((k) => k.slot > 11);
      const clubCount = {};
      picks.forEach((k) => { clubCount[k.p.team] = (clubCount[k.p.team] || 0) + 1; });
      const topClub = Object.keys(clubCount).sort((a, b) => clubCount[b] - clubCount[a])[0];
      const CH = ['wildcard', 'freehit', 'bboost', '3xc'], half = nextGw && nextGw <= 18 ? 1 : 2;
      const used = ((sq.hist && sq.hist.chips) || []).filter((c) => (half === 1 ? c[1] <= 18 : c[1] >= 19));
      o.chipHist = sq.hist ? { half, used, left: CH.filter((c) => !used.some((u) => u[0] === c)), all: sq.hist.chips, moves: sq.hist.moves, hits: sq.hist.hits, gwsToExpiry: half === 1 ? 19 - nextGw : null } : null;
      Object.assign(o, {
        picks, xi, bench, chip: sq.chip, val: sq.val, bank: sq.bank, transfers: sq.tr, cost: sq.cost,
        captain: (picks.find((k) => k.cap) || {}).p,
        m_attack: sum(xi.filter((k) => k.p.pos >= 3).map((k) => k.p.xpts90b * k.p.security)),
        m_defence: sum(xi.filter((k) => k.p.pos <= 2).map((k) => k.p.xpts90b * k.p.security)),
        m_fixtures: mean(xi.map((k) => k.p.fixEase)),
        m_risk: xi.filter((k) => k.p.flagged).length + xi.filter((k) => k.p.security < 0.6).length * 0.5,
        m_regress: sum(xi.map((k) => Math.max(0, k.p.delta))),
        m_score: mean(xi.map((k) => (k.p.score === null ? 0 : k.p.score))),
        clubCount, topClub: +topClub, topClubN: clubCount[topClub],
      });
      return o;
    });
    const withSquad = managers.filter((m) => m.has);
    const rankOf = (key, higherBetter) => {
      const sorted = withSquad.slice().sort((a, b) => (higherBetter ? b[key] - a[key] : a[key] - b[key]));
      sorted.forEach((m, i) => { m['r_' + key] = i + 1; });
    };
    rankOf('m_attack', true); rankOf('m_defence', true); rankOf('m_fixtures', true); rankOf('m_risk', false); rankOf('m_regress', false); rankOf('m_score', true);
    const nM = withSquad.length;
    withSquad.forEach((m) => {
      const s = [], w = [];
      const add = (list, txt) => list.push(txt);
      if (m.r_m_attack <= 3) add(s, `Midfield/forward output #${m.r_m_attack} of ${nM} (expected points/90, minutes-adjusted)`);
      if (m.r_m_attack > nM - 3) add(w, `Midfield/forward output only #${m.r_m_attack} of ${nM}`);
      if (m.r_m_defence <= 3) add(s, `Goalkeeper/defence unit #${m.r_m_defence} of ${nM} on clean-sheet and defensive-contribution numbers`);
      if (m.r_m_defence > nM - 3) add(w, `Goalkeeper/defence unit only #${m.r_m_defence} of ${nM}`);
      if (m.r_m_fixtures <= 3) add(s, `Kind fixtures ahead for their XI (#${m.r_m_fixtures} of ${nM})`);
      if (m.r_m_fixtures > nM - 3) add(w, `Tough fixtures ahead for their XI (#${m.r_m_fixtures} of ${nM})`);
      if (m.r_m_risk > nM - 3 && m.m_risk >= 1) add(w, `${m.xi.filter((k) => k.p.flagged).length} flagged and ${m.xi.filter((k) => k.p.security < 0.6).length} rotation-prone starters`);
      if (m.r_m_risk <= 2) add(s, 'Very secure XI: few injury or rotation worries');
      if (m.r_m_regress > nM - 3 && m.m_regress > 6) add(w, `Leaning on over-performance: ${m.xi.filter((k) => k.p.delta > 3).map((k) => k.p.name).slice(0, 3).join(', ')} scoring above their xG/xA`);
      if (m.r_m_regress <= 2) add(s, 'Points backed by underlying numbers (little over-performance)');
      if (m.topClubN >= 3) add(m.topClubN >= 4 ? w : s, `${m.topClubN} players from ${teamById[m.topClub].short}: ${m.topClubN >= 4 ? 'concentrated risk' : 'strong stack if they perform'}`);
      if (m.bank >= 2.5) add(s, `£${m.bank.toFixed(1)}m in the bank to react with`);
      if (m.chip) add(s, `Playing ${m.chip} chip this week`);
      m.strengths = s; m.weaknesses = w;
      const mySet = mine;
      m.shared = m.picks.filter((k) => mySet.has(k.id)).length;
      m.unique = m.picks.filter((k) => !mySet.has(k.id));
    });

    const reliable = (c) => c.security >= opts.minSecurity && c.seasonShare >= opts.minSeasonShare;
    // ---------- my team: verdicts + swap suggestions
    const myM = managers.find((m) => m.me);
    const swaps = [];
    if (myM && myM.has) {
      const clubs = myM.clubCount;
      const nRiv = Math.max(1, rivals.length);
      myM.picks.forEach((k) => {
        const p = k.p;
        const inXI = k.slot <= 11;
        // starters can use the bank; bench players are only compared with similarly priced players (no spending the bank on the bench)
        const budget = inXI ? p.price + myM.bank : p.price + 0.5;
        const cands = Object.values(P).filter((c) => c.pos === p.pos && !c.mine && c.score !== null && c.price <= budget + 1e-9 &&
          (c.status === 'a' || (c.chance !== null && c.chance >= 75)) && reliable(c) &&
          ((clubs[c.team] || 0) - (c.team === p.team ? 1 : 0)) < 3)
          .sort((x, y) => y.score - x.score).slice(0, 5);
        const best = cands[0];
        const mineScore = p.score === null ? -1 : p.score;
        const gain = best ? best.score - mineScore : 0;
        const share = p.rivals / nRiv;
        const need = p.flagged ? opts.swapThreshold : opts.swapThreshold * (1 + opts.templateWeight * share);
        const okRank = p.score !== null && (p.pct >= 0.5 || p.bandPct >= 0.5);
        let verdict = 'Hold';
        if (p.score === null) verdict = inXI ? 'Not enough data' : 'Bench (not scored)';
        else if (okRank && !p.flagged) verdict = 'Hold';                 // fine for his position or his price band: leave him alone
        else if (best && gain >= need) verdict = p.flagged ? 'Swap: availability' : 'Consider swap';
        else verdict = p.flagged ? 'Watch: flagged' : 'Hold';
        // plain-English reasons
        const why = [];
        if (p.parts) {
          const nm = { xpts: 'expected points', fixtures: 'fixtures', value: 'value for price', regress: 'over-performing (due to cool off)', security: 'minutes' };
          Object.keys(p.parts).filter((q) => p.parts[q] < -0.1).sort((x, y) => p.parts[x] - p.parts[y]).slice(0, 2).forEach((q) => why.push(nm[q] + ' ' + p.parts[q].toFixed(2)));
        }
        if (share >= 0.4) why.push(p.rivals + ' of ' + nRiv + ' rivals own him' + (p.flagged ? '' : ' (swapping away is a gamble; gain needed raised to ' + need.toFixed(1) + ')'));
        if (!inXI) why.push('bench: compared with similarly priced players only');
        swaps.push({ pick: k, p, cands, gain, verdict, budget, why, need });
      });
    }

    // ---------- coverage gaps and exposure
    const nR = rivals.length;
    const gaps = Object.values(P).filter((p) => !p.mine && p.rivals >= Math.max(2, Math.ceil(nR * 0.25)))
      .sort((a, b) => b.rivals - a.rivals || (b.score || -9) - (a.score || -9));
    const myUnique = myM && myM.has ? myM.picks.filter((k) => k.p.rivals === 0).map((k) => k.p) : [];
    const clubExposure = data.teams.map((t) => {
      const rivalAvg = nR ? rivals.reduce((s, m) => s + (((managers.find((x) => x.e === m.e) || {}).clubCount || {})[t.id] || 0), 0) / nR : 0;
      const myN = myM && myM.has ? (myM.clubCount[t.id] || 0) : 0;
      return { team: t, mine: myN, rivalAvg, run: teamRun[t.id] };
    }).sort((a, b) => (b.rivalAvg - b.mine) - (a.rivalAvg - a.mine));

    // ---------- opportunities
    Object.values(P).forEach((p) => { p.reliable = reliable(p); });
    const opportunities = Object.values(P).filter((p) => p.score !== null && p.reliable).sort((a, b) => b.score - a.score);

    function cheaperAlternatives(id) {
      const p = P[id];
      return Object.values(P).filter((c) => c.pos === p.pos && c.id !== p.id && c.price <= p.price - 0.5 && c.eligible && c.status === 'a' &&
        c.xpts90b >= p.xpts90b * 0.92 && reliable(c)).sort((x, y) => y.xpts90b - x.xpts90b).slice(0, 5);
    }

    return {
      opts, data, P, teamById, teamProfile, teamFixtures, teamRun, horizonGws, nextGw, curGw, lgXG, managers, myM, swaps, gaps, myUnique,
      clubExposure, opportunities, rows, rivals, cheaperAlternatives, POS, posAvg,
    };
  }

  const api = { build, DEFAULTS, POS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FPLX = api;
})(typeof window !== 'undefined' ? window : globalThis);
