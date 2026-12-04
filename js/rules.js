// Lecture des règles chiffrées du règlement de zone.
// 1. On télécharge le PDF du règlement (Géoportail de l'Urbanisme) et on en extrait le texte avec pdf.js.
// 2. On isole les pages qui parlent de la zone de la parcelle.
// 3. Avec une clé Claude : extraction structurée, chaque valeur citée avec son article et sa page.
//    Sans clé : recherche de motifs dans le texte (moins fiable), valeurs par défaut sinon.
// Toutes les valeurs restent modifiables à la main dans l'onglet Règles.

const PDFJS = 'https://unpkg.com/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER = 'https://unpkg.com/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';
const SDK = 'https://esm.sh/@anthropic-ai/sdk@1.13.0';
export const MODEL = 'claude-opus-5-5';

export const DEFAULT_RULES = {
  hauteur: 12, hauteurSource: 'Valeur par défaut (à vérifier dans le règlement)',
  ces: 50, cesSource: 'Valeur par défaut',
  reculVoie: 5, reculVoieSource: 'Valeur par défaut',
  reculLimites: 4, reculLimitesSource: 'Valeur par défaut',
  prospectRatio: 0.5, entreBatimentsMin: 4, entreBatimentsSource: 'Valeur par défaut (L ≥ H/2, minimum 4 m)',
  pleineTerre: 20, pleineTerreSource: 'Valeur par défaut',
  stationnement: 1, stationnementSource: 'Valeur par défaut (1 place par logement)',
  reculCoursEau: 10, reculCoursEauSource: 'Valeur par défaut (berges)',
  logementSocial: 0, logementSocialSource: 'Valeur par défaut (aucune obligation retenue)',
  prospectVoie: 0, prospectVoieAjout: 0, prospectVoieSource: "Pas de règle de prospect sur rue retenue (0 = sans)",
  reculCimetiere: 0, reculCimetiereSource: 'Pas de règle particulière retenue',
  epaisseur: 13,
  origine: 'defaut', notes: [],
};

// Valeurs du RNU (communes sans PLU) : règles nationales du Code de l'urbanisme
export const RNU_RULES = {
  ...DEFAULT_RULES,
  hauteurSource: 'RNU : hauteur en harmonie avec les constructions voisines (R111-27), 12 m retenus par défaut',
  ces: 0, cesSource: "RNU : pas d'emprise maximale",
  reculLimites: 3, reculLimitesSource: 'RNU art. R111-17 : L ≥ H/2, minimum 3 m',
  reculVoie: 0, reculVoieSource: 'RNU art. R111-16 (prospect sur voie)',
  origine: 'rnu',
};

// RNU (et cartes communales, qui renvoient au RNU) : règles déduites des articles R111-16, R111-17 et R111-28
// et de la hauteur moyenne des bâtiments voisins (BD TOPO)
export function rnuRules(existant, cc, dens, aire) {
  const hs = (existant?.autour || []).map(f => f.properties.hauteur).filter(h => h >= 2.5 && h <= 40);
  const moy = hs.length ? hs.reduce((a, b) => a + b, 0) / hs.length : null;
  const H = moy ? Math.min(15, Math.max(7, Math.round(moy * 2) / 2)) : 9;
  return {
    ...DEFAULT_RULES,
    hauteur: H,
    hauteurSource: `RNU art. R111-28 : pas plus haut que la moyenne des constructions voisines${moy ? ` (BD TOPO : ${hs.length} bâtiments autour, ${moy.toFixed(1).replace('.', ',')} m en moyenne${moy < 7 ? ' ; 7 m retenus au minimum, soit une maison R+1' : ''})` : ' (pas de voisin mesuré, 9 m retenus)'} : hauteur à justifier`,
    ces: 0, cesSource: "RNU : pas d'emprise maximale",
    // R111-17 : on peut bâtir sur la limite séparative. Dans un village serré (bâti mitoyen autour), c'est la règle de fait.
    // Sur un grand terrain (plus de 1 500 m²), on ne suppose pas la mitoyenneté : on garde la règle de distance.
    ...(dens && dens.n50 >= 8 && !(aire > 1500)
      ? { reculLimites: 0, reculLimitesSource: `RNU art. R111-17 : construction sur la limite séparative admise ; village dense (${dens.n50} bâtiments à moins de 50 m, BD TOPO), implantation en mitoyenneté retenue. Sinon D ≥ max(3 m, H/2)` }
      : { reculLimites: Math.max(3, H / 2), reculLimitesSource: `RNU art. R111-17 : D ≥ max(3 m, H/2), soit ${Math.max(3, H / 2)} m, ou construction sur la limite (non retenue ici, ${aire > 1500 && dens?.n50 >= 8 ? `grand terrain de ${Math.round(aire)} m² : la mitoyenneté reste possible sur les côtés déjà bâtis` : 'bâti peu dense'})` }),
    reculVoie: 0, reculVoieSource: "RNU art. R111-16 : pas de recul imposé, mais la hauteur ne dépasse pas la distance à l'alignement opposé",
    prospectVoie: 1, prospectVoieAjout: 0, prospectVoieSource: "RNU art. R111-16 : H ≤ L (distance à l'alignement opposé)",
    pleineTerre: 0, pleineTerreSource: 'RNU : pas de minimum',
    notes: [
      cc ? 'Carte communale : seuls les secteurs constructibles accueillent des constructions nouvelles ; le reste du droit applicable est le RNU.' : 'Commune au RNU : constructibilité limitée aux parties actuellement urbanisées (L111-3).',
      'R111-2 : projet refusé s\'il expose à un risque (ruissellement, inondation).',
      'R111-5 : desserte et accès sûrs (visibilité, sécurité).',
      'R111-27 : aspect et insertion dans le paysage.',
    ],
    origine: cc ? 'cc' : 'rnu',
  };
}

