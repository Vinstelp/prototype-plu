// Agent relecteur : croise les résultats pour repérer les incohérences.
// Sans clé : contrôles codés en dur + recherche dans les annexes PDF. Avec clé : Claude relit tout le dossier.
import { askClaude, pdfPages } from './rules.js?v=1796332950';

const fmt = (n, d = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d });
const defaut = src => !src || /défaut/i.test(src);

// ---------- 1. Contrôles de cohérence ----------
export function controles(S) {
  const out = [];
  const add = (gravite, point, pourquoi, source) => out.push({ gravite, point, pourquoi, source });
  const r = S.rules, best = S.picks?.[0], ex = S.existant, z = S.zone?.properties;

  // Résultat contre réalité du terrain
  if (!best && ex?.emprise > 20) add('fort', "L'outil ne trouve aucune place pour un bâtiment, alors que le terrain est déjà bâti",
    `${fmt(ex.emprise)} m² sont déjà construits au sol. Soit une règle est mal lue (recul, prescription prise pour une zone inconstructible), soit l'existant est antérieur aux règles actuelles.`, 'Moteur d\'implantation + BD TOPO');
  if (best && ex?.sdp > 0 && best.sdp < ex.sdp * 0.5) add('moyen', `Le neuf ferait moins de la moitié de l'existant (${fmt(best.sdp)} contre ${fmt(ex.sdp)} m²)`,
    'Écart inhabituel : vérifier la hauteur et l\'emprise retenues, et le nombre de niveaux de la BD TOPO (les combles y sont parfois comptés).', 'Moteur d\'implantation + BD TOPO');
  if (ex?.hauteurMax && r.hauteur && ex.hauteurMax > r.hauteur + 3 && !defaut(r.hauteurSource)) add('faible', `Le bâtiment existant (${fmt(ex.hauteurMax, 1)} m) dépasse la hauteur retenue (${fmt(r.hauteur, 1)} m)`,
    'Possible si l\'immeuble est ancien, mais peut aussi signaler une hauteur mal lue (à l\'égout ou au faîtage, en mètres ou en niveaux).', 'BD TOPO + règlement');
  if (['A', 'N'].includes(z?.typezone) && ex?.logements > 0) add('moyen', `${/^zone/i.test(z.libelle || "") ? "" : "Zone "}${z.libelle} mais ${ex.logements} logement(s) déjà présents`,
    "Les logements existants en zone A ou N peuvent souvent s'agrandir un peu (extensions et annexes encadrées) : la conclusion « non constructible » est à nuancer.", 'PLU + BD TOPO');

  // Règles restées par défaut ou improbables
  const nonLues = [['hauteur', 'hauteurSource', 'hauteur'], ['ces', 'cesSource', 'emprise au sol'], ['reculVoie', 'reculVoieSource', 'recul sur rue'], ['reculLimites', 'reculLimitesSource', 'recul aux limites']]
    .filter(([, s]) => defaut(r[s])).map(x => x[2]);
  if (nonLues.length && z) add(nonLues.length >= 3 ? 'fort' : 'moyen', `Règles non trouvées dans le règlement : ${nonLues.join(', ')}`,
    'Ces valeurs sont des valeurs par défaut : le volume calculé en dépend directement.', 'Lecture du règlement');
  if (/graphique|plan des hauteurs/i.test(r.hauteurSource || '')) add('fort', 'La hauteur est fixée sur un plan, pas dans le texte', 'La valeur retenue est par défaut : lire la hauteur sur le plan des hauteurs du PLU et la saisir dans l\'onglet Règles.', r.hauteurSource);
  if (r.hauteur > 60 || r.hauteur < 3) add('fort', `Hauteur improbable : ${r.hauteur} m`, 'Valeur sans doute mal lue.', r.hauteurSource);
  if (r.reculVoie > 25) add('fort', `Recul sur rue improbable : ${r.reculVoie} m`, 'Valeur sans doute mal lue (un « 0,50 m » ou une exception pour les équipements publics peut être pris pour la règle).', r.reculVoieSource);
  if (r.reculLimites > 15) add('moyen', `Recul aux limites élevé : ${r.reculLimites} m`, 'À vérifier : il peut s\'agir d\'une distance avec vues, ou d\'un cas particulier.', r.reculLimitesSource);
  if (r.ces > 0 && r.pleineTerre > 0 && r.ces + r.pleineTerre > 100) add('moyen', `Emprise (${r.ces} %) et pleine terre (${r.pleineTerre} %) dépassent 100 % ensemble`, 'Une des deux valeurs vient sans doute d\'une autre zone ou d\'un autre cas.', 'Règles retenues');
  const pagesHors = Object.entries(r).filter(([k, v]) => k.endsWith('Source') && typeof v === 'string').map(([k, v]) => [k, +(/p\. (\d+)/.exec(v)?.[1])]).filter(([, p]) => p && S.zp && (p < S.zp.debut || p > S.zp.fin));
  for (const [k, p] of pagesHors) add('moyen', `Une règle est citée hors des pages de la zone (${k.replace('Source', '')}, p. ${p})`, `La zone occupe les pages ${S.zp.debut} à ${S.zp.fin} : cette règle vient peut-être d'une autre zone.`, r[k]);
  if (r.prospectVoie > 0 && (S.voies || []).every(v => v.L == null)) add('faible', 'Règle de prospect sur rue sans façade en face détectée', 'Aucun bâtiment trouvé de l\'autre côté de la rue à moins de 50 m : la hauteur sur rue n\'a pas été plafonnée.', 'BD TOPO');

  // Prescriptions du plan
  for (const p of S.gpu?.prescriptions || []) {
    const t = p.properties.typepsc, lib = p.properties.libelle || '';
    if (t === '05' && !/emplacement r[ée]serv/i.test(lib)) add('moyen', `Prescription codée « emplacement réservé » (05) mais libellée « ${lib} »`, "Le code et le libellé ne disent pas la même chose : l'outil s'est fié au libellé. À vérifier sur le plan de zonage.", `PLU, prescription ${t}-${p.properties.stypepsc || ''}`);
    if (p.geometry && /Polygon/.test(p.geometry.type) && turf.area(p) > 20 * S.parcelArea && /inconstructib|réserv/i.test(lib)) add('moyen', `« ${lib} » couvre un très grand secteur (${fmt(turf.area(p) / 10000, 1)} ha)`, "Un périmètre aussi large ressemble plus à un secteur de projet ou d'attente qu'à une contrainte propre au terrain.", 'PLU, prescription graphique');
  }

  // Sources et données manquantes
  for (const e of S.errors || []) add('moyen', `Source indisponible : ${e.split(' :')[0]}`, e, 'Collecte');
  if (S.permis?.echecs?.length) add('faible', 'Historique des permis incomplet', `${S.permis.echecs.join(', ')} non consultés.`, 'Sitadel');
  if (!S.gpu?.docs?.length && !S.gpu?.rnu) add('fort', "Aucun PLU publié trouvé", "Le document existe peut-être sans être sur le Géoportail : toutes les règles sont par défaut.", "Géoportail de l'Urbanisme");
  if (S.rulesState === 'zone-introuvable') add('fort', 'La zone n\'a pas été trouvée dans le règlement', 'Toutes les règles sont des valeurs par défaut.', S.reglementUrl || 'Règlement');

  // Économie
  if (S.bilan && S.bilan.prixTerrain < 0 && false) add('moyen', 'Le bilan donne un terrain à valeur négative', 'Soit le marché ne porte pas une opération neuve ici, soit une hypothèse (prix, coût des travaux, stationnement) est à revoir.', 'Bilan promoteur');
  if (S.bilan && ex?.sdp > 0 && S.dvf?.appartements?.median) {
    const valeur = ex.sdp * 0.85 * S.dvf.appartements.median;
    if (valeur > S.bilan.prixTerrain * 1.5) add('moyen', `L'existant vaut sans doute plus que ce que le bilan peut payer (${fmt(valeur / 1000)} k€ contre ${fmt(S.bilan.prixTerrain / 1000)} k€)`, "Estimation : surface existante × prix médian DVF de l'ancien. Une démolition-reconstruction n'est probablement pas rentable.", 'BD TOPO + DVF + bilan');
  }
  const recent = (S.permis?.ici || []).find(x => (x.surfHab || 0) + (x.surfLoc || 0) > (best?.sdp || 0) * 1.2 && x.etat !== 'annulé');
  if (recent) add('moyen', `Un permis déjà accordé ici créait plus de surface que le scénario (${fmt((recent.surfHab || 0) + (recent.surfLoc || 0))} m², ${recent.date})`, 'La commune a déjà accepté plus : les règles ont changé depuis, ou une règle est mal lue.', `Sitadel, n° ${recent.numero}`);
  return out;
}

