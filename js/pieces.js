// Pièces du PLU au-delà du règlement de zone, et documents qui s'imposent au PLU.
// Promus depuis les journaux de l'agent : ce sont les types de documents où il trouvait, sans qu'on le lui demande,
// ce qui changeait la conclusion (calendrier d'ouverture, règles communes à toutes les zones, SCoT plus récent, terres cultivées).
import { pdfPages } from './rules.js?v=1796291931';

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const plat = t => t.replace(/[’‘`]/g, "'").replace(/\s+/g, ' ');
const phrase = (t, i, avant = 280, apres = 380) => {
  const deb = Math.max(t.lastIndexOf('.', i - 1) + 1, i - avant), fin = Math.min(t.length, (t.indexOf('.', i + 1) + 1 || t.length), i + apres);
  return t.slice(deb, fin).trim();
};
const sommaire = t => /sommaire|table des mati[eè]res/i.test(t.slice(0, 400)) || (t.match(/\.{6,}|…{3,}/g) || []).length >= 4;

// Date d'un document du Géoportail, lue dans le nom normalisé des fichiers (« 60584_reglement_20260212.pdf »)
export function dateFichier(nom) {
  const m = /_(\d{4})(\d{2})(\d{2})(?:\D|$)/.exec(nom || '');
  return m ? new Date(`${m[1]}-${m[2]}-${m[3]}T12:00:00Z`) : null;
}
export const urlPiece = (S, f) => {
  const q = S.zone?.properties || {}, part = q.partition || S.gpu?.details?.partition, id = q.gpu_doc_id || S.gpu?.details?.id;
  return part && id ? `https://data.geopf.fr/annexes/gpu/documents/${encodeURIComponent(part)}/${encodeURIComponent(id)}/${encodeURIComponent(f)}` : S.gpu?.details?.writingMaterials?.[f];
};

// Façons d'écrire la zone et l'OAP dans les pièces : « 2AUh », « 2 AUh », « OAP 5 », « OAP n°5 »
function termes(S) {
  const z = S.zone?.properties?.libelle || '', t = [];
  if (z) { t.push(esc(z)); const m = /^(\d?)\s*([A-Z]+)(.*)$/.exec(z); if (m) t.push(`${m[1]}\\s?${esc(m[2])}${esc(m[3])}`); }
  const num = /(\d+)\s*$/.exec(S.oap?.nom || '')?.[1];
  if (num) t.push(`(?:OAP|orientation[^.]{0,40}?)\\s*(?:n\\s*[°o]\\.?|num[ée]ro)?\\s*0*${num}\\b`);
  return t.length ? new RegExp(`(?<![A-Za-z0-9])(?:${t.join('|')})(?![A-Za-z0-9])`, 'g') : null;
}

// PADD : calendrier d'ouverture des secteurs (priorités, phasage, horizon). Le PADD nomme rarement les zones
// (« quartier des trois étangs », « rue du 19 mars 1962 ») : on garde tout le phasage, en tête les passages qui citent
// la zone, l'OAP ou la rue du terrain.
const PHASAGE = /priorit[ée]s?\s*(?:n\s*°\s*)?\d|[àa] (?:court|moyen|long) terme|phasage|[ée]ch[ée]ancier|ouverture (?:à|a) l.urbanisation|horizon 20[2-6]\d/i;
const lire = async u => { try { return await pdfPages(u, null, 60000); } catch { await new Promise(r => setTimeout(r, 3000)); return pdfPages(u, null, 60000); } };
export async function lirePADD(S) {
  const f = Object.keys(S.gpu?.details?.writingMaterials || {}).find(n => /padd|projet.d.am[ée]nagement/i.test(n) && /\.pdf$/i.test(n));
  if (!f) return null;
  const re = termes(S);
  const rue = /(?:rue|avenue|chemin|route|all[ée]e|boulevard|impasse|place|quartier|lieu-dit)\s+(?:d[eu]s?\s+|de la\s+|de l'\s*)?([A-Za-zÀ-ÿ0-9' -]{3,40}?)(?=,|\s\d{5}|$)/i.exec(plat(S.label || ''))?.[1]?.trim();
  const reRue = rue && rue.length > 3 ? new RegExp(esc(rue).replace(/[-\s']+/g, "[-\\s']*"), 'i') : null;
  const url = urlPiece(S, f), pages = await lire(url);
  const out = [];
  pages.forEach((p0, k) => {
    const t = plat(p0);
    if (sommaire(t)) return;
    let apres = -1;
    for (const m of t.matchAll(new RegExp(PHASAGE.source, 'gi'))) {
      if (m.index < apres) continue;
      const deb = Math.max(t.lastIndexOf('.', m.index - 1) + 1, m.index - 200), fin = Math.min(t.length, (t.indexOf('.', m.index + 1) + 1 || t.length), m.index + 450);
      apres = fin;
      const ph = t.slice(deb, fin).trim();
      if (ph.length < 50) continue;
      const cite = !!((re && new RegExp(re.source).test(ph)) || (reRue && reRue.test(ph)));
      out.push({ page: k + 1, texte: ph.slice(0, 600), cite });
    }
  });
  // en tête : ce qui cite le terrain, puis les priorités numérotées et datées ; ensuite dans l'ordre du document
  const poids = x => (x.cite ? 4 : 0) + (/priorit[ée]s?\s*(?:n\s*°\s*)?\d/i.test(x.texte) ? 2 : 0) + (/20[2-6]\d/.test(x.texte) ? 1 : 0);
  const gard = out.map((x, i) => ({ ...x, i, w: poids(x) })).sort((a, b) => b.w - a.w || a.i - b.i).slice(0, 5).sort((a, b) => b.cite - a.cite || a.i - b.i);
  return { url, fichier: f, cite: out.some(x => x.cite), passages: gard.map(({ i, w, ...x }) => x) };
}

// Dispositions générales du règlement : règles valables pour toutes les zones (bandes inconstructibles, reculs imposés…)
const CONTRAINTE = /inconstructible|(?:est|sont) interdit|interdits? (?:sur|dans)|toute construction[^.]{0,40}interdit|bande (?:de|d'une largeur de)\s?\d+\s?m|marge de recul de\s?\d+|recul (?:minimum |minimal )?(?:de|d'au moins)\s?\d+\s?m|ne (?:peut|peuvent) être (?:construit|implant)/i;
export function dispositionsGenerales(pages, zp) {
  if (!pages?.length) return [];
  // fin des dispositions générales : premier titre de zone (« Dispositions applicables à la zone… », « Titre II »)
  const fin = pages.findIndex((t, i) => i > 0 && !sommaire(t) && /dispositions\s+(?:applicables|propres|particuli[eè]res)\s+(?:aux?|à la)\s+zones?|^\s*titre\s+(?:II|2)\b/im.test(t.slice(0, 1500)));
  const lim = Math.min(fin > 0 ? fin : 40, zp?.debut ? zp.debut - 1 : 40, 60);
  const out = [];
  for (let k = 0; k < lim; k++) {
    const t = plat(pages[k]);
    if (sommaire(t)) continue;
    let apres = -1;
    for (const m of t.matchAll(new RegExp(CONTRAINTE.source, 'gi'))) {
      if (m.index < apres) continue;
      const ph = phrase(t, m.index, 220, 320);
      apres = m.index + ph.length;
      if (ph.length < 60 || out.some(o => o.texte.slice(-80) === ph.slice(-80))) continue;
      out.push({ page: k + 1, texte: ph.slice(0, 500) });
      if (out.length >= 10) return out;
    }
  }
  return out;
}

// SCoT qui couvre le terrain (Géoportail de l'Urbanisme) et sa date ; s'il est plus récent que le PLU, le PLU doit s'y conformer
export async function scot(lon, lat, commune) {
  const d = 0.0005;
  const j = await (await fetch(`https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=wfs_scot:perimetre_scot&OUTPUTFORMAT=application/json&COUNT=3&SRSNAME=EPSG:4326&BBOX=${lon - d},${lat - d},${lon + d},${lat + d},urn:ogc:def:crs:OGC:1.3:CRS84`)).json();
  const p = j.features?.[0]?.properties;
  if (!p) return { aucun: true };
  const date = dateFichier(p.idurba);
  let titre = null, densites = [], doo = null;
  try {
    const det = await (await fetch(`https://www.geoportail-urbanisme.gouv.fr/api/document/${p.gpu_doc_id}/details`)).json();
    titre = det.title || det.originalName || null;
    const f = Object.keys(det.writingMaterials || {}).find(n => /doo|orientation.*objectifs|document.d.orientation/i.test(n) && /\.pdf$/i.test(n));
    if (f && p.partition) {
      doo = `https://data.geopf.fr/annexes/gpu/documents/${encodeURIComponent(p.partition)}/${encodeURIComponent(p.gpu_doc_id)}/${encodeURIComponent(f)}`;
      // densités de logements visées, de préférence là où la commune est nommée
      const pages = await lire(doo);
      const nom = commune ? new RegExp(esc(commune).replace(/[-\s]+/g, '[-\\s]'), 'i') : null;
      pages.forEach((p0, k) => {
        const t = plat(p0);
        for (const m of t.matchAll(/(\d{1,3})\s?(?:logements?|lgts?|log\.?)\s?(?:\/|par|à l.)\s?(?:ha|hectare)/gi)) {
          const ph = phrase(t, m.index, 250, 250);
          densites.push({ page: k + 1, valeur: +m[1], texte: ph.slice(0, 450), commune: !!(nom && (nom.test(ph) || nom.test(t))) });
        }
      });
      densites = densites.sort((a, b) => b.commune - a.commune).slice(0, 4);
    }
  } catch {}
  return { idurba: p.idurba, date, titre, doo, densites, source: `https://www.geoportail-urbanisme.gouv.fr/document/by-id/${p.gpu_doc_id}` };
}

// Registre parcellaire graphique (déclarations PAC) : le terrain est-il exploité par un agriculteur ?
const CULTURES = { TA: 'terres arables', CP: 'cultures permanentes', PP: 'prairies permanentes', SB: 'surfaces boisées' };
export async function terresAgricoles(parcel) {
  const [w, s, e, n] = turf.bbox(parcel);
  const L = 'IGNF_RPG_PARCELLES-AGRICOLES-CATEGORISEES_2024:parcelles_agricole_categorisees_2024';
  const j = await (await fetch(`https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=${L}&OUTPUTFORMAT=application/json&COUNT=50&SRSNAME=EPSG:4326&BBOX=${w},${s},${e},${n},urn:ogc:def:crs:OGC:1.3:CRS84`)).json();
  let aire = 0; const cats = {};
  for (const f of j.features || []) {
    try { const i = turf.intersect(turf.featureCollection([parcel, f])); if (!i) continue; const a = turf.area(i); aire += a; const c = CULTURES[f.properties.cat_cult_p] || f.properties.cat_cult_p || 'autre'; cats[c] = (cats[c] || 0) + a; } catch {}
  }
  return { aire: Math.round(aire), part: aire / turf.area(parcel), cultures: Object.entries(cats).sort((a, b) => b[1] - a[1]).map(([c]) => c), source: 'Registre parcellaire graphique 2024 (IGN, Géoplateforme)' };
}