// Tissu urbain dense (centre-ville, faubourg) : sans règle lue, on ne peut pas garder les reculs de banlieue.
// Valeurs types : alignement sur rue, mitoyenneté, emprise libre, hauteur des voisins.
export function estUrbainDense(zone, existant, parcelArea) {
  const z = zone?.properties || {};
  if (z.typezone && z.typezone !== 'U') return false;
  const hs = (existant?.autour || []).map(f => f.properties.hauteur).filter(h => h >= 2.5 && h <= 60);
  const moy = hs.length ? hs.reduce((a, b) => a + b, 0) / hs.length : 0;
  const couvert = existant?.emprise && parcelArea ? existant.emprise / parcelArea : 0;
  const lib = `${z.libelle || ''}`, long = `${z.libelong || ''}`;
  const libDense = /^U(A|B|C|M|V|S|G|CM|CV|P)/i.test(lib) || /centre|centralit|ancien|historique|dense|faubourg|continu|mixte/i.test(long);
  return (moy >= 10) || (couvert >= 0.5 && moy >= 7) || (libDense && moy >= 8) || z.typezone === 'U' && /secteur sauvegard|PSMV|patrimonial/i.test(long);
}
export function urbainRules(rules, existant) {
  const hs = (existant?.autour || []).map(f => f.properties.hauteur).filter(h => h >= 2.5 && h <= 60).sort((a, b) => a - b);
  const med = hs.length ? hs[Math.floor(hs.length / 2)] : null;
  const H = med ? Math.min(30, Math.max(9, Math.round(med))) : 15;
  const r = { ...rules };
  const def = k => /^Valeur par défaut|à remplacer/.test(r[k + 'Source'] || '') || /défaut/.test(r[k + 'Source'] || '') && !/Lu |Article|p\. \d/.test(r[k + 'Source'] || '');
  const tag = ' (tissu urbain dense, valeur type à vérifier dans le règlement)';
  // Lecture par mots-clés incohérente avec un tissu dense (recul de banlieue, hauteur bien sous les voisins) : écartée
  const motif = k => /^Lu par mots-clés/.test(r[k + 'Source'] || '');
  const ecarte = (k, v, pourquoi) => { r[k + 'Source'] = `Écarté (${pourquoi}) : ${r[k + 'Source'].slice(0, 140)} — valeur type retenue`; r[k] = v; };
  if (motif('reculVoie') && r.reculVoie >= 4) ecarte('reculVoie', 0, `recul de ${r.reculVoie} m lu par mots-clés, peu probable en ordre continu`);
  if (motif('hauteur') && med && r.hauteur < 0.6 * med) ecarte('hauteur', H, `${r.hauteur} m lus par mots-clés, bien sous les ${Math.round(med)} m des voisins`);
  if (def('hauteur')) { r.hauteur = H; r.hauteurSource = `Hauteur des immeubles voisins : ${med ? `médiane ${String(Math.round(med * 10) / 10).replace('.', ',')} m sur ${hs.length} bâtiments (BD TOPO)` : 'non mesurée, 15 m retenus'}${tag}`; }
  if (def('ces')) { r.ces = 0; r.cesSource = `Emprise non limitée${tag}`; }
  if (def('reculVoie')) { r.reculVoie = 0; r.reculVoieSource = `À l'alignement de la rue${tag}`; }
  if (def('reculLimites')) { r.reculLimites = 0; r.reculLimitesSource = `Sur les limites latérales (mitoyenneté)${tag}`; }
  if (def('stationnement')) { r.stationnement = 0.5; r.stationnementSource = `0,5 place par logement${tag}`; }
  if (def('pleineTerre')) { r.pleineTerre = 10; r.pleineTerreSource = `10 %${tag}`; }
  r.urbain = true;
  return r;
}

// Règles dessinées sur le plan (Géoportail) : emprise par polygone (100, 50, 0 %), hauteur par secteur (« NR/22 », « 7.00 »)
// Elles priment sur une valeur par défaut, une valeur type ou une lecture par mots-clés.
export function reglesGraphiques(rules, prescriptions, parcel) {
  const r = { ...rules };
  const faible = k => !r[k + 'Source'] || /défaut|valeur type|à remplacer|^Lu par mots-clés|^Écarté|tissu urbain dense/i.test(r[k + 'Source']);
  const A = turf.area(parcel);
  const inter = f => { try { const i = turf.intersect(turf.featureCollection([turf.feature(parcel.geometry), f])); return i ? turf.area(i) : 0; } catch { return 0; } };
  const lib = p => `${p.properties.libelle || ''}`;
  const surf = (prescriptions || []).filter(p => p.geometry && /Polygon/.test(p.geometry.type));
  // Emprise
  const emp = surf.map(p => ({ p, pct: /emprise(?:\s+constructible)?\s*:?\s*(\d{1,3})\s*%?/i.exec(lib(p))?.[1] })).filter(x => x.pct != null && +x.pct <= 100 && !/coefficient|biotope|pleine terre/i.test(lib(x.p)));
  if (emp.length && faible('ces')) {
    let tot = 0, couvert = 0; const parts = [];
    for (const { p, pct } of emp) { const a = inter(p); if (a < 1) continue; tot += a * +pct / 100; couvert += a; parts.push(`${Math.round(a)} m² à ${pct} %`); }
    if (couvert > 0.5 * A) {
      r.ces = Math.round(100 * tot / A);
      r.cesSource = `Plan de zonage (Géoportail) : emprise fixée par polygones sur la parcelle (${parts.join(', ')}), soit ${r.ces} % en moyenne`;
      if (r.urbain && /tissu urbain dense/.test(rules.cesSource || '')) r.cesSource += ' (remplace la valeur type)';
      r.empriseGraphique = emp.filter(x => +x.pct === 0).map(x => x.p);
      // Emprise 100 % dessinée : le plan veut un bâti d'une limite à l'autre sur cette partie
      const plein = emp.filter(x => +x.pct === 100).reduce((t, x) => t + inter(x.p), 0);
      if (plein > 0.3 * A) {
        for (const k of ['reculLimites', 'reculVoie']) if (faible(k) && r[k] > 0) { r[k] = 0; r[k + 'Source'] = `Plan de zonage : emprise constructible 100 % sur ${Math.round(plein)} m², donc bâti en continu (valeur ${rules[k]} m écartée)`; }
      }
    }
  }
  // Hauteur : « Hauteur façade / hauteur absolue : NR/22 », « Périmètre d'application de la hauteur de façade » (txt 7.00)
  const hts = surf.filter(p => /hauteur/i.test(lib(p)) && !/biotope/i.test(lib(p))).map(p => {
    const t = `${p.properties.txt || ''}`;
    const fa = /^\s*(NR|\d{1,2}(?:[.,]\d+)?)\s*\/\s*(NR|\d{1,2}(?:[.,]\d+)?)\s*$/i.exec(t);
    let v = null, quoi = 'hauteur';
    if (fa) { v = fa[2] !== 'NR' ? +fa[2].replace(',', '.') : fa[1] !== 'NR' ? +fa[1].replace(',', '.') : null; quoi = fa[2] !== 'NR' ? 'hauteur absolue' : 'hauteur de façade'; }
    else if (/^\s*\d{1,2}(?:[.,]\d+)?\s*m?\s*$/.test(t)) { v = +t.replace(/[^\d.,]/g, '').replace(',', '.'); quoi = /fa[çc]ade/i.test(lib(p)) ? 'hauteur de façade' : 'hauteur'; }
    else { const m = /(\d{1,2}(?:[.,]\d+)?)\s?m\b/.exec(lib(p)); if (m) v = +m[1].replace(',', '.'); }
    return { p, v, quoi, a: inter(p) };
  }).filter(x => x.v >= 3 && x.v <= 60 && x.a > 0.3 * A).sort((a, b) => b.a - a.a);
  if (hts.length && faible('hauteur')) {
    const h = hts[0];
    // une hauteur de façade laisse en général un étage de comble ou d'attique au-dessus
    r.hauteur = h.quoi === 'hauteur de façade' ? h.v + 3 : h.v;
    r.hauteurSource = `Plan des hauteurs (Géoportail) : ${h.quoi} ${String(h.v).replace('.', ',')} m sur la parcelle${h.quoi === 'hauteur de façade' ? ', plus un niveau en comble ou attique' : ''} (« ${lib(h.p).slice(0, 90)} »)`;
  }
  r.graphique = true;
  return r;
}