// ---------- 2. Annexes PDF : on y cherche l'adresse, la parcelle et les voisins ----------
const PRIORITE = [/liste_sup|tableau_sup/, /patrimoine|remarquable/, /oap/, /info_surf_27|peb|bruit/, /info_surf_14|acoustique/, /charte/, /info_surf_16|archeo/, /zac|dup|info_surf_0[24]/, /info_surf/, /annexe/];
export async function lireAnnexes(S, onProgress) {
  const wm = S.gpu?.details?.writingMaterials || {};
  const part = S.zone?.properties?.partition || S.gpu?.prescriptions?.[0]?.properties?.partition;
  const id = S.zone?.properties?.gpu_doc_id || S.gpu?.docs?.[0]?.gpu_doc_id;
  const docs = Object.keys(wm).filter(f => !/_reglement_\d|reglement_graphique|plan_|procedure|rapport|padd/.test(f))
    .map(f => ({ f, rang: PRIORITE.findIndex(re => re.test(f)) })).filter(x => x.rang >= 0).sort((a, b) => a.rang - b.rang).slice(0, 8);
  const p = S.parcel.properties;
  const label = (S.label || '').replace(/\s+\d{5}.*$/, '');
  const rue = /^\d+\s*(?:bis|ter)?\s+(.+)$/i.exec(label)?.[1];
  const termes = [
    rue && { re: new RegExp(rue.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*'), 'i'), quoi: 'la rue' },
    { re: new RegExp(`\\b${p.section.replace(/^0+/, '')}\\s*[-n°]*\\s*0*${parseInt(p.numero, 10)}\\b`), quoi: 'la parcelle' },
    S.zone && { re: new RegExp(`\\b${S.zone.properties.libelle}\\b`), quoi: 'la zone' },
    ...(S.patrimoine || []).filter(x => x.nom).map(x => ({ re: new RegExp(x.nom.replace(/^(?:église|école( primaire| maternelle)?|chapelle|mairie)\s+/i, '').split(/[\s-]+/).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('[\\s-]*'), 'i'), quoi: x.nom })),
  ].filter(Boolean);
  const res = [];
  for (const [i, d] of docs.entries()) {
    onProgress?.(i + 1, docs.length, d.f);
    const url = part && id ? `https://data.geopf.fr/annexes/gpu/documents/${encodeURIComponent(part)}/${encodeURIComponent(id)}/${encodeURIComponent(d.f)}` : wm[d.f];
    try {
      const h = await fetch(url, { method: 'HEAD' });
      const taille = +h.headers.get('content-length') || 0;
      if (!h.ok || taille > 15e6) { res.push({ doc: d.f, url, lu: false, raison: !h.ok ? 'inaccessible' : 'trop lourd' }); continue; }
      const pages = await pdfPages(url, null, 45000); // une annexe qui ne répond pas ne bloque pas la relecture
      const extraits = [];
      pages.forEach((t, k) => {
        const tt = t.replace(/\s+/g, ' ');
        for (const tm of termes) { const m = tm.re.exec(tt); if (m && extraits.length < 6) extraits.push({ page: k + 1, quoi: tm.quoi, texte: tt.slice(Math.max(0, m.index - 220), m.index + 280) }); }
      });
      res.push({ doc: d.f, url, lu: true, pages: pages.length, texteVide: pages.join('').trim().length < 200, extraits });
    } catch (e) { res.push({ doc: d.f, url, lu: false, raison: e.message }); }
  }
  return res;
}

// ---------- 3. Relecteur Claude ----------
const SCHEMA = {
  type: 'object', additionalProperties: false, required: ['confiance', 'resume', 'doutes'],
  properties: {
    confiance: { type: 'string', enum: ['bonne', 'moyenne', 'faible'] },
    resume: { type: 'string' },
    doutes: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['gravite', 'point', 'pourquoi', 'source', 'a_faire'], properties: {
      gravite: { type: 'string', enum: ['fort', 'moyen', 'faible'] }, point: { type: 'string' }, pourquoi: { type: 'string' }, source: { type: 'string' }, a_faire: { type: 'string' } } } },
  },
};
export async function relecteurIA(apiKey, dossier, ctrl, annexes) {
  const system = "Tu es le relecteur d'une étude de faisabilité immobilière produite automatiquement. Ton seul rôle : trouver ce qui cloche avant qu'un promoteur s'appuie dessus. Croise les éléments du dossier entre eux (résultat du calcul contre bâti existant, règles lues contre leurs citations, prescriptions contre leur libellé, bilan contre valeur de l'existant, permis passés contre scénario, extraits d'annexes contre conclusions). Tu reçois aussi les contrôles automatiques déjà faits : confirme-les, nuance-les ou ajoute ce qu'ils ont raté, sans les répéter mot pour mot. Chaque doute cite sa source exacte (règle et page, donnée, annexe et page). N'invente rien : si un point ne peut pas être tranché avec le dossier, dis ce qu'il faut demander et à qui (mairie, ABF, géomètre). Français simple, phrases courtes. resume : 2 ou 3 phrases sur la fiabilité globale de l'étude.";
  const user = JSON.stringify({ dossier, controles_automatiques: ctrl, annexes: annexes.filter(a => a.lu && a.extraits?.length).map(a => ({ document: a.doc, extraits: a.extraits })) }).slice(0, 300000);
  return askClaude(apiKey, { system, user, schema: SCHEMA, effort: 'high' });
}

