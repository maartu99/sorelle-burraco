// Logica pura del torneo: nessun accesso a Firebase o al DOM.
import { TABELLE_VP, RIPOSO, TEMPI, SISTEMI } from './regolamento.js';

export const GHOST = '__riposo__';

// ---------- Utilità ----------

export function lettera(i) {
  // A..Z, poi AA, AB...
  let s = '';
  i += 1;
  while (i > 0) {
    const r = (i - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    i = Math.floor((i - 1) / 26);
  }
  return s;
}

// Generatore pseudo-casuale con seme, per sorteggi ripetibili.
export function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mescola(arr, random = Math.random) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function hashStr(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

const asList = (o) => (o ? Object.values(o) : []);

// ---------- Punteggi ----------

export function vpDaDifferenza(diff, smazzate) {
  const d = Math.abs(diff);
  for (const [max, vp] of TABELLE_VP[smazzate]) if (d <= max) return vp;
  return 20;
}

// Punti totali delle due coppie nel turno -> M.P. e V.P.
export function calcolaPartita(puntiA, puntiB, smazzate) {
  const mpA = puntiA - puntiB;
  const alto = vpDaDifferenza(mpA, smazzate);
  const basso = 20 - alto;
  return mpA >= 0
    ? { mpA, mpB: puntiB - puntiA, vpA: alto, vpB: basso }
    : { mpA, mpB: puntiB - puntiA, vpA: basso, vpB: alto };
}

export function durataTurnoMin(config) {
  if (config.formato === 'eliminazione' || config.formato === 'classifica') return config.minuti || 45;
  return TEMPI[config.smazzate] - (config.riduzione || 0);
}

// ---------- Stato ----------

export function nuovoTorneo() {
  return {
    status: 'setup',
    config: {
      formato: 'punti', minuti: 45, criterio: 'vinte',
      smazzate: 4, turni: 4, sistema: 'danese_mod', riduzione: 0,
      data: '', inizio: '21:00', spiegazione: 15, cambio: 5, premiazione: 10,
    },
    players: {},
    draft: {},
    pairs: {},
    order: [],
    rounds: {},
    seed: Math.floor(Math.random() * 2 ** 31),
  };
}

export function normalizza(t) {
  const base = nuovoTorneo();
  const out = { ...base, ...(t || {}) };
  out.config = { ...base.config, ...((t && t.config) || {}) };
  out.players = out.players || {};
  out.draft = out.draft || {};
  out.pairs = out.pairs || {};
  out.order = Array.isArray(out.order) ? out.order : asList(out.order);
  out.rounds = out.rounds || {};
  for (const r of Object.values(out.rounds)) {
    r.tables = r.tables || {};
    r.byes = r.byes || {};
    r.results = r.results || {};
    // Firebase restituisce le liste come oggetti {0:..,1:..}: si riportano a liste.
    for (const res of Object.values(r.results)) {
      if (res && res.mani) res.mani = { a: Array.isArray(res.mani.a) ? res.mani.a : asList(res.mani.a), b: Array.isArray(res.mani.b) ? res.mani.b : asList(res.mani.b) };
    }
  }
  return out;
}

export function nomeCoppia(t, id) {
  const p = t.pairs[id];
  if (!p) return id;
  const n1 = t.players[p.p1]?.name || '?';
  const n2 = t.players[p.p2]?.name || '?';
  return `${n1} e ${n2}`;
}

export function coppieAttive(t, turno) {
  // Una coppia ritirata "dal turno n" non gioca più dal turno n in poi.
  return t.order.filter((id) => {
    const w = t.pairs[id]?.ritiroDalTurno;
    return !w || turno < w;
  });
}

export function turniChiusi(t) {
  return Object.values(t.rounds).filter((r) => r.closed).map((r) => r.n).sort((a, b) => a - b);
}

// ---------- Limiti e suggerimenti ----------

export function maxTurni(sistema, nCoppie) {
  if (nCoppie < 2) return 0;
  // Due coppie: è una sfida, si gioca sempre allo stesso tavolo, per quanti turni si vuole.
  if (nCoppie === 2) return 20;
  const dispari = nCoppie % 2 === 1;
  if (sistema === 'italiana') return dispari ? nCoppie : nCoppie - 1;
  if (sistema === 'mitchell') return Math.ceil(nCoppie / 2);
  // Danese: con coppie dispari ogni coppia può riposare una sola volta.
  return dispari ? nCoppie : 20;
}

export function sistemaSuggerito(nCoppie, turni) {
  if (nCoppie >= 3 && turni === maxTurni('italiana', nCoppie)) return 'italiana';
  return 'danese_mod';
}

export function durataPrevista(config, nTurni) {
  const turno = durataTurnoMin(config);
  const tot = (config.spiegazione || 0) + nTurni * turno + Math.max(0, nTurni - 1) * (config.cambio || 0) + (config.premiazione || 0);
  return tot;
}

export function cronoprogramma(config, nTurni, inizioReale = {}) {
  // Restituisce gli orari previsti di inizio di ogni turno (minuti dalla mezzanotte).
  const [h, m] = (config.inizio || '21:00').split(':').map(Number);
  let t = h * 60 + m + (config.spiegazione || 0);
  const out = [];
  for (let n = 1; n <= nTurni; n++) {
    if (inizioReale[n] != null) t = inizioReale[n];
    out.push({ n, inizio: t, fine: t + durataTurnoMin(config) });
    t += durataTurnoMin(config) + (config.cambio || 0);
  }
  const ultimo = out[out.length - 1];
  const fineTorneo = (ultimo ? ultimo.fine : t) + (config.premiazione || 0);
  return { turni: out, fine: fineTorneo };
}

export function formatOra(min) {
  const m = ((Math.round(min) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function formatDurata(min) {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? `${h} h ${String(m).padStart(2, '0')}` : `${m} min`;
}

// ---------- Classifica ----------

function statistiche(t, finoAlTurno) {
  const sm = t.config.smazzate;
  const s = {};
  for (const id of t.order) {
    s[id] = { id, vp: 0, mp: 0, giocate: 0, riposi: 0, partite: [] };
  }
  const turni = Object.values(t.rounds)
    .filter((r) => r.closed && (!finoAlTurno || r.n <= finoAlTurno))
    .sort((a, b) => a.n - b.n);
  for (const r of turni) {
    for (const [tav, tb] of Object.entries(r.tables)) {
      const res = r.results[tav];
      if (!res) continue;
      const c = calcolaPartita(res.a, res.b, sm);
      if (s[tb.a]) {
        s[tb.a].vp += c.vpA; s[tb.a].mp += c.mpA; s[tb.a].giocate++;
        s[tb.a].partite.push({ turno: r.n, avv: tb.b, vp: c.vpA, mp: c.mpA });
      }
      if (s[tb.b]) {
        s[tb.b].vp += c.vpB; s[tb.b].mp += c.mpB; s[tb.b].giocate++;
        s[tb.b].partite.push({ turno: r.n, avv: tb.a, vp: c.vpB, mp: c.mpB });
      }
    }
    for (const id of Object.keys(r.byes)) {
      if (!s[id]) continue;
      s[id].vp += RIPOSO[sm].vp; s[id].mp += RIPOSO[sm].mp; s[id].riposi++;
    }
  }
  return s;
}

// Criteri di parità a pari V.P. e M.P. Interpretazione dei codici:
// - scontro diretto: chi ha preso più V.P. nella partita tra le coppie (per gruppi di 3 o più,
//   somma dei V.P. negli scontri tra loro, solo se si sono incontrate tutte);
// - partita vinta con il punteggio più alto: miglior V.P. (poi M.P.) tra le partite vinte;
// - partita persa con il punteggio più favorevole: miglior V.P. (poi M.P.) tra le partite perse;
// - sorteggio: con seme fisso del torneo, quindi sempre lo stesso risultato.
const CRITERI = [
  {
    nome: 'scontro diretto',
    chiave(st, gruppo) {
      const ids = new Set(gruppo.map((g) => g.id));
      if (gruppo.length > 2) {
        // Tutti devono essersi incontrati.
        for (const g of gruppo) {
          const avv = new Set(g.partite.map((p) => p.avv));
          for (const o of gruppo) if (o.id !== g.id && !avv.has(o.id)) return null;
        }
      }
      const m = new Map();
      for (const g of gruppo) {
        const vs = g.partite.filter((p) => ids.has(p.avv));
        if (!vs.length) return null;
        m.set(g.id, [vs.reduce((a, p) => a + p.vp, 0)]);
      }
      return m;
    },
  },
  {
    nome: 'partita vinta con il punteggio più alto',
    chiave(st, gruppo) {
      const m = new Map();
      for (const g of gruppo) {
        const v = g.partite.filter((p) => p.vp > 10).sort((a, b) => b.vp - a.vp || b.mp - a.mp)[0];
        m.set(g.id, v ? [v.vp, v.mp] : [-1, -Infinity]);
      }
      return m;
    },
  },
  {
    nome: 'partita persa con il punteggio più favorevole',
    chiave(st, gruppo) {
      const m = new Map();
      for (const g of gruppo) {
        const v = g.partite.filter((p) => p.vp < 10).sort((a, b) => b.vp - a.vp || b.mp - a.mp)[0];
        // Chi non ha mai perso è davanti.
        m.set(g.id, v ? [v.vp, v.mp] : [99, Infinity]);
      }
      return m;
    },
  },
  {
    nome: 'sorteggio',
    chiave(st, gruppo, seed) {
      const m = new Map();
      for (const g of gruppo) m.set(g.id, [hashStr(`${seed}:${g.id}`)]);
      return m;
    },
  },
];

function confronta(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (b[i] ?? 0) > (a[i] ?? 0) ? 1 : -1;
  }
  return 0;
}

function risolvi(gruppo, criterio, st, seed, decisi) {
  if (gruppo.length < 2 || criterio >= CRITERI.length) return gruppo;
  const crit = CRITERI[criterio];
  const chiavi = crit.chiave(st, gruppo, seed);
  if (!chiavi) return risolvi(gruppo, criterio + 1, st, seed, decisi);
  const ord = gruppo.slice().sort((x, y) => confronta(chiavi.get(x.id), chiavi.get(y.id)));
  // Suddivide in sottogruppi a pari chiave.
  const out = [];
  let i = 0;
  const separato = new Set(ord.map((g) => JSON.stringify(chiavi.get(g.id)))).size > 1;
  while (i < ord.length) {
    let j = i + 1;
    while (j < ord.length && confronta(chiavi.get(ord[i].id), chiavi.get(ord[j].id)) === 0) j++;
    const sotto = ord.slice(i, j);
    if (separato) for (const g of sotto) if (!decisi[g.id]) decisi[g.id] = crit.nome;
    out.push(...risolvi(sotto, criterio + 1, st, seed, decisi));
    i = j;
  }
  return out;
}

export function classifica(t, finoAlTurno) {
  const st = statistiche(t, finoAlTurno);
  const tutti = Object.values(st).sort((a, b) => b.vp - a.vp || b.mp - a.mp);
  const decisi = {};
  const out = [];
  let i = 0;
  while (i < tutti.length) {
    let j = i + 1;
    while (j < tutti.length && tutti[j].vp === tutti[i].vp && tutti[j].mp === tutti[i].mp) j++;
    out.push(...risolvi(tutti.slice(i, j), 0, st, t.seed, decisi));
    i = j;
  }
  return out.map((r, k) => ({
    ...r,
    pos: k + 1,
    decisoDa: decisi[r.id] || null,
    ritirata: !!t.pairs[r.id]?.ritiroDalTurno,
  }));
}

// ---------- Abbinamenti ----------

// Calendario all'italiana con il metodo del cerchio.
export function calendarioItaliana(ids) {
  const lista = ids.slice();
  if (lista.length % 2 === 1) lista.push(GHOST);
  const n = lista.length;
  const giri = [];
  let rot = lista.slice(1);
  for (let r = 0; r < n - 1; r++) {
    const giro = [];
    const cerchio = [lista[0], ...rot];
    for (let i = 0; i < n / 2; i++) giro.push([cerchio[i], cerchio[n - 1 - i]]);
    giri.push(giro);
    rot = [rot[rot.length - 1], ...rot.slice(0, -1)];
  }
  return giri;
}

export function schemaMitchell(ids, turno) {
  const lista = ids.slice();
  if (lista.length % 2 === 1) lista.push(GHOST);
  const k = lista.length / 2;
  const fisse = lista.slice(0, k);
  const mobili = lista.slice(k);
  const tavoli = [];
  for (let tav = 0; tav < k; tav++) {
    const m = mobili[((tav - (turno - 1)) % k + k) % k];
    tavoli.push([fisse[tav], m]);
  }
  return tavoli;
}

function avversarioPrecedente(t, turno) {
  const r = t.rounds[turno - 1];
  const m = {};
  if (!r) return m;
  for (const tb of Object.values(r.tables)) { m[tb.a] = tb.b; m[tb.b] = tb.a; }
  return m;
}

function riposati(t, primaDel) {
  const s = new Set();
  for (const r of Object.values(t.rounds)) {
    if (r.n < primaDel) for (const id of Object.keys(r.byes)) s.add(id);
  }
  return s;
}

function accoppiaInOrdine(lista, vietati) {
  // Accoppia in ordine di classifica evitando le coppie vietate, con ricerca all'indietro.
  if (!lista.length) return [];
  const [primo, ...resto] = lista;
  for (let i = 0; i < resto.length; i++) {
    if (vietati && vietati[primo] === resto[i]) continue;
    const sotto = accoppiaInOrdine(resto.filter((_, k) => k !== i), vietati);
    if (sotto) return [[primo, resto[i]], ...sotto];
  }
  return null;
}

// Restituisce { tables: {1:{a,b}}, byes: {id: motivo}, avvisi: [] }
export function generaTurno(t, turno, opz = {}) {
  if (isElim(t)) return generaTurnoEliminazione(t, turno, opz);
  if (isClassifica(t)) return generaTurnoClassifica(t, turno);
  const sistema = t.config.sistema;
  const avvisi = [];
  const tables = {};
  const byes = {};
  const attive = new Set(coppieAttive(t, turno));
  let coppie = [];

  if (t.order.length === 2) {
    // Sfida tra due coppie: sempre lo stesso tavolo, qualunque sia il sistema scelto.
    const [x, y] = t.order;
    if (attive.has(x) && attive.has(y)) coppie.push([x, y]);
    else if (attive.has(x)) byes[x] = 'ritiro';
    else if (attive.has(y)) byes[y] = 'ritiro';
  } else if (sistema === 'italiana' || sistema === 'mitchell') {
    const schema = sistema === 'italiana'
      ? (calendarioItaliana(t.order)[turno - 1] || [])
      : schemaMitchell(t.order, turno);
    for (const [x, y] of schema) {
      const xa = x !== GHOST && attive.has(x);
      const ya = y !== GHOST && attive.has(y);
      if (xa && ya) coppie.push([x, y]);
      else if (xa) byes[x] = y === GHOST ? 'dispari' : 'ritiro';
      else if (ya) byes[y] = x === GHOST ? 'dispari' : 'ritiro';
    }
  } else {
    let ordine;
    if (turno === 1) ordine = t.order.filter((id) => attive.has(id));
    else ordine = classifica(t, turno - 1).map((r) => r.id).filter((id) => attive.has(id));
    if (ordine.length % 2 === 1) {
      let bye;
      if (turno === 1) bye = ordine[ordine.length - 1];
      else {
        const gia = riposati(t, turno);
        bye = [...ordine].reverse().find((id) => !gia.has(id));
        if (!bye) {
          bye = ordine[ordine.length - 1];
          avvisi.push('Tutte le coppie hanno già riposato: riposa di nuovo l\'ultima in classifica.');
        }
      }
      byes[bye] = 'dispari';
      ordine = ordine.filter((id) => id !== bye);
    }
    const ultimo = turno >= t.config.turni;
    const vietati = sistema === 'danese_mod' && turno > 1 && !ultimo ? avversarioPrecedente(t, turno) : null;
    let acc = accoppiaInOrdine(ordine, vietati);
    if (!acc) {
      acc = accoppiaInOrdine(ordine, null);
      avvisi.push('Non è stato possibile evitare un incontro del turno precedente.');
    }
    coppie = acc;
  }

  coppie.forEach(([a, b], i) => { tables[i + 1] = { a, b }; });
  return { tables, byes, avvisi };
}

// ---------- Azioni (restituiscono un nuovo stato) ----------

export function formaCoppieCasuali(presenti, bloccate = [], random = Math.random) {
  // bloccate: [[p1,p2], ...] già formate a mano.
  const usati = new Set(bloccate.flat());
  const liberi = mescola(presenti.filter((p) => !usati.has(p)), random);
  const nuove = [];
  for (let i = 0; i + 1 < liberi.length; i += 2) nuove.push([liberi[i], liberi[i + 1]]);
  const avanzati = liberi.length % 2 ? [liberi[liberi.length - 1]] : [];
  return { nuove, avanzati };
}

// Controlla che ogni giocatore sia in una sola coppia e che le coppie siano di due persone presenti.
// Con soloDoppioni, ignora i giocatori presenti ancora da abbinare.
export function verificaCoppie(coppie, presenti, soloDoppioni = false) {
  const visti = new Map();
  for (const [p1, p2] of coppie) {
    if (!p1 || !p2 || p1 === p2) return 'C\'è una coppia non valida.';
    for (const p of [p1, p2]) visti.set(p, (visti.get(p) || 0) + 1);
  }
  const doppi = [...visti.entries()].filter(([, n]) => n > 1).map(([p]) => p);
  if (doppi.length) return `${doppi.length === 1 ? 'Un giocatore è' : `${doppi.length} giocatori sono`} in più di una coppia.`;
  const pres = new Set(presenti);
  if ([...visti.keys()].some((p) => !pres.has(p))) return 'C\'è una coppia con un giocatore non presente.';
  if (!soloDoppioni && presenti.some((p) => !visti.has(p))) return 'Ci sono giocatori presenti senza coppia.';
  return null;
}

// Conferma le coppie: assegna le lettere e un ordine casuale (seme del torneo).
export function confermaCoppie(t, coppie) {
  const err = verificaCoppie(coppie, coppie.flat());
  if (err) throw new Error(err);
  const pairs = {};
  coppie.forEach(([p1, p2], i) => {
    const id = lettera(i);
    pairs[id] = { id, p1, p2 };
  });
  const order = mescola(Object.keys(pairs), rng(t.seed));
  return { ...t, pairs, order };
}

export function verificaAvvio(t) {
  const n = t.order.length;
  const errori = [];
  if (n < 2) errori.push('Servono almeno 2 coppie.');
  if (isElim(t)) {
    if (n % 2 === 1) errori.push('Per l\'eliminazione serve un numero pari di coppie.');
    return errori;
  }
  if (isClassifica(t)) {
    const max = maxTurniClassifica(n);
    if (t.config.turni < 1) errori.push('Serve almeno un turno.');
    if (n >= 2 && t.config.turni > max) errori.push(`Con ${n} coppie si possono fare al massimo ${max} turni senza che due coppie si incontrino di nuovo.`);
    return errori;
  }
  const max = maxTurni(t.config.sistema, n);
  if (t.config.turni < 1) errori.push('Serve almeno un turno.');
  if (t.config.turni > max) errori.push(`Con ${n} coppie e il sistema ${SISTEMI[t.config.sistema].nome} si possono fare al massimo ${max} turni.`);
  return errori;
}

// Giocatori presenti in più di una coppia (tra le coppie attive e nella bozza).
// Restituisce gli id dei giocatori doppi: deve essere sempre vuoto.
export function giocatoriDoppi(t) {
  const doppi = new Set();
  const controlla = (coppie) => {
    const visti = new Set();
    for (const c of coppie) for (const p of [c.p1, c.p2]) { if (!p) continue; if (visti.has(p)) doppi.add(p); visti.add(p); }
  };
  const attive = (t.order || []).filter((id) => t.pairs[id] && !t.pairs[id].ritiroDalTurno).map((id) => t.pairs[id]);
  controlla(attive.length ? attive : Object.values(t.pairs || {}));
  controlla(Object.values((t.draft && t.draft.coppie) || {}));
  return [...doppi];
}

export function avviaTorneo(t) {
  if (giocatoriDoppi(t).length) throw new Error('Un giocatore è in più di una coppia: correggi le coppie prima di avviare.');
  const errori = verificaAvvio(t);
  if (errori.length) throw new Error(errori.join(' '));
  if (isElim(t)) t = { ...t, config: { ...t.config, turni: turniEliminazione(t.order.length) } };
  const g = generaTurno(t, 1);
  return {
    ...t,
    status: 'running',
    rounds: { 1: { n: 1, tables: g.tables, byes: g.byes, results: {}, closed: false, avvisi: g.avvisi } },
  };
}

export function turnoCorrente(t) {
  const ns = Object.keys(t.rounds).map(Number);
  return ns.length ? Math.max(...ns) : 0;
}

export function risultatiMancanti(r) {
  return Object.keys(r.tables).filter((k) => !r.results[k]).length;
}

// opz.rivincita: nell'eliminazione, le due coppie con il posto già deciso giocano un'altra partita
// (si sommano i punti delle due partite tra loro). Senza, restano ferme.
export function chiudiTurno(t, opz = {}) {
  const n = turnoCorrente(t);
  const r = t.rounds[n];
  if (!r || r.closed) throw new Error('Nessun turno aperto.');
  if (risultatiMancanti(r)) throw new Error('Mancano dei risultati.');
  const rounds = { ...t.rounds, [n]: { ...r, closed: true } };
  let next = { ...t, rounds };
  if (n >= t.config.turni) return { ...next, status: 'finished' };
  const g = generaTurno(next, n + 1, opz);
  rounds[n + 1] = { n: n + 1, tables: g.tables, byes: g.byes, results: {}, closed: false, avvisi: g.avvisi, ...(g.fermi && Object.keys(g.fermi).length ? { fermi: g.fermi } : {}) };
  return next;
}

// Ritiro di una coppia a torneo iniziato: non gioca più dal turno indicato.
export function ritiraCoppia(t, id) {
  if (isElim(t) || isClassifica(t)) throw new Error('In questo formato non si può ritirare una coppia: si può sostituire un giocatore con una riserva.');
  const n = turnoCorrente(t);
  const r = t.rounds[n];
  const pairs = { ...t.pairs, [id]: { ...t.pairs[id], ritiroDalTurno: r && !r.closed ? n : n + 1 } };
  let out = { ...t, pairs };
  // Se il turno in corso è aperto e la coppia non ha ancora un risultato, si rigenera il turno
  // solo se nessun risultato è stato inserito; altrimenti l'avversario prende il riposo.
  if (r && !r.closed) {
    const nessunRisultato = Object.keys(r.results).length === 0;
    if (nessunRisultato && t.config.sistema.startsWith('danese')) {
      const g = generaTurno(out, n);
      out = { ...out, rounds: { ...out.rounds, [n]: { ...r, tables: g.tables, byes: g.byes, avvisi: g.avvisi } } };
    } else {
      const tables = {};
      const byes = { ...r.byes };
      let k = 1;
      const results = {};
      for (const [tav, tb] of Object.entries(r.tables)) {
        if (tb.a === id) byes[tb.b] = 'ritiro';
        else if (tb.b === id) byes[tb.a] = 'ritiro';
        else { tables[k] = tb; if (r.results[tav]) results[k] = r.results[tav]; k++; }
      }
      delete byes[id];
      out = { ...out, rounds: { ...out.rounds, [n]: { ...r, tables, byes, results } } };
    }
  }
  return out;
}

export function avvisoRiposiRitiro(t) {
  // Con coppie dispari dopo un ritiro, verifica se restano abbastanza coppie mai a riposo.
  const n = turnoCorrente(t);
  const restanti = t.config.turni - n;
  if (restanti <= 0) return null;
  const att = coppieAttive(t, n + 1);
  if (att.length % 2 === 0) return null;
  const gia = riposati(t, n + 1);
  const libere = att.filter((id) => !gia.has(id)).length;
  if (libere < restanti) return `Restano ${restanti} turni ma solo ${libere} coppie non hanno ancora riposato: qualcuna dovrà riposare due volte. Valuta di ridurre i turni.`;
  return null;
}

// ---------- Timer ----------

export function tempoResiduoMs(timer, now) {
  if (!timer || !timer.durataMs) return null;
  if (!timer.startedAt) return timer.durataMs;
  const pausa = (timer.pausedMs || 0) + (timer.pausedAt ? now - timer.pausedAt : 0);
  return timer.durataMs - (now - timer.startedAt - pausa);
}

// ================= Formato a eliminazione =================
// Ogni turno tutti giocano. Chi vince va avanti nel tabellone alto, chi perde continua a giocare
// per i posti più bassi (come nel calcio: semifinali, finale, finale per il 3° posto, ...).
// Vince la partita chi fa più punti in totale al tavolo; a pari punti si gioca una mano di
// spareggio e l'admin indica chi l'ha vinta. Se un gruppo resta dispari, si ripesca dal gruppo
// subito sotto la coppia con più punti fatti in tutto il torneo.

export const isElim = (t) => t && t.config && t.config.formato === 'eliminazione';
export const isClassifica = (t) => t && t.config && t.config.formato === 'classifica';
// Formati a tempo, con i punti segnati partita per partita al tavolo.
export const isTempo = (t) => isElim(t) || isClassifica(t);

export function turniEliminazione(n) {
  return n < 2 ? 0 : Math.ceil(Math.log2(n));
}

// 'a' o 'b' (chi ha vinto il tavolo) oppure null se manca il risultato o lo spareggio.
export function vincitore(res) {
  if (!res) return null;
  if (res.a > res.b) return 'a';
  if (res.b > res.a) return 'b';
  return res.spareggio === 'a' || res.spareggio === 'b' ? res.spareggio : null;
}

// Ordine dei gruppi: chi ha vinto (V) sta sopra chi ha perso (P), turno per turno.
const chiaveOrd = (k) => k.replace(/V/g, '0').replace(/P/g, '1');
const ordinaGruppi = (keys) => keys.slice().sort((x, y) => (chiaveOrd(x) < chiaveOrd(y) ? -1 : chiaveOrd(x) > chiaveOrd(y) ? 1 : 0));

function turniChiusiFino(t, finoAlTurno) {
  return Object.values(t.rounds).filter((r) => r.closed && (!finoAlTurno || r.n <= finoAlTurno)).sort((a, b) => a.n - b.n);
}

export function statisticheElim(t, finoAlTurno) {
  const s = {};
  for (const id of t.order) s[id] = { id, fatti: 0, subiti: 0, vinte: 0, perse: 0, partite: [] };
  for (const r of turniChiusiFino(t, finoAlTurno)) {
    for (const [tav, tb] of Object.entries(r.tables)) {
      const res = r.results[tav];
      if (!res) continue;
      const w = vincitore(res);
      for (const [me, av, mio, suo, lato] of [[tb.a, tb.b, res.a, res.b, 'a'], [tb.b, tb.a, res.b, res.a, 'b']]) {
        if (!s[me]) continue;
        s[me].fatti += mio; s[me].subiti += suo;
        if (w === lato) s[me].vinte++; else s[me].perse++;
        s[me].partite.push({ turno: r.n, avv: av, fatti: mio, subiti: suo, vinta: w === lato });
      }
    }
  }
  return s;
}

// Migliore per punti: punti fatti, poi differenza, poi sorteggio fisso con il seme del torneo.
function migliori(ids, st, seed) {
  return ids.slice().sort((x, y) => (st[y].fatti - st[x].fatti)
    || ((st[y].fatti - st[y].subiti) - (st[x].fatti - st[x].subiti))
    || (hashStr(`${seed}:${y}`) - hashStr(`${seed}:${x}`)));
}

// Gruppi del tabellone dopo i turni chiusi fino a finoAlTurno.
// Restituisce { gruppi: [[chiave, [ids]]], ripescate: { id: turno } }.
export function gruppiEliminazione(t, finoAlTurno) {
  const st = statisticheElim(t, finoAlTurno);
  const di = {};
  for (const id of t.order) di[id] = '';
  const ripescate = {};
  for (const r of turniChiusiFino(t, finoAlTurno)) {
    const nuovo = new Map();
    const metti = (k, id) => { if (!nuovo.has(k)) nuovo.set(k, []); nuovo.get(k).push(id); };
    for (const [tav, tb] of Object.entries(r.tables)) {
      if (tb.rivincita) continue; // la rivincita decide solo l'ordine tra le due coppie, non il gruppo
      const w = vincitore(r.results[tav]);
      const base = di[tb.a] ?? '';
      metti(base + 'V', w === 'b' ? tb.b : tb.a);
      metti(base + 'P', w === 'b' ? tb.a : tb.b);
    }
    for (const id of Object.keys(r.byes || {})) metti((di[id] ?? '') + 'V', id);
    // Ripescaggio: un gruppo dispari prende la migliore del gruppo subito sotto.
    // Dopo l'ultimo turno non serve: i gruppi danno solo le posizioni finali.
    const keys = ordinaGruppi([...nuovo.keys()]);
    // Coppie sole nel loro gruppo, appena giocate tra loro: il posto è già deciso.
    // Restano ferme solo se sono al massimo 2 (es. 6 coppie); se fossero di più si rigioca.
    let singole = 0;
    for (let i = 0; i < keys.length - 1; i++) if (nuovo.get(keys[i]).length === 1 && nuovo.get(keys[i + 1]).length === 1) { singole += 2; i++; }
    const fermaDecise = singole > 0 && singole <= 2;
    const altroTurno = r.n < (t.config.turni || 0);
    for (let i = 0; altroTurno && i < keys.length - 1; i++) {
      const g = nuovo.get(keys[i]);
      if (g.length % 2 === 0) continue;
      const sotto = nuovo.get(keys[i + 1]);
      if (!sotto.length) continue;
      // Due coppie sole che si sono appena giocate un posto: il posto è deciso, non si rigioca.
      if (fermaDecise && g.length === 1 && sotto.length === 1) continue;
      // Il ripescaggio si decide con i punti di quel momento: i turni dopo non lo cambiano.
      const best = migliori(sotto, statisticheElim(t, r.n), t.seed)[0];
      sotto.splice(sotto.indexOf(best), 1);
      g.push(best);
      ripescate[best] = r.n + 1;
    }
    for (const k of keys) for (const id of nuovo.get(k)) di[id] = k;
  }
  const mappa = new Map();
  for (const id of t.order) { if (!mappa.has(di[id])) mappa.set(di[id], []); mappa.get(di[id]).push(id); }
  const gruppi = ordinaGruppi([...mappa.keys()]).map((k) => [k, migliori(mappa.get(k), st, t.seed)]);
  return { gruppi, ripescate, st };
}

// Accoppia dentro un gruppo: prima contro ultima (1-4, 2-3), evitando chi si è già incontrato.
function accoppiaPiega(lista, giocate) {
  if (!lista.length) return [];
  const [primo, ...resto] = lista;
  for (let i = resto.length - 1; i >= 0; i--) {
    if (giocate && giocate.has(`${primo}|${resto[i]}`)) continue;
    const sotto = accoppiaPiega(resto.filter((_, k) => k !== i), giocate);
    if (sotto) return [[primo, resto[i]], ...sotto];
  }
  return null;
}

// Coppie che al turno dopo non giocherebbero perché hanno già il posto deciso.
export function fermiProssimoTurno(t) {
  if (!isElim(t)) return [];
  const n = turnoCorrente(t);
  const r = t.rounds[n];
  if (!r || r.closed || n >= t.config.turni) return [];
  const chiuso = { ...t, rounds: { ...t.rounds, [n]: { ...r, closed: true } } };
  return Object.keys(generaTurnoEliminazione(chiuso, n + 1).fermi);
}

function generaTurnoEliminazione(t, turno, opz = {}) {
  const tables = {};
  const fermi = {};
  const avvisi = [];
  let coppie = [];
  if (turno === 1) {
    const ord = mescola(t.order, rng(t.seed));
    for (let i = 0; i + 1 < ord.length; i += 2) coppie.push([ord[i], ord[i + 1], '']);
  } else {
    const giocate = new Set();
    for (const r of Object.values(t.rounds)) for (const tb of Object.values(r.tables)) { giocate.add(`${tb.a}|${tb.b}`); giocate.add(`${tb.b}|${tb.a}`); }
    const { gruppi } = gruppiEliminazione(t, turno - 1);
    for (const [k, ids] of gruppi) {
      // Una coppia sola nel suo gruppo ha già il suo posto finale: non gioca più.
      if (ids.length === 1) { fermi[ids[0]] = k; continue; }
      let acc = accoppiaPiega(ids, giocate);
      if (!acc) { acc = accoppiaPiega(ids, null); avvisi.push('Due coppie si incontrano di nuovo: non c\'era altro modo.'); }
      coppie.push(...acc.map(([a, b]) => [a, b, k]));
    }
  }
  coppie.forEach(([a, b, g], i) => { tables[i + 1] = { a, b, g }; });
  const ferme = Object.keys(fermi);
  if (opz.rivincita && ferme.length === 2) {
    const ord = ordinaGruppi(ferme.map((id) => fermi[id]));
    const [a, b] = ord.map((k) => ferme.find((id) => fermi[id] === k));
    tables[Object.keys(tables).length + 1] = { a, b, g: '', rivincita: true };
    return { tables, byes: {}, avvisi, fermi: {} };
  }
  return { tables, byes: {}, avvisi, fermi };
}

// Classifica del torneo a eliminazione: posizione nel tabellone, poi punti fatti.
export function classificaEliminazione(t, finoAlTurno) {
  const { gruppi, ripescate, st } = gruppiEliminazione(t, finoAlTurno);
  const out = [];
  for (const [k, ids] of gruppi) for (const id of ids) out.push({ ...st[id], gruppo: k, ripescata: ripescate[id] || null });
  // Rivincita tra due coppie dal posto già deciso: conta la somma dei punti delle partite tra loro.
  for (const r of turniChiusiFino(t, finoAlTurno)) {
    for (const tb of Object.values(r.tables)) {
      if (!tb.rivincita) continue;
      const ia = out.findIndex((x) => x.id === tb.a);
      const ib = out.findIndex((x) => x.id === tb.b);
      if (ia < 0 || ib < 0) continue;
      const tot = { [tb.a]: 0, [tb.b]: 0 };
      for (const r2 of turniChiusiFino(t, finoAlTurno)) for (const [k2, t2] of Object.entries(r2.tables)) {
        const res = r2.results[k2];
        if (!res || !((t2.a === tb.a && t2.b === tb.b) || (t2.a === tb.b && t2.b === tb.a))) continue;
        tot[t2.a] += res.a; tot[t2.b] += res.b;
      }
      const [sopra, sotto] = ia < ib ? [ia, ib] : [ib, ia];
      if (tot[out[sotto].id] > tot[out[sopra].id]) [out[sopra], out[sotto]] = [out[sotto], out[sopra]];
      out[sopra] = { ...out[sopra], rivincita: tot };
      out[sotto] = { ...out[sotto], rivincita: tot };
    }
  }
  return out.map((r, i) => ({ ...r, pos: i + 1, diff: r.fatti - r.subiti }));
}

// Nome di un tavolo: "Semifinale", "Finale 1° e 2° posto", "Per il 5°-8° posto", ...
export function etichettaTavolo(t, turno, tav) {
  const r = t.rounds[turno];
  if (!isElim(t) || !r || !r.tables[tav]) return '';
  if (r.tables[tav].rivincita) {
    const cl = classificaEliminazione(t, turno - 1);
    const p = Math.min(...[r.tables[tav].a, r.tables[tav].b].map((id) => cl.find((x) => x.id === id)?.pos || 99));
    return `Rivincita per il ${p}° e ${p + 1}° posto`;
  }
  const g = r.tables[tav].g || '';
  const conta = {};
  for (const tb of Object.values(r.tables)) if (!tb.rivincita) conta[tb.g || ''] = (conta[tb.g || ''] || 0) + 2;
  let pos = 1;
  for (const k of ordinaGruppi(Object.keys(conta))) { if (k === g) break; pos += conta[k]; }
  const n = conta[g];
  const ultimo = turno >= t.config.turni;
  if (n === 2 && ultimo) return pos === 1 ? 'Finale 1° e 2° posto' : `Finale ${pos}° e ${pos + 1}° posto`;
  if (pos === 1 && !g.includes('P')) {
    if (turno === 1) return n === 2 ? 'Finale' : 'Primo turno';
    if (n === 4) return 'Semifinale';
    if (n === 8) return 'Quarti di finale';
  }
  if (turno === 1) return 'Primo turno';
  return `Per il ${pos}°-${pos + n - 1}° posto`;
}

// Tabellone ad albero del torneo a eliminazione, per la scheda Classifica.
// { primo: [partite], sezioni: [{ titolo, da, a, blocchi: [{ n, partite } | { n, futuro: [{ etichetta, testo }] }] }] }
export function tabellone(t) {
  if (!isElim(t)) return null;
  const R = t.config.turni || turniEliminazione(t.order.length);
  const N = t.order.length;
  const turni = Object.values(t.rounds).sort((a, b) => a.n - b.n);
  const partite = (r) => Object.entries(r.tables).sort((a, b) => a[0] - b[0]).map(([k, tb]) => ({
    tav: k, g: tb.g || '', etichetta: etichettaTavolo(t, r.n, k), a: tb.a, b: tb.b,
    res: r.results[k] || null, w: vincitore(r.results[k]), chiuso: !!r.closed,
  }));
  const ultimo = turni[turni.length - 1];
  // Segnaposto del turno dopo l'ultimo creato: per ogni gruppo, vincenti e perdenti.
  const prossimo = {};
  if (ultimo && ultimo.n < R) {
    const ps = partite(ultimo);
    const gruppi = [];
    for (const p of ps) { let g = gruppi.find((x) => x.g === p.g); if (!g) { g = { g: p.g, etichetta: p.etichetta, n: 0 }; gruppi.push(g); } g.n += 2; }
    let pos = 1;
    for (const g of gruppi) {
      const meta = g.n / 2;
      for (const [suff, chi, da] of [['V', 'le vincenti', pos], ['P', 'le perdenti', pos + meta]]) {
        const lato = (g.g + suff)[0];
        const finale = ultimo.n + 1 === R && meta === 2;
        const etichetta = finale ? `Finale ${da}° e ${da + 1}° posto` : da === 1 && meta === 4 ? 'Semifinali' : `Per il ${da}°-${da + meta - 1}° posto`;
        (prossimo[lato] = prossimo[lato] || []).push({ etichetta, testo: `${chi} di "${g.etichetta}"` });
      }
      pos += g.n;
    }
  }
  const sezioni = [];
  for (const lato of ['V', 'P']) {
    const da = lato === 'V' ? 1 : N / 2 + 1;
    const a = lato === 'V' ? N / 2 : N;
    const blocchi = [];
    for (const r of turni.slice(1)) {
      const ps = partite(r).filter((p) => p.g.startsWith(lato));
      if (ps.length) blocchi.push({ n: r.n, partite: ps });
    }
    if (ultimo && ultimo.n < R) {
      const sp = ultimo.n === 1 ? (prossimo[lato] || []) : (prossimo[lato] || []);
      if (sp.length) blocchi.push({ n: ultimo.n + 1, futuro: sp });
      for (let n = ultimo.n + 2; n <= R; n++) blocchi.push({ n, futuro: [{ etichetta: n === R ? 'Finali' : `Turno ${n}`, testo: 'si decidono dopo il turno precedente' }] });
    }
    sezioni.push({ titolo: `${da}°-${a}° posto`, da, a, blocchi });
  }
  return { primo: turni[0] ? partite(turni[0]) : [], sezioni, R };
}


// ---------- Formato "per classifica" ----------
// Tutti giocano ogni turno (con coppie dispari una sola riposa, sempre diversa). Primo turno a
// sorte, poi si gioca per classifica: 1ª contro 2ª, 3ª contro 4ª, ... senza mai rigiocare con la
// stessa coppia. Classifica a scelta: per punti (media punti a partita) o per partite vinte.
// Si usa la media a partita, non il totale, così chi ha riposato non è penalizzato:
// senza riposi la media dà lo stesso ordine del totale.

export function maxTurniClassifica(n) {
  if (n < 2) return 0;
  if (n === 2) return 20; // sfida: sempre le stesse due coppie
  return n % 2 ? n : n - 1;
}

export function classificaPerTurni(t, finoAlTurno) {
  const st = statisticheElim(t, finoAlTurno);
  const riposi = {};
  for (const r of turniChiusiFino(t, finoAlTurno)) for (const id of Object.keys(r.byes || {})) riposi[id] = (riposi[id] || 0) + 1;
  const righe = t.order.map((id) => {
    const r = st[id];
    const giocate = r.vinte + r.perse;
    return { ...r, giocate, riposi: riposi[id] || 0, media: giocate ? r.fatti / giocate : 0, quota: giocate ? r.vinte / giocate : 0, diff: r.fatti - r.subiti };
  });
  const perVinte = t.config.criterio !== 'punti';
  const h = (id) => hashStr(`${t.seed}:${id}`);
  righe.sort((x, y) => (perVinte ? (y.quota - x.quota) || (y.media - x.media) : (y.media - x.media) || (y.quota - x.quota))
    || (y.diff - x.diff) || (h(y.id) - h(x.id)));
  return righe.map((r, i) => ({ ...r, pos: i + 1 }));
}

// Accoppiamenti in ordine di classifica: ognuna con la più vicina che non ha ancora incontrato.
// Genera le soluzioni dalla più "vicina" in giù, così si può scartare quella che porterebbe
// a una rivincita nei turni successivi.
function* accoppiamentiVicini(lista, giocate) {
  if (!lista.length) { yield []; return; }
  const [primo, ...resto] = lista;
  for (let i = 0; i < resto.length; i++) {
    if (giocate && giocate.has(`${primo}|${resto[i]}`)) continue;
    for (const sotto of accoppiamentiVicini(resto.filter((_, k) => k !== i), giocate)) yield [[primo, resto[i]], ...sotto];
  }
}

// C'è un modo di giocare i turni che restano senza rivincite (e con al massimo un riposo a testa)?
function turniPossibili(ids, giocate, riposati, restanti, budget) {
  if (restanti <= 0) return true;
  if (budget.n-- <= 0) return true; // ricerca troppo lunga: si accetta
  const candidati = ids.length % 2 ? ids.filter((id) => !riposati.has(id)) : [null];
  for (const bye of candidati) {
    if (ids.length % 2 && bye == null) continue;
    const gioca = bye ? ids.filter((id) => id !== bye) : ids;
    for (const acc of accoppiamentiVicini(gioca, giocate)) {
      const g2 = new Set(giocate);
      for (const [a, b] of acc) { g2.add(`${a}|${b}`); g2.add(`${b}|${a}`); }
      const r2 = bye ? new Set([...riposati, bye]) : riposati;
      if (turniPossibili(ids, g2, r2, restanti - 1, budget)) return true;
      if (budget.n <= 0) return true;
    }
  }
  return false;
}

function generaTurnoClassifica(t, turno) {
  const avvisi = [];
  const ord = turno === 1 ? mescola(t.order, rng(t.seed)) : classificaPerTurni(t, turno - 1).map((r) => r.id);
  const giocate = new Set();
  const riposi = {};
  for (const r of Object.values(t.rounds)) {
    if (r.n >= turno) continue;
    for (const tb of Object.values(r.tables)) { giocate.add(`${tb.a}|${tb.b}`); giocate.add(`${tb.b}|${tb.a}`); }
    for (const id of Object.keys(r.byes || {})) riposi[id] = (riposi[id] || 0) + 1;
  }
  const restanti = (t.config.turni || turno) - turno;
  // Con coppie dispari riposa la più in basso in classifica tra chi ha riposato meno volte.
  let byeCandidati = [null];
  if (ord.length % 2 === 1) {
    const minimo = Math.min(...ord.map((id) => riposi[id] || 0));
    byeCandidati = ord.slice().reverse().filter((id) => (riposi[id] || 0) === minimo);
  }
  const budget = { n: 20000 };
  let scelta = null;
  let ripiego = null;
  for (const bye of byeCandidati) {
    const gioca = bye ? ord.filter((id) => id !== bye) : ord;
    for (const acc of accoppiamentiVicini(gioca, ord.length > 2 ? giocate : null)) {
      if (!ripiego) ripiego = { bye, acc };
      const g2 = new Set(giocate);
      for (const [a, b] of acc) { g2.add(`${a}|${b}`); g2.add(`${b}|${a}`); }
      const riposati = new Set(Object.keys(riposi));
      if (bye) riposati.add(bye);
      if (ord.length <= 2 || turniPossibili(ord, g2, riposati, restanti, budget)) { scelta = { bye, acc }; break; }
      if (budget.n <= 0) { scelta = { bye, acc }; break; }
    }
    if (scelta) break;
  }
  if (!scelta) scelta = ripiego;
  if (!scelta) {
    const bye = byeCandidati[0];
    const gioca = bye ? ord.filter((id) => id !== bye) : ord;
    scelta = { bye, acc: accoppamentoQualsiasi(gioca) };
    avvisi.push('Due coppie si incontrano di nuovo: non c\'era altro modo.');
  }
  const tables = {};
  scelta.acc.forEach(([a, b], i) => { tables[i + 1] = { a, b }; });
  return { tables, byes: scelta.bye ? { [scelta.bye]: 'dispari' } : {}, avvisi };
}

function accoppamentoQualsiasi(ids) {
  const out = [];
  for (let i = 0; i + 1 < ids.length; i += 2) out.push([ids[i], ids[i + 1]]);
  return out;
}
