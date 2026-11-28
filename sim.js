/* Forecast engine: Monte Carlo simulation of the next gameweeks for every manager in the league.
 *
 * How it works (kept deliberately simple and explainable):
 *  - Every remaining fixture in the horizon is simulated many times. Each team-match gets a shared "attacking
 *    form" factor (so teammates' goals and assists rise and fall together) and a shared goals-conceded draw
 *    (so a clean sheet helps the whole defence).
 *  - Each player then draws appearance, goals, assists, saves and defensive-contribution hits from his own
 *    per-90 rates (the same position-specific numbers behind xPts/90), adjusted for the opponent.
 *  - FPL scoring rules turn that into points. Bonus points are added at their expected value.
 *  - A manager's gameweek score is built with their XI, captain (or vice-captain) and automatic substitutions.
 *  - Because every scenario reuses the same simulated player outcomes, swapping a player changes only that
 *    player, so comparisons are fair ("common random numbers") and include correlation with rivals.
 *
 * Assumptions: every rival keeps their current squad, captain and chips; you can try changes for yourself.
 */
(function (root) {
  'use strict';

  const GOAL_PTS = { 1: 6, 2: 6, 3: 5, 4: 4 };
  const CS_PTS = { 1: 4, 2: 4, 3: 1, 4: 0 };

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function run(M, o) {
    o = Object.assign({ n: 3000, seed: 20261128, formSigma: 0.4 }, o || {});
    const rnd = mulberry32(o.seed);
    const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
    const poisson = (l) => { if (l <= 0) return 0; const L = Math.exp(-l); let k = 0, p = 1; do { k++; p *= rnd(); } while (p > L); return k - 1; };

    const gws = M.horizonGws.slice(), G = gws.length, N = o.n;
    const lg = M.lgXG;

    // team fixtures inside the horizon (unfinished only, so a part-played gameweek still works)
    const tf = []; const tfByTeam = {};
    Object.keys(M.teamFixtures).forEach((t) => {
      tfByTeam[t] = M.teamFixtures[t].filter((f) => gws.indexOf(f.gw) >= 0).map((f) => {
        const prof = M.teamProfile[t].venue[f.venue];
        const item = { gi: gws.indexOf(f.gw), att: f.oppXga / lg, def: f.oppXgf / lg, lc: Math.max(0.05, prof.xga * f.oppXgf / lg), idx: tf.length };
        tf.push(item); return item;
      });
    });

    // player pool: everyone owned in the league, plus the best reliable players per position (replacement candidates)
    const poolSet = new Set();
    M.managers.forEach((m) => { if (m.has) m.picks.forEach((k) => poolSet.add(k.id)); });
    [1, 2, 3, 4].forEach((pos) => {
      Object.values(M.P).filter((p) => p.pos === pos && p.score !== null && p.reliable).sort((a, b) => b.score - a.score).slice(0, 70).forEach((p) => poolSet.add(p.id));
    });
    const pool = Array.from(poolSet).map((id) => M.P[id]).filter(Boolean);
    const pidx = {}; pool.forEach((p, i) => { pidx[p.id] = i; });
    const PN = pool.length;

    // per-sim team-match draws
    const TF = new Float32Array(N * tf.length), GC = new Uint8Array(N * tf.length);
    const sg = o.formSigma;
    for (let s = 0; s < N; s++) {
      for (let j = 0; j < tf.length; j++) {
        TF[s * tf.length + j] = Math.exp(sg * gauss() - sg * sg / 2);
        GC[s * tf.length + j] = poisson(tf[j].lc);
      }
    }

    // player points: PTS[(s * PN + i) * G + gi]
    const PTS = new Float32Array(N * PN * G);
    const meanPts = new Float64Array(PN);
    pool.forEach((p, i) => {
      const fx = tfByTeam[p.team] || [];
      const c = p.comp || { xg: 0, xa: 0, saves: 0, hits: 0 };
      let pPlay = Math.max(0, Math.min(1, p.security));
      if (p.chance !== null && p.chance !== undefined) pPlay = Math.min(pPlay, p.chance / 100);
      const bonus = p.min ? Math.min(1.4, p.bonus / Math.max(1, p.min / 90)) : 0;
      const gp = GOAL_PTS[p.pos], cp = CS_PTS[p.pos];
      for (let s = 0; s < N; s++) {
        for (let k = 0; k < fx.length; k++) {
          const f = fx[k], j = s * tf.length + f.idx;
          if (rnd() >= pPlay) continue;
          const T = TF[j], gc = GC[j];
          let pts = 2 + bonus;
          pts += gp * poisson(c.xg * f.att * T) + 3 * poisson(c.xa * f.att * T);
          if (gc === 0) pts += cp;
          if (p.pos <= 2) pts -= Math.floor(gc / 2);
          if (p.pos === 1) pts += Math.floor(poisson(c.saves * f.def) / 3);
          else if (rnd() < Math.min(0.95, c.hits * (p.pos === 2 ? 1 : 1))) pts += 2;
          PTS[(s * PN + i) * G + f.gi] += pts;
        }
        if (fx.length) for (let g = 0; g < G; g++) meanPts[i] += PTS[(s * PN + i) * G + g] / N;
      }
    });

    // XI + captain + auto-subs + chip -> points per sim per gameweek for one squad
    // squad = { picks: [{id, slot, pos}], cap: id, vice: id, chip: {type:'bboost'|'3xc', gw} | null }
    function squadPoints(squad) {
      const picks = squad.picks.slice().sort((a, b) => a.slot - b.slot);
      const ix = picks.map((k) => pidx[k.id]);
      const pos = picks.map((k) => k.pos);
      const capI = picks.findIndex((k) => k.id === squad.cap), viceI = picks.findIndex((k) => k.id === squad.vice);
      const out = new Float32Array(N * G);
      const ok = ix.every((v) => v !== undefined);
      if (!ok) return out;
      const played = new Array(15);
      for (let s = 0; s < N; s++) {
        for (let g = 0; g < G; g++) {
          const pts = (i) => PTS[(s * PN + ix[i]) * G + g];
          for (let i = 0; i < 15; i++) played[i] = pts(i) !== 0;
          const inXI = new Array(15).fill(false);
          for (let i = 0; i < 11; i++) inXI[i] = true;
          const bb = squad.chip && squad.chip.type === 'bboost' && squad.chip.gw === gws[g];
          if (bb) { for (let i = 0; i < 15; i++) inXI[i] = true; }
          else {
            // keeper
            let gk = picks.findIndex((k, i) => i < 11 && pos[i] === 1);
            if (gk >= 0 && !played[gk] && played[11]) { inXI[gk] = false; inXI[11] = true; }
            // outfield
            const comp = { 2: 0, 3: 0, 4: 0 };
            for (let i = 0; i < 11; i++) if (pos[i] > 1) comp[pos[i]]++;
            for (let b = 12; b < 15; b++) {
              if (!played[b]) continue;
              for (let i = 0; i < 11; i++) {
                if (!inXI[i] || played[i] || pos[i] === 1) continue;
                const c2 = { 2: comp[2], 3: comp[3], 4: comp[4] }; c2[pos[i]]--; c2[pos[b]]++;
                if (c2[2] >= 3 && c2[3] >= 2 && c2[4] >= 1) { inXI[i] = false; inXI[b] = true; comp[2] = c2[2]; comp[3] = c2[3]; comp[4] = c2[4]; break; }
              }
            }
          }
          let tot = 0;
          for (let i = 0; i < 15; i++) if (inXI[i]) tot += pts(i);
          // captain: vice takes over if the captain did not play
          const capOk = capI >= 0 && played[capI] && inXI[capI];
          const useI = capOk ? capI : (viceI >= 0 && played[viceI] && inXI[viceI] ? viceI : -1);
          if (useI >= 0) {
            const tc = squad.chip && squad.chip.type === '3xc' && squad.chip.gw === gws[g];
            tot += pts(useI) * (tc ? 2 : 1);
          }
          if (squad.hit && g === 0) tot -= squad.hit;
          out[s * G + g] = tot;
        }
      }
      return out;
    }

    // league-wide summary. squads: array of { e, name, tot, points: Float32Array(N*G) }
    function summarise(entries, meE) {
      const M_ = entries.length;
      const cum = entries.map((m) => { const a = new Float32Array(N * G); for (let s = 0; s < N; s++) { let c = m.tot; for (let g = 0; g < G; g++) { c += m.points[s * G + g]; a[s * G + g] = c; } } return a; });
      const last = G - 1;
      const out = entries.map((m, k) => ({ e: m.e, name: m.name, tot: m.tot, final: [], p1: 0, top3: 0, rankSum: 0 }));
      const rankCount = entries.map(() => new Float64Array(M_ + 1));
      for (let s = 0; s < N; s++) {
        const order = entries.map((_, k) => k).sort((a, b) => cum[b][s * G + last] - cum[a][s * G + last]);
        order.forEach((k, r) => { out[k].rankSum += r + 1; rankCount[k][r + 1]++; if (r === 0) out[k].p1++; if (r < 3) out[k].top3++; });
      }
      const pct = (arr, q) => { const a = Array.from(arr).sort((x, y) => x - y); return a[Math.min(a.length - 1, Math.floor(q * a.length))]; };
      out.forEach((r, k) => {
        const fin = new Float32Array(N); for (let s = 0; s < N; s++) fin[s] = cum[k][s * G + last];
        r.p10 = pct(fin, 0.1); r.p50 = pct(fin, 0.5); r.p90 = pct(fin, 0.9);
        r.p1 /= N; r.top3 /= N; r.meanRank = r.rankSum / N; r.rankDist = Array.from(rankCount[k]).map((v) => v / N);
      });
      // me vs the field
      const me = entries.findIndex((m) => m.e === meE);
      let fan = null, vs = [];
      if (me >= 0) {
        fan = [];
        for (let g = 0; g < G; g++) {
          const gap = new Float32Array(N);
          for (let s = 0; s < N; s++) { let best = -1e9; for (let k = 0; k < M_; k++) if (k !== me) best = Math.max(best, cum[k][s * G + g]); gap[s] = cum[me][s * G + g] - best; }
          fan.push({ gw: gws[g], p10: pct(gap, 0.1), p50: pct(gap, 0.5), p90: pct(gap, 0.9) });
        }
        vs = entries.map((m, k) => {
          if (k === me) return null;
          const d = new Float32Array(N); let ahead = 0;
          for (let s = 0; s < N; s++) { d[s] = cum[me][s * G + last] - cum[k][s * G + last]; if (d[s] > 0) ahead++; }
          return { e: m.e, name: m.name, tot: m.tot, now: m.tot - entries[me].tot, pAhead: ahead / N, median: pct(d, 0.5), p10: pct(d, 0.1), p90: pct(d, 0.9) };
        }).filter(Boolean);
      }
      return { rows: out, fan, vs, me: me >= 0 ? out[me] : null };
    }

    // baseline: everyone holds
    const entries = M.managers.filter((m) => m.has).map((m) => ({
      e: m.e, name: m.mgr, team: m.team, tot: m.tot,
      squad: { picks: m.picks.map((k) => ({ id: k.id, slot: k.slot, pos: k.p.pos })), cap: (m.picks.find((k) => k.cap) || {}).id, vice: (m.picks.find((k) => k.vice) || {}).id },
    }));
    entries.forEach((en) => { en.points = squadPoints(en.squad); });
    const baseline = summarise(entries, M.myM && M.myM.e);

    // scenario for me: { out: id, in: id, cap: id, chip: {type, gw}, hit: points }
    function scenario(sc) {
      const mine = entries.find((e) => M.myM && e.e === M.myM.e);
      if (!mine) return null;
      const squad = { picks: mine.squad.picks.map((k) => Object.assign({}, k)), cap: mine.squad.cap, vice: mine.squad.vice, chip: sc.chip || null, hit: sc.hit || 0 };
      if (sc.out && sc.in) {
        const k = squad.picks.find((x) => x.id === sc.out);
        if (k) { k.id = sc.in; if (squad.cap === sc.out) squad.cap = sc.in; if (squad.vice === sc.out) squad.vice = sc.in; }
      }
      if (sc.cap && sc.cap !== squad.cap) { if (squad.vice === sc.cap) squad.vice = squad.cap; squad.cap = sc.cap; }
      const pts = squadPoints(squad);
      const list = entries.map((e) => (e === mine ? { e: e.e, name: e.name, tot: e.tot, points: pts } : e));
      const sum = summarise(list, mine.e);
      let exp = 0; for (let s = 0; s < N; s++) for (let g = 0; g < G; g++) exp += pts[s * G + g] / N;
      sum.expPoints = exp;
      return sum;
    }
    let baseExp = 0; const mineE = entries.find((e) => M.myM && e.e === M.myM.e);
    if (mineE) for (let s = 0; s < N; s++) for (let g = 0; g < G; g++) baseExp += mineE.points[s * G + g] / N;
    baseline.expPoints = baseExp;

    // expected points per manager over the horizon
    entries.forEach((en) => { let e = 0; for (let s = 0; s < N; s++) for (let g = 0; g < G; g++) e += en.points[s * G + g] / N; en.exp = e; });
    const expByE = {}; entries.forEach((en) => { expByE[en.e] = en.exp; });

    return { gws, N, baseline, scenario, expByE, pool, meanPts, pidx };
  }

  const api = { run };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.FPLSIM = api;
})(typeof window !== 'undefined' ? window : globalThis);
