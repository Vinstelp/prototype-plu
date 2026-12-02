// Obligations de programme : logements sociaux (règlement lu en entier, statut de la commune au titre de la loi SRU)
// Le règlement de zone ne dit pas tout : la part de logements sociaux est souvent dans les dispositions générales,
// valable pour toutes les zones, avec un seuil (« à partir de 10 logements », « au-delà de 800 m² de surface de plancher »).

const MOTS = /logements?\s+(?:locatifs?\s+)?sociaux|mixit[ée]\s+sociale|L\.?\s?151-15|bail r[ée]el solidaire|accession sociale|logements? aid[ée]s?|logements? conventionn[ée]s?/i;
const SIGLES = /\b(?:PLAI|PLUS|PLS|BRS)\b/; // sigles en capitales seulement (« plus de 5 places » n'en est pas un)
const num = s => parseFloat(String(s).replace(',', '.'));

// Phrases du règlement qui imposent une part sociale, avec le taux, le seuil et la page
export function socialDansReglement(pages, zone, plage) {
  const trouves = [];
  (pages || []).forEach((t0, i) => {
    const t = t0.replace(/[’‘`]/g, "'");
    if (!(MOTS.test(t) || SIGLES.test(t)) || /sommaire|table des mati[eè]res/i.test(t.slice(0, 400))) return;
    const hits = [...t.matchAll(new RegExp(MOTS.source, 'gi')), ...t.matchAll(new RegExp(SIGLES.source, 'g'))].sort((a, b) => a.index - b.index);
    let apres = -1;
    for (const m of hits) {
      if (m.index < apres) continue;
      const deb = Math.max(t.lastIndexOf('.', m.index - 1) + 1, m.index - 350), fin = Math.min(t.length, (t.indexOf('.', m.index + m[0].length) + 1 || t.length), m.index + 450);
      const phrase = t.slice(deb, fin).replace(/\s+/g, ' ').trim();
      apres = fin;
      const pct = /(\d{2}(?:[,.]\d)?)\s?%/.exec(phrase);
      if (!pct && !/au moins|minimum|doit|doivent|imposé|obligat|comporter|affect/i.test(phrase)) continue;
      const sl = /(?:à partir de|au-delà de|de plus de|supérieur(?:e|s)? (?:ou égale?s? )?à|d'au moins|comprenant au moins|égal ou supérieur à|dès)\s(\d{1,3})\s?logements/i.exec(phrase) || /(\d{1,3})\s?logements\s(?:ou plus|et plus|minimum)/i.exec(phrase);
      const seuilLog = sl && !/^\d{2}(?:[,.]\d)?\s?%/.test(sl[1]) ? sl : null;
      const seuilM2 = /(\d[\d\s.]{1,6})\s?m[²2]\s?(?:de\s)?(?:surface de plancher|SDP|SP)/i.exec(phrase);
      const urbaine = /^U/i.test(zone || ''), aU = /^\d?AU/i.test(zone || '');
      const toutes = /toutes les zones(?! urbaines| U\b| à urbaniser| AU\b)|l'ensemble des zones(?! urbaines| U\b| à urbaniser| AU\b)|ensemble du territoire/i.test(phrase)
        || (urbaine && /(?:toutes les|l'ensemble des) zones (?:urbaines|U)\b/i.test(phrase)) || (aU && /(?:toutes les|l'ensemble des) zones (?:à urbaniser|AU)\b/i.test(phrase));
      trouves.push({
        page: i + 1, phrase: phrase.slice(0, 600),
        pct: pct ? num(pct[1]) : null,
        seuilLogements: seuilLog ? +seuilLog[1] : null,
        seuilM2: seuilM2 ? +seuilM2[1].replace(/[\s.]/g, '') : null,
        dansZone: !!plage && i + 1 >= plage.debut && i + 1 <= plage.fin,
        zoneCitee: zone && new RegExp(`(?:zones?|secteurs?)\\s[^.]{0,60}\\b${zone.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`).test(phrase),
        toutes,
      });
    }
  });
  // un même passage peut être repéré plusieurs fois : on garde une phrase par page et par taux
  const vus = new Set();
  const uniques = trouves.filter(x => { const k = `${x.page}|${x.pct}|${x.seuilLogements}`; if (vus.has(k)) return false; vus.add(k); return true; });
  // le plus probable pour ce terrain : la zone citée, puis une règle générale, avec un taux
  const rang = x => (x.dansZone ? 5 : 0) + (x.zoneCitee ? 4 : 0) + (x.toutes ? 2 : 0) + (x.pct ? 2 : 0) + (x.seuilLogements || x.seuilM2 ? 1 : 0);
  uniques.sort((a, b) => rang(b) - rang(a));
  return { passages: uniques.slice(0, 6), retenu: uniques.find(x => x.pct && x.pct >= 10 && x.pct <= 100 && (x.dansZone || x.zoneCitee || x.toutes)) || null };
}

// Commune soumise à l'article 55 de la loi SRU (art. L.302-5 du code de la construction et de l'habitation) :
// au moins 3 500 habitants (1 500 en Île-de-France), dans une agglomération ou une intercommunalité de plus de
// 50 000 habitants comptant une commune de plus de 15 000 habitants. On teste l'intercommunalité (geo.api.gouv.fr) ;
// l'agglomération au sens de l'INSEE peut aussi rendre la commune soumise : le résultat « non » reste à confirmer.
export async function statutSRU(insee, dep) {
  const g = async u => { const r = await fetch('https://geo.api.gouv.fr' + u); if (!r.ok) throw new Error(`geo.api ${r.status}`); return r.json(); };
  const c = await g(`/communes/${insee}?fields=nom,population,codeEpci`);
  const idf = ['75', '77', '78', '91', '92', '93', '94', '95'].includes(dep);
  const seuil = idf ? 1500 : 3500;
  let e = null, max = null;
  if (c.codeEpci) {
    try {
      e = await g(`/epcis/${c.codeEpci}?fields=nom,population`);
      const cs = await g(`/epcis/${c.codeEpci}/communes?fields=nom,population`);
      max = cs.sort((a, b) => (b.population || 0) - (a.population || 0))[0] || null;
    } catch {}
  }
  const assezGrande = (c.population || 0) >= seuil;
  const epciOk = e && e.population > 50000 && max && max.population > 15000;
  return {
    commune: c.nom, population: c.population, seuil, idf,
    epci: e?.nom || null, populationEpci: e?.population || null, plusGrande: max ? { nom: max.nom, population: max.population } : null,
    soumise: assezGrande && epciOk ? 'probable' : !assezGrande ? 'non' : 'à vérifier',
    source: `https://geo.api.gouv.fr/communes/${insee}?fields=nom,population,codeEpci`,
  };
}

// Taille et typologie des logements (art. L.151-14 du code de l'urbanisme) : « 30 % de T3 et plus »,
// « surface minimale de 30 m² par logement ». Elles changent le nombre de logements et donc le bilan.
const MOTS_TYPO = /taille minimale des logements|L\.?\s?151-14|logements? de type T\s?[1-6]|\bT[3-6]\s?(?:et plus|ou plus)|typologie des logements|surface (?:de plancher |habitable )?minimale (?:de \d{2,3}\s?m[²2] )?par logement|proportion de (?:grands )?logements/i;
export function typologieDansReglement(pages, zone, plage) {
  const out = [];
  (pages || []).forEach((t0, i) => {
    const t = t0.replace(/[’‘`]/g, "'");
    if (!MOTS_TYPO.test(t) || /sommaire|table des mati[eè]res/i.test(t.slice(0, 400))) return;
    let apres = -1;
    for (const m of t.matchAll(new RegExp(MOTS_TYPO.source, 'gi'))) {
      if (m.index < apres) continue;
      const deb = Math.max(t.lastIndexOf('.', m.index - 1) + 1, m.index - 300), fin = Math.min(t.length, (t.indexOf('.', m.index + m[0].length) + 1 || t.length), m.index + 400);
      apres = fin;
      const phrase = t.slice(deb, fin).replace(/\s+/g, ' ').trim();
      if (!/\d/.test(phrase) || !/doit|doivent|devront|minimum|au moins|imposé|interdit|comporter|minimale/i.test(phrase)) continue;
      const urbaine = /^U/i.test(zone || ''), aU = /^\d?AU/i.test(zone || '');
      out.push({ page: i + 1, phrase: phrase.slice(0, 500), dansZone: !!plage && i + 1 >= plage.debut && i + 1 <= plage.fin,
        toutes: /toutes les zones(?! urbaines| U\b| à urbaniser| AU\b)|ensemble du territoire/i.test(phrase) || (urbaine && /toutes les zones (?:urbaines|U)\b/i.test(phrase)) || (aU && /toutes les zones (?:à urbaniser|AU)\b/i.test(phrase)) });
    }
  });
  const vus = new Set();
  return out.filter(x => { const k = x.phrase.slice(0, 80); if (vus.has(k)) return false; vus.add(k); return true; }).slice(0, 5);
}