let pdfjsPromise;
async function pdfjs() {
  pdfjsPromise ||= import(PDFJS).then(m => { m.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return m; });
  return pdfjsPromise;
}

// Texte des pages (avec progression)
// Un délai dépassé détruit le chargement : sinon le PDF bloqué occupe le lecteur et bloque les lectures suivantes
export async function pdfPages(url, onProgress, delaiMs = 90000) {
  const lib = await pdfjs();
  const task = lib.getDocument({ url, disableAutoFetch: false, isEvalSupported: false });
  const fin = Date.now() + delaiMs;
  // Le délai couvre aussi la lecture des pages : un document détruit en cours de lecture ne répond plus jamais
  const delai = new Promise((_, rej) => setTimeout(() => rej(new Error(`le PDF ne répond pas (${Math.round(delaiMs / 1000)} s) ou est illisible`)), delaiMs));
  delai.catch(() => {});
  try { return await Promise.race([lirePages(task.promise, onProgress, () => Date.now() > fin), delai]); }
  finally { try { task.destroy(); } catch {} }
}
async function lirePages(docP, onProgress, expire) {
  const doc = await docP;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    if (expire()) throw new Error('lecture du PDF trop longue');
    const p = await doc.getPage(i);
    const tc = await p.getTextContent();
    pages.push(tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' '));
    p.cleanup?.();
    if (i % 10 === 0) onProgress?.(i, doc.numPages);
  }
  return pages;
}

// Pages qui concernent la zone (ex. "UCe1b" -> on cherche UCe1b, puis UCe1, puis UCe)
export function zonePages(pages, label, max = 45) {
  const variants = [];
  const min = label.length <= 2 ? label.length : 2;
  for (let l = label.length; l >= min; l--) { const v = label.slice(0, l); if (!variants.includes(v)) variants.push(v); }
  // Les pages de sommaire citent toutes les zones : on les ignore
  const toc = pages.map(t => /sommaire|table des mati[eè]res/i.test(t) || (t.match(/\.{6,}|…{3,}/g) || []).length >= 4);
  // 1. Un titre de zone (« Dispositions applicables à la zone Ubp », « ZONE UB », « Chapitre 3 - Zone UB ») sur une page hors sommaire
  for (const v of variants) {
    const ev = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const titre = new RegExp(`(?:dispositions\\s+(?:applicables|propres|particuli[eè]res)[^\\n]{0,30}?|r[eè]glement\\s+de\\s+la\\s+|chapitre\\s+[0-9IVX]+\\s*[-–:.]?\\s*|titre\\s+[0-9IVX]+\\s*[-–:.]?\\s*|^\\s*)(?:la\\s+)?zones?\\s+${ev}(?![A-Za-z0-9])`, 'im');
    const debut = pages.findIndex((t, i) => { if (toc[i]) return false; const m = titre.exec(t.slice(0, 1500)); return m && m[0].endsWith(v); }); // le code de zone garde sa casse
    if (debut < 0) continue;
    // fin : prochain titre d'une autre zone qui ne commence pas par la variante
    const autre = /(?:dispositions\s+(?:applicables|propres|particuli[eè]res)[^\n]{0,30}?|chapitre\s+[0-9IVX]+\s*[-–:.]?\s*|^\s*)(?:la\s+)?zones?\s+([A-Za-z][A-Za-z0-9]{0,7})(?![A-Za-z0-9])/im;
    let fin = Math.min(pages.length - 1, debut + max - 1);
    for (let i = debut + 1; i <= fin; i++) { const m = autre.exec(pages[i].slice(0, 1500)); if (m && !toc[i] && /^[A-Z]{1,3}[a-z0-9]*$/.test(m[1]) && !m[1].startsWith(v) && !v.startsWith(m[1])) { fin = i - 1; break; } }
    if (fin - debut < 1 && v.length < label.length) continue; // une seule page pour une variante raccourcie : douteux
    const texte = pages.slice(debut, fin + 1).map((t, k) => `\n[[page ${debut + k + 1}]]\n${t}`).join('');
    return { variante: v, debut: debut + 1, fin: fin + 1, texte, par: 'titre' };
  }
  // 2. Sinon, les pages qui citent le plus la zone
  for (const v of variants) {
    const ev = v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // un code court (A, N, U) ne se cherche qu'après le mot « zone » ou « secteur »
    const re = v.length < 2 ? new RegExp(`(?:[Zz]ones?|ZONES?|[Ss]ecteurs?|SECTEURS?)\\s+${ev}(?![A-Za-z0-9])`, 'g') : new RegExp(`(^|[^A-Za-z0-9])${ev}([^A-Za-z0-9]|$)`, 'g');
    const score = pages.map((t, i) => toc[i] ? 0 : (t.match(re) || []).length);
    if (score.reduce((a, b) => a + b, 0) < 3) continue;
    // groupes de pages proches (trous de 3 pages au plus), on garde le plus dense
    const groups = []; let g = null;
    score.forEach((sc, i) => { if (!sc) return; if (g && i - g.b <= 3) { g.b = i; g.s += sc; } else groups.push(g = { a: i, b: i, s: sc }); });
    const best = groups.sort((x, y) => y.s - x.s)[0];
    if (best.s < 3) continue;
    const a = Math.max(0, best.a - 1), b = Math.min(pages.length - 1, best.b + 2, a + max - 1);
    let texte = pages.slice(a, b + 1).map((t, k) => `\n[[page ${a + k + 1}]]\n${t}`).join('');
    // on coupe au titre de la zone (« Dispositions applicables à la zone UF ») et au titre de la zone suivante
    const H = /dispositions\s+applicables\s+(?:à|a|aux)\s+(?:la\s+)?zones?\s+([A-Za-z0-9]+)/gi; let m, debutZ = -1, finZ = -1;
    while ((m = H.exec(texte))) {
      if (debutZ < 0 && m[1].toLowerCase() === v.toLowerCase()) debutZ = m.index;
      else if (debutZ >= 0 && !m[1].toLowerCase().startsWith(v.toLowerCase()) && m.index > debutZ) { finZ = m.index; break; }
    }
    if (debutZ > 0) { const pm = texte.slice(0, debutZ).match(/\[\[page \d+\]\]/g); texte = (pm ? pm[pm.length - 1] + '\n' : '') + texte.slice(debutZ, finZ > 0 ? finZ : undefined); }
    const pg = texte.match(/\[\[page (\d+)\]\]/g)?.map(x => +x.replace(/\D/g, '')) || [a + 1, b + 1];
    return { variante: v, debut: pg[0], fin: pg[pg.length - 1], texte, par: 'frequence' };
  }
  return null;
}

