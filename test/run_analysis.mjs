import fs from 'node:fs'; import { createRequire } from 'node:module';
const require = createRequire(import.meta.url); const FPLX = require('../analysis.js');
const data = JSON.parse(fs.readFileSync('data/latest.json', 'utf8'));
const M = FPLX.build(data, {});
console.log('next GW', M.nextGw, 'horizon', M.horizonGws.join(','), 'lgXG', M.lgXG.toFixed(2));
console.log('top opportunities:', M.opportunities.slice(0, 5).map((p) => `${p.name}(${p.teamShort},${p.posName}) ${p.score.toFixed(2)}`).join(' | '));
console.log('my verdicts:', M.swaps.map((s) => `${s.p.name}:${s.verdict}`).join(', '));
console.log('gaps:', M.gaps.slice(0, 4).map((p) => `${p.name} ${p.rivals}`).join(', '));
const t = M.teamRun[1]; console.log('team1 run', t.attEase.toFixed(2), t.defEase.toFixed(2), t.fixtures.length, 'fx');
const r = M.managers[0]; console.log('mgr0', r.mgr, r.strengths, r.weaknesses);
for (const m of M.managers) for (const k of ['m_attack','m_fixtures','m_risk','m_regress','m_score']) if (!Number.isFinite(m[k])) throw new Error('NaN ' + k + ' ' + m.mgr);
for (const h of [1, 3, 6, 10]) { const mm = FPLX.build(data, { horizon: h }); console.log('horizon', h, mm.horizonGws.length, 'gws'); }
console.log('OK');