// ---------- 3. Orientation d'aménagement (OAP) qui couvre le terrain ----------
// Le périmètre vient du Géoportail (prescription 18) ; le contenu se lit dans le PDF des OAP :
// nombre de logements, densité, surface. Ces chiffres fixent le programme attendu.
export async function lireOAP(S) {
  const pres = (S.gpu?.prescriptions || []).filter(p => p.geometry && /Polygon/.test(p.geometry.type) && (p.properties.typepsc === '18' || /orientation d.am[ée]nagement|\bOAP\b/i.test(`${p.properties.libelle} ${p.properties.txt}`)));
  if (!pres.length) return null;
  // l'OAP qui recouvre le plus le terrain
  const cand = pres.map(p => { let a = 0; try { const i = turf.intersect(turf.featureCollection([S.parcel, p])); a = i ? turf.area(i) : 0; } catch {} return { p, a, tot: turf.area(p) }; }).sort((x, y) => y.a - x.a)[0];
  if (!cand || cand.a < 20) return null;
  const q = cand.p.properties, nom = (q.txt || q.libelle || '').trim();
  const out = { nom, aireTotale: cand.tot, aireSurTerrain: cand.a, partDeLOAP: cand.a / cand.tot, partDuTerrain: cand.a / S.parcelArea };
  const wm = S.gpu?.details?.writingMaterials || {};
  const part = q.partition || S.zone?.properties?.partition, id = q.gpu_doc_id || S.zone?.properties?.gpu_doc_id;
  const f = Object.keys(wm).find(n => /oap|orientation/i.test(n) && /\.pdf$/i.test(n));
  if (!f) return { ...out, lu: false, raison: 'PDF des OAP absent du Géoportail' };
  out.url = part && id ? `https://data.geopf.fr/annexes/gpu/documents/${encodeURIComponent(part)}/${encodeURIComponent(id)}/${encodeURIComponent(f)}` : wm[f];
  let pages;
  try { pages = await pdfPages(out.url, null, 60000); } catch (e) { return { ...out, lu: false, raison: e.message }; }
  // pages qui parlent de cette OAP : « OAP5 », « OAP n° 5 », « OAP 5 »…
  const num = /(\d+)\s*$/.exec(nom)?.[1];
  const re = num ? new RegExp(`\\b(?:OAP|orientation[^.]{0,40}?)\\s*(?:n\\s*[°o]\\.?|num[ée]ro)?\\s*0*${num}\\b`, 'i') : nom.length > 3 ? new RegExp(nom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i') : null;
  if (!re) return { ...out, lu: true, pages: pages.length };
  const hits = pages.map((t, k) => ({ k, t: t.replace(/\s+/g, ' '), n: (t.replace(/\s+/g, ' ').match(new RegExp(re.source, 'gi')) || []).length })).filter(x => x.n).sort((a, b) => b.n - a.n || a.k - b.k);
  if (!hits.length) return { ...out, lu: true, pages: pages.length, trouve: false };
  // on lit la page la plus citée et ses deux suivantes (le programme est souvent sur la page d'après)
  const k0 = hits[0].k, txt = [k0, k0 + 1, k0 + 2].filter(k => k < pages.length).map(k => pages[k].replace(/\s+/g, ' ')).join(' ');
  const nombre = x => parseFloat(String(x).replace(/\s/g, '').replace(',', '.'));
  const mLog = /(\d{1,4})\s*(?:nouveaux\s+)?(?:logements|habitations|maisons|lots)\b(?!\s*(?:\/|par|à l.)\s*(?:ha|hectare))/i.exec(txt);
  const mDens = /(\d{1,3}(?:[.,]\d)?)\s*(?:logements|lgts?|log\.?|logts)\s*(?:\/|par|à l.)\s*(?:ha|hectare)/i.exec(txt);
  const mInd = /(\d{1,3})\s*%\s*(?:de\s+)?(?:logements?\s+)?individuels?/i.exec(txt), mCol = /(\d{1,3})\s*%\s*(?:de\s+)?(?:logements?\s+)?collectifs?/i.exec(txt);
  const typologie = mInd && +mInd[1] >= 90 ? 'individuel' : mCol && +mCol[1] >= 90 ? 'collectif' : (mInd || mCol || /individuels?\s+group|interm[ée]diaire/i.test(txt)) ? 'mixte' : /logements?\s+individuels?|maisons?\s+individuelles?/i.test(txt) ? 'individuel' : null;
  const mSurf = /(\d{1,3}(?:[\s.]\d{3})+|\d{3,6})\s*m[²2]/i.exec(txt) || /(\d+(?:[.,]\d+)?)\s*(?:ha|hectares?)\b/i.exec(txt);
  const ctx = m => m ? txt.slice(Math.max(0, m.index - 140), m.index + 180) : null;
  // ce que l'OAP impose (accès, franges, eau, liaisons) : phrases prescriptives des pages lues
  const exigences = [];
  for (const ph of txt.replace(/[’‘`]/g, "'").split(/(?<=[.;:!])\s+|\s[•▪●■-]\s/)) {
    const p2 = ph.trim();
    if (p2.length < 40 || p2.length > 400 || /\.{5,}/.test(p2)) continue;
    if (/\b(?:doit|doivent|devra|devront|sera|seront|impos|obligatoire|interdit|à cr[ée]er|à pr[ée]server|à maintenir|à am[ée]nager|à conserver|à planter|pr[ée]voir)\b/i.test(p2)
      && /acc[eè]s|desserte|voie|liaison|chemin|frange|haie|plantation|lisi[eè]re|paysag|eaux? pluvial|bassin|noue|ruissel|stationnement|recul|vue|hauteur|espace (?:vert|public)|cheminement|carrefour|sortie/i.test(p2)
      && !exigences.some(e => e.slice(0, 60) === p2.slice(0, 60))) exigences.push(p2);
    if (exigences.length >= 8) break;
  }
  return {
    exigences,
    ...out, lu: true, pages: pages.length, trouve: true, page: k0 + 1,
    logements: mLog ? +mLog[1] : null, densite: mDens ? nombre(mDens[1]) : null, typologie,
    surfaceTexte: mSurf ? mSurf[0] : null,
    extrait: ctx(mLog) || ctx(mDens) || txt.slice(0, 320),
  };
}