// ---------- Bande de constructibilité ----------
export function lireBande(texte) {
  const t = texte.replace(/\s+/g, ' ').replace(/\s-\s/g, '-');
  const num = x => Number(x.replace(',', '.'));
  // « 17 m », « dix-sept (17) mètres »
  const N = String.raw`(?:[a-zà-ü-]+(?:\s[a-zà-ü-]+){0,2}\s?\(\s?)?(\d{1,2}(?:[.,]\d+)?)\s?\)?\s?(?:m\b|mètres?)`;
  const res = [
    new RegExp(String.raw`bande\s+(?:de\s+constructibilit[ée]|constructible)(?:\s+(?:principale|renforc[ée]e))?[^.]{0,120}?(?:profondeur|de|à|:)\s+(?:de\s+)?` + N, 'gi'),
    new RegExp(String.raw`(?:limites?\s+s[ée]paratives?|limite\s+lat[ée]rale\s+à\s+l.autre|ordre\s+continu|en\s+continuit[ée])[^.]{0,160}?profondeur\s+(?:maximum\s+|maximale\s+)?de\s+` + N, 'gi'),
    new RegExp(String.raw`(?:autres\s+secteurs|dans\s+les\s+autres\s+cas)[^.]{0,40}?profondeur\s+(?:maximum\s+|maximale\s+)?de\s+` + N, 'gi'),
  ];
  const ms = res.flatMap(re => [...t.matchAll(re)]).filter(m => num(m[1]) >= 8 && num(m[1]) <= 40);
  // Bande citée sans sa profondeur (« 29 m dans la bande de constructibilité principale, 17 m au-delà ») : 20 m, valeur courante, à vérifier
  const sansProf = !ms.length && /bande\s+(?:de\s+constructibilit[ée]|constructible)/i.exec(t);
  if (!ms.length && !sansProf) return null;
  const m = sansProf ? Object.assign([sansProf[0], '20'], { index: sansProf.index }) : ms.sort((a, b) => num(b[1]) - num(a[1]))[0]; // plusieurs profondeurs selon les secteurs : la plus courante est la plus large
  const AU = String.raw`(?:au-del[àa]|en\s+dehors|hors)\s+(?:de\s+(?:la|cette)\s+)?(?:bande|profondeur)`;
  const hb = new RegExp(AU + String.raw`[^.]{0,220}?hauteur[^.]{0,120}?(?<![\d,.])` + N, 'i').exec(t)
    || new RegExp(String.raw`hauteur[^.]{0,160}?` + AU + String.raw`[^.]{0,120}?(?<![\d,.])` + N, 'i').exec(t)
    || new RegExp(AU + String.raw`[^.]{0,60}?(?<![\d,.])` + N, 'i').exec(t)
    || new RegExp(String.raw`bande\s+(?:de\s+constructibilit[ée]|constructible)[^.;]{0,30}?,\s*(\d{1,2}(?:[.,]\d+)?)\s?m\s+au-del[àa]`, 'i').exec(t);
  const ok = hb && num(hb[1]) >= 3 && num(hb[1]) <= 40 && num(hb[1]) !== num(m[1]);
  if (sansProf && !ok) return null;
  return { bande: num(m[1]), m, hb: ok ? hb : null, hauteurHorsBande: ok ? num(hb[1]) : null, profondeurSupposee: !!sansProf };
}

// ---------- Sans IA : motifs ----------
// Passages propres à d'autres secteurs de la zone (« Dans le secteur UAa : … ») : retirés avant la lecture,
// sinon la première valeur trouvée peut être celle du secteur voisin. Un titre d'article ou « Dans toute la zone : » clôt le passage.
export function filtreSecteurs(t, label = '') {
  if (!label || label.length < 3) return { texte: t, retires: [] };
  const code = '[0-9]?[A-Z]{1,3}[a-z0-9]{0,4}';
  const re = new RegExp(String.raw`(?:(?:dans|pour|en)\s+(?:le|les|la)?\s*)?secteurs?\s+(${code}(?:\s*(?:,|et|ou)\s*${code})*)\s*:|dans (?:toute|l.ensemble de) la zone\s*:|\bArticle\s+${code}\s*\.?\s*\d|\bARTICLE\s+${code}\s*\.?\s*\d`, 'g');
  const marques = [...t.matchAll(re)];
  const retires = []; let out = '', pos = 0;
  marques.forEach((m, i) => {
    if (!m[1]) return;
    const codes = m[1].split(/\s*(?:,|et|ou)\s*/).map(x => x.trim());
    if (codes.some(c => c === label || label.startsWith(c))) return; // le secteur du terrain, ou la zone mère
    if (!codes.some(c => c.slice(0, 2).toUpperCase() === label.slice(0, 2).toUpperCase())) return; // marque d'une autre zone : on ne touche à rien
    const fin = marques[i + 1] ? marques[i + 1].index : Math.min(t.length, m.index + 1500);
    out += t.slice(pos, m.index); pos = fin;
    // on garde les repères de page du passage retiré
    out += ' ' + (t.slice(m.index, fin).match(/\[\[page \d+\]\]/g) || []).join(' ') + ' ';
    retires.push(m[1]);
  });
  return { texte: out + t.slice(pos), retires };
}

