import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../js/engine.js';

function torneo(n, seed, turni, criterio) {
  let t = E.nuovoTorneo();
  t.seed = seed; t.config.formato = 'classifica'; t.config.turni = turni;
  if (criterio) t.config.criterio = criterio;
  const c = [];
  for (let i = 0; i < n; i++) { t.players['x' + i] = { name: 'X' + i, present: true }; t.players['y' + i] = { name: 'Y' + i, present: true }; c.push(['x' + i, 'y' + i]); }
  return E.avviaTorneo(E.confermaCoppie(t, c));
}
function gioca(t, seed) {
  let x = seed * 7919 + 1;
  const r01 = () => { x = (x * 9301 + 49297) % 233280; return x / 233280; };
  while (t.status === 'running') {
    const n = E.turnoCorrente(t); const r = t.rounds[n]; const results = {};
    for (const k of Object.keys(r.tables)) { const a = Math.round(r01() * 30) * 100, b = Math.round(r01() * 30) * 100; results[k] = a === b ? { a, b, spareggio: 'a' } : { a, b }; }
    t = E.chiudiTurno({ ...t, rounds: { ...t.rounds, [n]: { ...r, results } } });
  }
  return t;
}

test('di base conta vincere: classifica per partite vinte', () => {
  assert.equal(E.nuovoTorneo().config.criterio, 'vinte');
});

test('tutti giocano ogni turno, nessuna rivincita, al massimo un riposo a testa', () => {
  for (const n of [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 16]) for (const crit of ['vinte', 'punti']) for (let seed = 1; seed <= 60; seed++) {
    const turni = Math.min(4, E.maxTurniClassifica(n));
    const t = gioca(torneo(n, seed, turni, crit), seed);
    assert.equal(Object.keys(t.rounds).length, turni);
    const vs = new Set(); const riposi = {};
    for (const r of Object.values(t.rounds)) {
      const visti = new Set();
      for (const tb of Object.values(r.tables)) {
        for (const id of [tb.a, tb.b]) { assert.ok(!visti.has(id)); visti.add(id); }
        const k = [tb.a, tb.b].sort().join('|');
        assert.ok(!vs.has(k), `${n} coppie seed ${seed}: rivincita`); vs.add(k);
      }
      for (const id of Object.keys(r.byes)) { visti.add(id); riposi[id] = (riposi[id] || 0) + 1; }
      assert.equal(visti.size, n, `${n} coppie: tutti in gioco o a riposo`);
      assert.equal(Object.keys(r.byes).length, n % 2);
    }
    assert.ok(Object.values(riposi).every((v) => v === 1));
    const cl = E.classificaPerTurni(t);
    assert.equal(cl.length, n);
    for (let i = 1; i < cl.length; i++) {
      const [a, b] = [cl[i - 1], cl[i]];
      if (crit === 'vinte') assert.ok(a.quota > b.quota || (a.quota === b.quota && a.media >= b.media));
      else assert.ok(a.media > b.media || (a.media === b.media && a.quota >= b.quota));
    }
  }
});

test('dal secondo turno si sfidano le coppie vicine in classifica', () => {
  let t = torneo(6, 5, 4);
  const r = t.rounds[1];
  const results = {}; let k = 0;
  for (const tav of Object.keys(r.tables)) results[tav] = { a: 3000 - k * 500, b: 100 + (k++) * 10 };
  t = E.chiudiTurno({ ...t, rounds: { ...t.rounds, 1: { ...r, results } } });
  const cl = E.classificaPerTurni(t, 1).map((x) => x.id);
  const t2 = Object.values(t.rounds[2].tables).map((tb) => [tb.a, tb.b]);
  // la prima gioca con la seconda (non si erano incontrate: entrambe vincenti)
  assert.deepEqual(t2[0].slice().sort(), [cl[0], cl[1]].sort());
});

test('limiti dei turni', () => {
  assert.equal(E.maxTurniClassifica(6), 5);
  assert.equal(E.maxTurniClassifica(9), 9);
  assert.equal(E.maxTurniClassifica(2), 20);
  const t = torneo(6, 1, 4);
  assert.equal(t.config.turni, 4);
  let x = E.nuovoTorneo(); x.config.formato = 'classifica'; x.config.turni = 6;
  for (let i = 0; i < 6; i++) { x.players['a' + i] = { name: 'A' + i, present: true }; x.players['b' + i] = { name: 'B' + i, present: true }; }
  x = E.confermaCoppie(x, Array.from({ length: 6 }, (_, i) => ['a' + i, 'b' + i]));
  assert.ok(E.verificaAvvio(x).length);
});