// Places de stationnement exigées pour un programme (règle par paliers lue dans le règlement, sinon places par logement)
export function placesExigees(r, sdp, nbLog, nbSoc = 0) {
  const P = r.stationnementPaliers;
  const nbLibre = Math.max(0, nbLog - nbSoc);
  if (!P?.length) {
    const places = Math.ceil(nbLibre * (r.stationnement || 0) + nbSoc * (r.stationnementSocial ?? r.stationnement ?? 0));
    const ss = r.stationnementSousSol && sdp > r.stationnementSousSol.seuil ? Math.ceil(places * r.stationnementSousSol.pct / 100) : null;
    return { places, sousSol: ss, detail: `${fmtN(r.stationnement)} place(s) par logement` };
  }
  const sdpLibre = nbLog ? sdp * nbLibre / nbLog : sdp;
  const pal = P.find(x => (x.min == null || sdp > x.min) && (x.max == null || sdp <= x.max)) || P[P.length - 1];
  let libres = sdpLibre > 0 ? Math.ceil(sdpLibre / pal.m2) : 0;
  if (r.stationnementSupplement && sdp > r.stationnementSupplement.seuil) libres += Math.ceil(libres * r.stationnementSupplement.pct / 100);
  const soc = Math.ceil(nbSoc * (r.stationnementSocial ?? 1));
  const places = libres + soc;
  const ss = r.stationnementSousSol && sdp > r.stationnementSousSol.seuil ? Math.ceil(places * r.stationnementSousSol.pct / 100) : null;
  return { places, sousSol: ss, detail: `1 place par tranche de ${pal.m2} m² de plancher${pal.min ? ` (au-delà de ${pal.min} m²)` : pal.max ? ` (jusqu'à ${pal.max} m²)` : ''}${r.stationnementSupplement && sdp > r.stationnementSupplement.seuil ? `, plus ${r.stationnementSupplement.pct} %` : ''}${nbSoc ? `, logements sociaux : ${fmtN(r.stationnementSocial ?? 1)} par logement` : ''}` };
}
const fmtN = x => String(Math.round((x || 0) * 100) / 100).replace('.', ',');

// Logements sociaux exigés pour un programme : tableau par nombre de logements, sinon taux au-delà d'un seuil
export function socialExige(r, nbLog, sdp = 0) {
  const P = r.logementSocialPaliers;
  if (P?.length) {
    const p = P.find(x => nbLog >= x.min && (x.max == null || nbLog <= x.max));
    if (!p) return { nb: 0, detail: `sous le premier seuil (${P[0].min} logements)` };
    return p.nb != null ? { nb: p.nb, detail: `${p.nb} logement(s) social(aux) de ${p.min} à ${p.max} logements` } : { nb: Math.ceil(nbLog * p.pct / 100), detail: `${p.pct} % à partir de ${p.min} logements` };
  }
  const sous = (r.logementSocialSeuil && nbLog < r.logementSocialSeuil) || (r.logementSocialSeuilM2 && sdp <= r.logementSocialSeuilM2);
  const pct = sous ? 0 : Math.min(100, Math.max(0, r.logementSocial || 0));
  return { nb: Math.round(nbLog * pct / 100), pct, detail: pct ? `${pct} %` : 'aucun' };
}

export function regexRules(text, label = '') {
  const r = { ...DEFAULT_RULES, origine: 'motifs', notes: [] };
  const t0 = text.replace(/\s+/g, ' ').replace(/(\d) , (\d)/g, '$1,$2').replace(/[’‘]/g, "'").replace(/\s-\s(?=sol\b)/g, '-');
  const fs_ = filtreSecteurs(t0, label);
  const t = fs_.texte;
  if (fs_.retires.length) r.notes.push(`Passages propres à d'autres secteurs ignorés (${[...new Set(fs_.retires)].join(', ')}).`);
  const pageAt = i => { const m = t.slice(0, i).match(/\[\[page (\d+)\]\]/g); return m ? m[m.length - 1].replace(/\D/g, '') : '?'; };
  const cite = (m, extra = '') => `Lu par mots-clés, p. ${pageAt(m.index)} : « ${m[0].replace(/\[\[page \d+\]\]/g, '').slice(0, 120).trim()}… »${extra}`;
  const num = s => Number(s.replace(',', '.'));
  // Une phrase propre au secteur (ex. « dans le secteur UCe1b, à 4 mètres ») l'emporte sur la règle générale
  const sect = label ? new RegExp(`secteurs? ${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b[^.;]{0,200}?(\\d{1,2}(?:[.,]\\d)?)\\s?(?:m\\b|mètres)`, 'i') : null;
  const set = (key, v, m, srcKey = key + 'Source', extra) => { r[key] = v; r[srcKey] = cite(m, extra); };
  let m;
  if ((m = /hauteur (?:maximale|maximum|des constructions|de façade)[^.]{0,140}?(?:ne peut|ne doit|est limitée|est fixée|ne pourra|n'excède|maximale de)[^.]{0,60}?(?<![\d,.])(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)/i.exec(t))) {
    set('hauteur', num(m[1]), m);
    // Hauteur au faîtage : le toit en pente prend le dernier niveau. Le volume se calcule à l'acrotère (toit terrasse)
    // si la phrase le donne, sinon au faîtage moins le toit ; les combles restent un niveau en plus, à part.
    const phrase = t.slice(m.index, t.indexOf('.', m.index + m[0].length) + 1 || m.index + 400);
    const fa = /(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)\s+(?:au|à l'|au point le plus haut du)\s?faîtage/i.exec(phrase);
    const ac = /(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)\s+(?:à|a)\s?l'acrotère/i.exec(phrase);
    const pentes = /pentes? (?:comprises? )?(?:entre|de) (\d{2})\s?°/i.exec(t) || /toitures? (?:seront |à )?(?:à )?(?:deux|2) (?:versants|pans)/i.exec(t);
    if (fa && ac) { r.hauteurFaitage = num(fa[1]); r.hauteur = num(ac[1]); r.combles = true; r.hauteurSource = cite(m, ` Volume calculé à l'acrotère (${ac[1]} m, toit terrasse) ; sous un toit en pente (${fa[1]} m au faîtage), un niveau de combles s'ajoute, non compté ici.`); }
    else if (fa && fa.index <= m[0].length + 5) { r.hauteurFaitage = num(fa[1]); r.hauteur = Math.max(3.5, num(fa[1]) - 3.5); r.combles = true; r.hauteurSource = cite(m, ` Hauteur au faîtage : ${fmtN(r.hauteur)} m retenus à l'égout pour compter les niveaux${pentes ? ' (toit en pente imposé)' : ''}, plus un niveau de combles non compté ici.`); }
  }
  else if ((m = /hauteur[^.]{0,120}?(?:n.excède|ne doit pas excéder|limitée à|ne peut excéder|maximale)[^.]{0,30}?R\s?\+\s?(\d)(\s?\+\s?(?:c\s?o\s?m\s?b\s?l\s?e\s?s|attique))?/i.exec(t))) { r.hauteur = 3 * (+m[1] + 1) + 0.5; r.hauteurSource = cite(m, ` Soit ${+m[1] + 1} niveaux${m[2] ? ' plus combles ou attique (non comptés ici)' : ''}.`); }
  else if ((m = /hauteur[^.]{0,80}?(?:documents? graphiques?|plan des hauteurs|hauteur graphique)/i.exec(t))) { r.hauteurSource = cite(m, ' Hauteur fixée sur le plan des hauteurs : valeur par défaut à remplacer.'); r.notes.push('Hauteur définie graphiquement : à lire sur le plan des hauteurs.'); }
  if ((m = /emprise au sol[^.]{0,60}?n.?\s?e\s?st pas r\s?é\s?glementée/i.exec(t))) set('ces', 0, m, 'cesSource', ' Un coefficient graphique peut s\'appliquer.');
  else if ((m = /emprise au sol[^.]{0,120}?(?:ne peut|ne doit|est limitée|ne pourra|maximale|n'excède)[^.]{0,60}?(\d{1,2})\s?%/i.exec(t))) set('ces', num(m[1]), m);
  if ((m = /(?<![\d,.])(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)\s?(?:minimum|au moins)?\s?(?:de|par rapport à) l.alignement(?![^.]{0,80}services publics)/i.exec(t))) set('reculVoie', num(m[1]), m);
  else if ((m = /(?:implantées?|s'implant(?:er|ent)|édifiées?)[^.]{0,40}?(?:à l'alignement|en limite de référence)/i.exec(t))) set('reculVoie', 0, m);
  else if ((m = /(?:voies?|emprises? publiques?|alignement)(?:(?!services publics|intérêt collectif)[^.]){0,160}?(?:recul|retrait)[^.]{0,60}?(?:minimum|minimal|au moins|d'au moins)?[^.]{0,20}?(?<![\d,.])(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)/i.exec(t))) set('reculVoie', num(m[1]), m);
  const uneLimite = /(?:s.implanter|implantées?|édifiées?)\s(?:obligatoirement\s)?sur (?:l.une au moins des|au moins une des|au moins l.une des) (?:deux )?limites? séparatives?/i.exec(t);
  if ((m = /d.une limite séparative (?:latérale )?à l.autre|(?:implantées?|s.implanter|édifiées?) (?:obligatoirement )?sur (?:les deux|chacune des) limites? séparatives?/i.exec(t))) set('reculLimites', 0, m, 'reculLimitesSource', ' Ordre continu : d\'une limite à l\'autre.');
  else if ((m = /limites? séparatives?[^.]{0,200}?(?:au moins|minimum|minimale|ne peut être inférieur[e]? à|avec un minimum de)[^.]{0,40}?(?<![\d,.])(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)/i.exec(t))) set('reculLimites', num(m[1]), m);
  else if ((m = /implantées? sur (?:les deux |l'une des |une )?limites? séparatives?/i.exec(t))) set('reculLimites', 0, m);
  const egaleH = /limites? séparatives?[^.]{0,160}?(?:au moins égales? à|égale à)\s?:?\s?-?\s?la hauteur/i.exec(t);
  if (uneLimite || egaleH) {
    r.reculLimitesSource = `${r.reculLimitesSource}${uneLimite ? ' Construction obligatoire sur au moins une limite latérale.' : ''}${egaleH ? ` En retrait, la distance égale la hauteur du bâtiment (façade avec fenêtres), ${fmtN(r.reculLimites)} m au minimum : le recul réel augmente avec la hauteur.` : ''}`;
    if (egaleH) r.reculLimitesEgaleH = true;
  }
  if ((m = /(?<![\d,.])(\d{1,2})\s?%[^.%]{0,90}?(?:maintenue?s? |traitée?s? |aménagée?s? )?en pleine terre/i.exec(t)) || (m = /(?:pleine terre|espaces? verts?)[^.]{0,120}?(\d{1,2})\s?%/i.exec(t))) set('pleineTerre', num(m[1]), m);
  // Distance entre bâtiments sur un même terrain
  const dz = /distance[^.]{0,120}?(?:deux constructions|constructions non contiguës|entre (?:deux )?(?:bâtiments|constructions))[^]{0,400}/i.exec(t)
    || /(?:bâtiments|constructions) non contigu(?:s|ës)[^.]{0,120}?distances?[^]{0,400}/i.exec(t);
  if (dz) {
    const zone = dz[0];
    const ms = sect && sect.exec(zone);
    const mg = /(?<![\d,.])(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)/i.exec(zone);
    if (ms) { r.entreBatimentsMin = num(ms[1]); r.prospectRatio = 0; r.entreBatimentsSource = cite({ index: dz.index, 0: zone }, ` Secteur ${label} : ${ms[1]} m.`); }
    // « la hauteur de la construction quand la façade comporte des ouvertures » : L ≥ H, la règle la plus courante pour des logements
    else if (/(?:au moins égale?s? à|distance égale à|doivent respecter[^.]{0,120}?)\s?:?\s?-?\s?la hauteur (?:de la construction|du bâtiment)[^.;]{0,80}?(?:ouvertures|baies|vues)/i.test(zone)) { r.prospectRatio = 1; if (mg) r.entreBatimentsMin = num(mg[1]); r.entreBatimentsSource = cite({ index: dz.index, 0: zone }, ' Façades avec fenêtres : distance au moins égale à la hauteur.'); }
    else if (/H\s?f?\s?\/\s?2|moitié de la hauteur/i.test(zone)) { r.prospectRatio = 0.5; if (mg) r.entreBatimentsMin = num(mg[1]); r.entreBatimentsSource = cite({ index: dz.index, 0: zone }); }
    else if (mg) { r.entreBatimentsMin = num(mg[1]); r.prospectRatio = 0; r.entreBatimentsSource = cite({ index: dz.index, 0: zone }); }
  } else if (/H\s?\/\s?2|moitié de la hauteur/i.test(t)) { r.prospectRatio = 0.5; r.entreBatimentsSource = 'Règle de prospect L ≥ H/2 trouvée dans le texte'; }
  // Prospect sur rue : « H ≤ L + 3 m », « hauteur au plus égale à la distance ... majorée de 3 m »
  if ((m = /H\s?(?:≤|<=|=|<|inférieure ou égale à)\s?(\d(?:[.,]\d)?)?\s?(?:x\s?)?L\s?(?:\+\s?(\d{1,2}(?:[.,]\d+)?)\s?m?)?(?![A-Za-z])/.exec(t)) && /voie|alignement|emprise publique/i.test(t.slice(Math.max(0, m.index - 300), m.index))) {
    r.prospectVoie = m[1] ? num(m[1]) : 1; r.prospectVoieAjout = m[2] ? num(m[2]) : 0; r.prospectVoieSource = cite(m);
  } else if ((m = /hauteur[^.]{0,160}?(?:distance|largeur)[^.]{0,120}?(?:alignement opposé|voie)[^.]{0,80}?major[ée]e de (\d{1,2}(?:[.,]\d+)?)\s?m/i.exec(t))) {
    r.prospectVoie = 1; r.prospectVoieAjout = num(m[1]); r.prospectVoieSource = cite(m);
  }
  // Bande de constructibilité (principale) : profondeur depuis la voie où l'on bâtit en ordre continu ; au-delà, hauteur réduite
  const bd = lireBande(t);
  if (bd) { r.bande = bd.bande; r.bandeSource = cite(bd.m); if (bd.hb) { r.hauteurHorsBande = bd.hauteurHorsBande; r.hauteurHorsBandeSource = cite(bd.hb); } }
  if ((m = /cimeti[eè]res?[^.]{0,200}?(?<![\d,.])(\d{1,2}(?:[.,]\d+)?)\s?(?:m\b|mètres?)/i.exec(t))) set('reculCimetiere', num(m[1]), m);
  lireStationnement(t, r, cite, num);
  lireSocialPaliers(t, r, cite, num);
  return r;
}

// Stationnement : par logement, par tranche de surface (avec ses paliers), logements sociaux, sous-sol imposé, places en plus
function lireStationnement(t, r, cite, num) {
  let m;
  const avant = (i, n = 160) => t.slice(Math.max(0, i - n), i);
  const social = i => { const a = avant(i, 120).split(/•/).pop(); return (/sociaux|social|locatifs? aidés?/i.test(a) || /\bPLAI\b|\bPLUS\b/.test(a)) && !/hors logements sociaux/i.test(a); };
  // places par logement (hors logement social)
  for (const x of t.matchAll(/(\d)(?:[,.](\d))?\s?places? de stationnement par logement/gi)) {
    const v = num(x[1] + (x[2] ? '.' + x[2] : ''));
    if (social(x.index)) { r.stationnementSocial = v; r.stationnementSocialSource = cite(x); }
    else if (r.stationnementSource === DEFAULT_RULES.stationnementSource) set_(r, 'stationnement', v, cite(x));
  }
  // par tranche de surface de plancher, avec les seuils « moins de / plus de 200 m² »
  const pal = [];
  for (const x of t.matchAll(/(?:1|une)\s+place(?:s)?(?: de stationnement)?\s+(?:par tranche (?:entamée )?de|pour(?: chaque)?(?: tranche de)?)\s+(\d{2,3})\s?m(?:²|2|ètres carrés)\s+(?:de )?(?:surface de plancher|SDP|SP)/gi)) {
    if (social(x.index)) continue;
    const ctx = avant(x.index, 200).split(/[.•]/).pop();
    if (/bureaux|commerce|artisanat|hôtel|restaurant|activit|entrepôt|industri/i.test(ctx)) continue;
    const mn = /(?:plus de|au-delà de|supérieure? à)\s(\d{2,4})\s?m/i.exec(ctx), mx = /(?:moins de|jusqu'à|inférieure? à|n'excédant pas)\s(\d{2,4})\s?m/i.exec(ctx);
    pal.push({ m2: +x[1], min: mn ? +mn[1] : null, max: mx ? +mx[1] : null, src: cite(x) });
  }
  if (pal.length && !/^Lu par mots-clés/.test(r.stationnementSource) || pal.length > 1) {
    r.stationnementPaliers = pal.sort((a, b) => (a.min ?? 0) - (b.min ?? 0));
    const usuel = pal.find(p => p.min) || pal[0];
    r.stationnement = Math.round(65 / usuel.m2 * 10) / 10; // équivalent par logement de 65 m², pour l'affichage
    r.stationnementSource = `Lu par mots-clés : ${pal.map(p => `1 place par tranche de ${p.m2} m² de plancher${p.min ? ` au-delà de ${p.min} m²` : p.max ? ` jusqu'à ${p.max} m²` : ''}`).join(' ; ')}. ${pal[0].src.replace(/^Lu par mots-clés, /, '')}`;
  }
  if ((m = /(?:plus de|au-delà de)\s(\d{2,4})\s?m(?:²|2)[^.]{0,120}?(\d{1,2})\s?% (?:d.emplacements|de places) supplémentaires/i.exec(t))) r.stationnementSupplement = { seuil: +m[1], pct: +m[2] };
  if ((m = /(?:plus de|au-delà de)\s(\d{2,4})\s?m(?:²|2)[^.]{0,120}?(\d{2,3})\s?% des places[^.]{0,60}?sous-sol/i.exec(t)) || (m = /(\d{2,3})\s?% (?:au moins )?des places[^.]{0,60}?(?:en )?sous-sol[^.]{0,80}?(?:plus de|au-delà de)\s(\d{2,4})\s?m/i.exec(t)))
    r.stationnementSousSol = /^\d{2,3}$/.test(m[1]) && +m[1] <= 100 && !/m/.test(m[0].slice(0, 12)) ? { pct: +m[1], seuil: +m[2] } : { seuil: +m[1], pct: +m[2] };
  if (/dont une au moins sera couverte|dont une couverte|au moins une (?:place )?couverte/i.test(t)) r.stationnementCouverte = true;
  const extras = [r.stationnementSupplement && `${r.stationnementSupplement.pct} % de places en plus au-delà de ${r.stationnementSupplement.seuil} m²`, r.stationnementSousSol && `${r.stationnementSousSol.pct} % des places en sous-sol au-delà de ${r.stationnementSousSol.seuil} m²`, r.stationnementSocial != null && `logements sociaux : ${fmtN(r.stationnementSocial)} place par logement`, r.stationnementCouverte && 'une place couverte au moins'].filter(Boolean);
  if (extras.length) r.stationnementSource += ` Aussi : ${extras.join(' ; ')}.`;
}
const set_ = (r, k, v, src) => { r[k] = v; r[k + 'Source'] = src; };

// Logements sociaux : taux, seuils et tableau « nombre de logements du programme / nombre de logements sociaux imposés »
function lireSocialPaliers(t, r, cite, num) {
  let m;
  const pal = [];
  // « composé de 12 logements ou plus devra comporter au minimum 30 % »
  for (const x of t.matchAll(/(\d{1,3})\s?logements? ou plus[^.]{0,120}?(\d{2})\s?% (?:de|du nombre de) logements? (?:locatifs? )?sociaux/gi)) pal.push({ min: +x[1], max: null, pct: +x[2], src: cite(x) });
  for (const x of t.matchAll(/(?:à partir de|dès|au-delà de)\s(\d{1,3})\s?logements?[^.]{0,120}?(\d{2})\s?% (?:de|du nombre de) logements? (?:locatifs? )?sociaux/gi)) pal.push({ min: +x[1] + (/au-delà/i.test(x[0]) ? 1 : 0), max: null, pct: +x[2], src: cite(x) });
  // tableau « 3 à 4 1 5 à 8 2 9 à 11 3 » après « logements sociaux imposés »
  if ((m = /logements? sociaux imposés\s*((?:\d{1,3}\s?à\s?\d{1,3}\s+\d{1,2}\s*){2,})/i.exec(t)))
    for (const x of m[1].matchAll(/(\d{1,3})\s?à\s?(\d{1,3})\s+(\d{1,2})/g)) pal.push({ min: +x[1], max: +x[2], nb: +x[3], src: cite(m) });
  // « composé de 3 à 11 logements … 25 % » (sans tableau)
  if (!pal.some(p => p.nb != null)) for (const x of t.matchAll(/de (\d{1,3}) à (\d{1,3}) logements[^.]{0,120}?(\d{2})\s?% (?:de|du nombre de) logements? (?:locatifs? )?sociaux/gi)) pal.push({ min: +x[1], max: +x[2], pct: +x[3], src: cite(x) });
  if (pal.length) {
    pal.sort((a, b) => a.min - b.min);
    r.logementSocialPaliers = pal;
    const dernier = pal.filter(p => p.pct).pop() || pal[pal.length - 1];
    r.logementSocial = dernier.pct || Math.round(100 * dernier.nb / dernier.max);
    r.logementSocialSeuil = pal[0].min;
    r.logementSocialSource = `Lu par mots-clés : ${pal.map(p => p.nb != null ? `${p.min} à ${p.max} logements : ${p.nb}` : `${p.max ? `${p.min} à ${p.max}` : `à partir de ${p.min}`} logements : ${p.pct} %`).join(' ; ')}. ${pal[0].src.replace(/^Lu par mots-clés, /, '')}`;
    return;
  }
  if ((m = /(\d{2})\s?% (?:minimum )?(?:de|du nombre de) logements? (?:locatifs? )?sociaux/i.exec(t))) set_(r, 'logementSocial', num(m[1]), cite(m));
  return r;
}

// ---------- Avec Claude ----------
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['hauteur_max_m', 'emprise_sol_max_pct', 'recul_voie_m', 'recul_limites_m', 'distance_entre_batiments', 'prospect_voie', 'recul_cimetiere_m', 'pleine_terre_pct', 'stationnement_par_logement', 'recul_cours_eau_m', 'logement_social_pct', 'destinations_interdites', 'points_attention'],
  properties: Object.fromEntries([
    ['hauteur_max_m', 'number'], ['emprise_sol_max_pct', 'number'], ['recul_voie_m', 'number'], ['recul_limites_m', 'number'],
    ['pleine_terre_pct', 'number'], ['stationnement_par_logement', 'number'], ['recul_cours_eau_m', 'number'], ['logement_social_pct', 'number'], ['recul_cimetiere_m', 'number'],
  ].map(([k]) => [k, {
    type: 'object', additionalProperties: false, required: ['valeur', 'trouve', 'article', 'page', 'citation'],
    properties: { valeur: { type: 'number' }, trouve: { type: 'boolean' }, article: { type: 'string' }, page: { type: 'integer' }, citation: { type: 'string' } },
  }]).concat([
    ['prospect_voie', {
      type: 'object', additionalProperties: false, required: ['ratio', 'ajout_m', 'trouve', 'article', 'page', 'citation'],
      properties: { ratio: { type: 'number' }, ajout_m: { type: 'number' }, trouve: { type: 'boolean' }, article: { type: 'string' }, page: { type: 'integer' }, citation: { type: 'string' } },
    }],
    ['distance_entre_batiments', {
      type: 'object', additionalProperties: false, required: ['ratio_hauteur', 'minimum_m', 'trouve', 'article', 'page', 'citation'],
      properties: { ratio_hauteur: { type: 'number' }, minimum_m: { type: 'number' }, trouve: { type: 'boolean' }, article: { type: 'string' }, page: { type: 'integer' }, citation: { type: 'string' } },
    }],
    ['destinations_interdites', { type: 'array', items: { type: 'string' } }],
    ['points_attention', { type: 'array', items: { type: 'string' } }],
  ])),
};

// Les appels Claude passent par le relais du site : la clé y est un secret, le navigateur ne la voit jamais.
let relais = null; // { url, pass: async () => laissez-passer, code: () => code d'accès de l'agent }
export function configurerRelais(r) { relais = r; }
export async function claudeClient() {
  const { default: Anthropic } = await import(SDK);
  if (!relais) throw new Error('relais Claude non configuré');
  const pass = await relais.pass();
  return new Anthropic({ apiKey: 'cle-du-relais', baseURL: relais.url.replace(/\/+$/, '') + '/claude', dangerouslyAllowBrowser: true, defaultHeaders: { ...(pass ? { 'x-pass': pass } : {}), ...(relais.code?.() ? { 'x-agent': relais.code() } : {}) } });
}

// Appel commun : Claude Opus 5.5, réflexion adaptative, sortie JSON contrainte, repli serveur en cas de refus
const nice = e => new Error(e?.error?.error?.type === 'code_agent' ? e.error.error.message : ({ 401: 'laissez-passer du relais expiré, relancez', 403: 'clé sans accès à ce modèle', 429: 'quota ou limite de débit atteint, réessayez plus tard', 529: 'service surchargé, réessayez plus tard' })[e?.status] || e?.error?.error?.message || e?.message || String(e));
export async function askClaude(apiKey, { system, user, schema, effort = 'medium', maxTokens = 32000 }) {
  const client = await claudeClient(apiKey);
  const params = {
    model: MODEL, max_tokens: maxTokens, system,
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: user }],
  };
  let res;
  try {
    res = await client.beta.messages.stream({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' }).finalMessage();
  } catch (e) {
    if (e?.status === 400) res = await client.messages.stream(params).finalMessage().catch(e2 => { throw nice(e2); });
    else throw nice(e);
  }
  if (res.stop_reason === 'max_tokens') throw new Error('réponse de Claude tronquée');
  if (res.stop_reason === 'refusal') throw new Error("Claude a refusé la demande");
  const txt = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(txt);
}

export async function aiRules(apiKey, zoneLabel, zp, docTitle) {
  const system = "Tu es instructeur des autorisations d'urbanisme. Tu lis un extrait de règlement de PLU et tu en tires les règles chiffrées applicables à une zone précise. Tu ne devines jamais : si une règle n'est pas écrite pour cette zone, mets trouve=false, valeur=0 et explique dans citation. Pour chaque valeur trouvée, donne l'article, la page (numéro indiqué par [[page N]]) et une citation courte (moins de 25 mots). Si plusieurs valeurs existent selon les secteurs ou les cas, prends celle qui s'applique au cas général d'un immeuble de logements dans la zone demandée et signale les variantes dans points_attention. Hauteur en mètres à l'égout ou à l'acrotère (précise lequel dans citation). distance_entre_batiments : ratio de la hauteur (0,5 pour L ≥ H/2) et minimum en mètres pour deux bâtiments sur un même terrain. prospect_voie : règle de hauteur par rapport à la largeur de la rue ou à l'alignement opposé, sous la forme H ≤ ratio × L + ajout (ex. H ≤ L + 3 m : ratio 1, ajout 3). recul_cimetiere_m : recul imposé le long d'un cimetière, s'il existe.";
  const user = `Document : ${docTitle || 'PLU'}\nZone de la parcelle : ${zoneLabel} (le texte peut utiliser la variante « ${zp.variante} »)\nPages ${zp.debut} à ${zp.fin} du règlement :\n${zp.texte.slice(0, 380000)}`;
  const j = await askClaude(apiKey, { system, user, schema: SCHEMA, effort: 'medium' });
  const r = { ...DEFAULT_RULES, origine: 'ia', notes: j.points_attention || [], interdits: j.destinations_interdites || [] };
  const put = (key, o) => { if (o?.trouve) { r[key] = o.valeur; r[key + 'Source'] = `${o.article || 'Article ?'}, p. ${o.page} : « ${o.citation} »`; } else if (o) { r[key + 'Source'] = `Non trouvé dans le règlement (${o.citation || 'pas de règle'}), valeur par défaut gardée`; } };
  put('hauteur', j.hauteur_max_m); put('ces', j.emprise_sol_max_pct); put('reculVoie', j.recul_voie_m); put('reculLimites', j.recul_limites_m);
  put('pleineTerre', j.pleine_terre_pct); put('stationnement', j.stationnement_par_logement); put('reculCoursEau', j.recul_cours_eau_m); put('logementSocial', j.logement_social_pct);
  put('reculCimetiere', j.recul_cimetiere_m);
  const pv = j.prospect_voie;
  if (pv?.trouve) { r.prospectVoie = pv.ratio || 1; r.prospectVoieAjout = pv.ajout_m || 0; r.prospectVoieSource = `${pv.article}, p. ${pv.page} : « ${pv.citation} »`; }
  const d = j.distance_entre_batiments;
  if (d?.trouve) { r.prospectRatio = d.ratio_hauteur; r.entreBatimentsMin = d.minimum_m; r.entreBatimentsSource = `${d.article}, p. ${d.page} : « ${d.citation} »`; }
  if (j.emprise_sol_max_pct && !j.emprise_sol_max_pct.trouve) { r.ces = 0; r.cesSource = "Pas d'emprise maximale écrite pour cette zone"; }
  return r;
}
