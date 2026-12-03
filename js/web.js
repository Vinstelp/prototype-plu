import { lireBande } from './rules.js?v=1796332950';
// Recherche web (Exa) : une passe « deep » large sur l'adresse, puis 2 à 4 recherches ciblées
// sur ce qu'elle signale et sur ce que le site a repéré. Exa refuse les appels directs depuis un
// navigateur (CORS) : on passe par un relais (Cloudflare Worker, voir worker/exa-relais.js).
// La clé Exa est un secret du relais ; une clé saisie dans le navigateur, si présente, la remplace.

const CATS = ['urbanisme', 'risque naturel', 'patrimoine', 'servitude', 'projet public', 'réseaux et accès', 'norme', 'permis', 'presse locale', 'autre'];
const SCHEMA = {
  type: 'object', required: ['elements', 'pistes'],
  properties: {
    elements: {
      type: 'array', maxItems: 15,
      items: {
        type: 'object', required: ['categorie', 'constat', 'impact_projet', 'source_url'],
        properties: {
          categorie: { type: 'string', enum: CATS },
          constat: { type: 'string', description: 'Ce que dit la source, en une ou deux phrases' },
          impact_projet: { type: 'string', description: 'Ce que cela change pour un projet de logements à cet endroit' },
          source_url: { type: 'string' },
        },
      },
    },
    pistes: { type: 'array', maxItems: 3, items: { type: 'string' }, description: 'Sujets locaux à creuser par une recherche ciblée (2 à 5 mots, sans le nom de la commune)' },
  },
};

export const promptLarge = lieu => `On lance une analyse PLU sur ${lieu}. Trouve-moi tous les éléments qui peuvent impacter un projet de construction de logements à cet endroit : règles d'urbanisme, risques (inondation, ruissellement, coulées de boue, nappe, cavités…), normes applicables, projets de la commune, servitudes, patrimoine, historique des permis, faits locaux relayés par la presse. Cite l'URL de chaque élément.`;
const SYSTEME = "Réponds en français. N'utilise que ce que disent les pages, cite l'URL de chaque élément, ne garde que ce qui concerne cette commune ou cette rue. Exclus les généralités nationales.";

// Clé publique du widget Cloudflare Turnstile (ce n'est pas un secret). Vide : pas de test, le relais décide.
const TURNSTILE_SITEKEY = '';

function scriptTurnstile() {
  if (window.turnstile) return Promise.resolve();
  return new Promise((ok, ko) => { const sc = document.createElement('script'); sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'; sc.onload = ok; sc.onerror = () => ko(new Error('test anti-robot indisponible')); document.head.appendChild(sc); });
}
// Test anti-robot invisible ; il ne s'affiche que si Cloudflare a un doute sur le visiteur
async function jetonTurnstile() {
  await scriptTurnstile();
  const div = document.createElement('div');
  div.style.cssText = 'position:fixed;right:12px;bottom:12px;z-index:9999';
  document.body.appendChild(div);
  try {
    return await new Promise((ok, ko) => window.turnstile.render(div, {
      sitekey: TURNSTILE_SITEKEY, appearance: 'interaction-only', language: 'fr',
      callback: ok, 'error-callback': () => ko(new Error('test anti-robot échoué')), 'expired-callback': () => ko(new Error('test anti-robot expiré')),
    }));
  } finally { div.remove(); }
}

// Laissez-passer du relais : obtenu une fois par heure grâce au test anti-robot
let pass = null;
export async function laissezPasser(cfg, neuf) {
  if (!neuf && pass && pass.exp > Date.now() / 1000 + 60) return pass.pass;
  if (!neuf) { try { const p = JSON.parse(sessionStorage.getItem('exaPass')); if (p?.exp > Date.now() / 1000 + 60) { pass = p; return p.pass; } } catch {} }
  const token = TURNSTILE_SITEKEY ? await jetonTurnstile() : '';
  let r;
  try { r = await fetch(cfg.relais.replace(/\/+$/, '') + '/pass', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token }) }); }
  catch (e) { throw new Error('relais injoignable'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 404) j.pass = null; // ancien relais sans protection
  else if (!r.ok) throw new Error(j.error || `laissez-passer refusé (${r.status})`);
  pass = { pass: j.pass, exp: j.exp || Date.now() / 1000 + 3600 };
  try { sessionStorage.setItem('exaPass', JSON.stringify(pass)); } catch {}
  return pass.pass;
}

async function appel(cfg, chemin, corps, encore = true) {
  const p = await laissezPasser(cfg);
  let r;
  try {
    r = await fetch(cfg.relais.replace(/\/+$/, '') + chemin, { method: 'POST', headers: { 'content-type': 'application/json', ...(cfg.cle ? { 'x-exa-key': cfg.cle } : {}), ...(p ? { 'x-pass': p } : {}) }, body: JSON.stringify(corps) });
  } catch (e) { throw new Error('relais injoignable (adresse du relais ou réseau)'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && /laissez-passer/.test(j.error || '') && encore) { await laissezPasser(cfg, true); return appel(cfg, chemin, corps, false); }
  if (r.status === 401 || r.status === 403) throw new Error(j.error || 'clé Exa refusée');
  if (!r.ok) throw new Error(j.error || `erreur Exa ${r.status}`);
  return j;
}

const sortie = j => { const c = j.output?.content; if (typeof c !== 'string') return c || {}; try { return JSON.parse(c); } catch { return {}; } };
const cout = j => j.costDollars?.total || 0;

// Sujets que le site lui-même a repérés et que la presse ou les études peuvent préciser
function sujetsDuSite(S) {
  const t = [];
  const eau = (S.constats || []).some(c => c.domaine === 'Eau' && c.gravite !== 'info') || S.risques?.catnat?.length || S.ruiss?.traverse || S.ruiss?.axeProche;
  if (eau) t.push('inondation ruissellement coulée de boue');
  if ((S.risques?.cavites?.length || S.risques?.mvt?.length)) t.push('cavités effondrement');
  return t;
}

const cache = new Map();

// cfg { relais, cle } ; ctx { lieu, commune, dep } ; S : état de l'analyse (lu au moment des recherches ciblées)
export async function rechercheWeb(cfg, ctx, getS, onEtape) {
  const k = `${ctx.lieu}|${ctx.commune}`;
  if (cache.has(k)) return cache.get(k);
  const t0 = performance.now();
  const res = { elements: [], recherches: [], cout: 0, duree: 0, prompt: promptLarge(ctx.lieu) };

  onEtape?.('Recherche web large…');
  const d = await appel(cfg, '/search', { query: res.prompt, type: 'deep', systemPrompt: SYSTEME, outputSchema: SCHEMA, numResults: 10, contents: { highlights: true } });
  const o = sortie(d);
  res.cout += cout(d);
  res.elements = (o.elements || []).filter(e => typeof e?.constat === 'string' && typeof e.source_url === 'string' && /^https?:\/\//.test(e.source_url));
  const vues = new Set(res.elements.map(e => e.source_url));

  const S = getS();
  const sujets = [...new Set([...sujetsDuSite(S || {}), ...(o.pistes || [])].map(s => s.trim()).filter(Boolean))].slice(0, 4);
  if (sujets.length < 2) sujets.push('projet urbanisme délibération conseil municipal');
  onEtape?.(`Recherche web ciblée : ${sujets.length} sujet(s)…`);
  const rs = await Promise.allSettled(sujets.map(s => appel(cfg, '/search', {
    query: `${s} ${ctx.commune}${ctx.dep ? ` (${ctx.dep})` : ''}`, type: 'auto', numResults: 5,
    systemPrompt: SYSTEME, contents: { highlights: { maxCharacters: 400 } },
  })));
  rs.forEach((r, i) => {
    if (r.status !== 'fulfilled') { res.recherches.push({ sujet: sujets[i], resultats: [], erreur: r.reason?.message }); return; }
    res.cout += cout(r.value);
    const nom = ctx.commune.toLowerCase();
    const resultats = (r.value.results || [])
      .filter(x => !vues.has(x.url))
      .map(x => ({ titre: x.title || x.url, url: x.url, date: x.publishedDate?.slice(0, 10) || null, extrait: (x.highlights || []).join(' … ').replace(/\s+/g, ' ').trim() }))
      .filter(x => `${x.titre} ${x.extrait} ${x.url}`.toLowerCase().includes(nom.split(/[-\s]/)[0])) // ne garde que ce qui parle de la commune
      .slice(0, 3);
    resultats.forEach(x => vues.add(x.url));
    res.recherches.push({ sujet: sujets[i], resultats });
  });
  res.duree = Math.round((performance.now() - t0) / 1000);
  cache.set(k, res);
  return res;
}

// ---------- Partie non prédéfinie : combler les trous de l'analyse ----------
// Le code sait ce qu'il n'a pas trouvé (règles non lues, document absent, zonage du PPR, points « à vérifier »).
// Pour chaque trou, une recherche Exa ciblée avec un schéma de réponse ; les valeurs reviennent marquées « lu sur le web ».
const NUM = d => ({ type: 'number', description: `${d} ; -1 si les sources ne le disent pas` });
const SCH_REGLES = {
  type: 'object', required: ['zone_trouvee', 'logements_autorises', 'hauteur_m', 'emprise_pct', 'recul_voie_m', 'recul_limites_m', 'stationnement_par_logement', 'logement_social_pct', 'resume', 'sources'],
  properties: {
    zone_trouvee: { type: 'boolean', description: 'true seulement si une source donne le règlement de cette zone précise du PLU de cette commune' },
    logements_autorises: { type: 'string', enum: ['oui', 'sous conditions', 'non', 'inconnu'] },
    hauteur_m: NUM('Hauteur maximale des constructions en mètres'),
    emprise_pct: NUM("Emprise au sol maximale en %, 0 si elle n'est pas réglementée"),
    recul_voie_m: NUM("Recul minimal par rapport aux voies en mètres, 0 si implantation à l'alignement"),
    recul_limites_m: NUM('Recul minimal aux limites séparatives en mètres, 0 si implantation sur limite autorisée'),
    stationnement_par_logement: NUM('Places de stationnement exigées par logement'),
    logement_social_pct: NUM('Part de logements sociaux imposée en %'),
    resume: { type: 'string', description: 'Vocation de la zone, puis ses règles clés en 2 ou 3 phrases, avec les conditions' },
    sources: { type: 'array', items: { type: 'string' }, description: 'URL des pages utilisées' },
  },
};
const SCH_QUESTION = {
  type: 'object', required: ['reponse', 'explication', 'sources'],
  properties: {
    reponse: { type: 'string', enum: ['oui', 'non', 'en partie', 'inconnu'] },
    explication: { type: 'string', description: 'Réponse précise en 1 à 3 phrases, propre à cette commune ou cette adresse' },
    sources: { type: 'array', items: { type: 'string' }, description: 'URL des pages utilisées' },
  },
};
const SCH_TA = {
  type: 'object', required: ['taux_pct', 'secteur_majore', 'explication', 'sources'],
  properties: {
    taux_pct: { type: 'number', description: "Taux de la part communale (ou intercommunale) de la taxe d'aménagement applicable à cette adresse, en %. -1 si inconnu" },
    secteur_majore: { type: 'string', enum: ['oui', 'non', 'inconnu'], description: 'La commune a-t-elle des secteurs à taux majoré qui couvrent cette adresse ?' },
    participations: { type: 'string', description: "Projet urbain partenarial (PUP), ZAC ou autre participation demandée aux constructeurs dans ce secteur ; « aucune trouvée » sinon" },
    plh: { type: 'string', description: "Programme local de l'habitat de l'intercommunalité : période, objectifs de logements et de logements sociaux pour la commune ; « non trouvé » sinon" },
    explication: { type: 'string', description: 'Taux, date de la délibération, secteurs : en 1 à 3 phrases' },
    sources: { type: 'array', items: { type: 'string' }, description: 'URL des pages utilisées' },
  },
};
const SYSTEME_TROU = "Réponds en français à partir des seules pages trouvées. Si aucune page ne parle précisément de cette commune ou de cette zone, dis-le (zone_trouvee false, reponse inconnu, valeurs -1). Ne donne jamais une règle d'une autre commune ou d'une autre zone.";

// Trous repérés par l'analyse (S : état de l'analyse)
export function trous(S) {
  const t = [], p = S.parcel.properties, z = S.zone?.properties || {}, r = S.rules || {};
  const commune = `${p.nom_com} (${p.code_dep})`;
  const defaut = k => /défaut|valeur type|^Écarté/i.test(r[k + 'Source'] || '');
  const nbDef = ['hauteur', 'ces', 'reculVoie', 'reculLimites'].filter(defaut).length;
  if (z.libelle && !['rnu', 'cc'].includes(r.origine) && !S.gpu?.cc && (nbDef >= 2 || ['zone-introuvable', 'pas-de-pdf', 'erreur'].includes(S.rulesState)))
    t.push({ cle: 'regles', titre: `Règles de la ${/^zone/i.test(z.libelle) ? '' : 'zone '}${z.libelle}`.replace('la Zone', 'la zone'), pourquoi: S.rulesState === 'ok-motifs' ? `${nbDef} règles sur 4 non trouvées dans le règlement` : 'règlement illisible ou zone absente du PDF',
      query: `Règlement du PLU de ${commune}${S.gpu?.details?.title ? ` (${S.gpu.details.title})` : ''}, zone ${z.libelle}${z.libelong ? ` « ${z.libelong} »` : ''} : vocation de la zone, hauteur maximale, emprise au sol, implantation par rapport aux voies et aux limites séparatives, stationnement, logements sociaux. Donne les valeurs chiffrées de cette zone.`,
      schema: SCH_REGLES });
  if (!S.gpu?.docs?.length && S.gpu?.rnu === false)
    t.push({ cle: 'document', titre: "Document d'urbanisme absent du Géoportail", pourquoi: "la commune n'est pas au RNU mais aucun document n'est en ligne",
      query: `Quel document d'urbanisme s'applique à ${commune} : PLU, PLU intercommunal ou carte communale ? Est-il approuvé, à quelle date, et où le consulter ?`, schema: SCH_QUESTION });
  // Logements sociaux : le statut SRU de la commune (taux, carence) et le PLH ne sont dans aucune base nationale à jour
  if (['probable', 'à vérifier'].includes(S.sru?.soumise))
    t.push({ cle: 'sru', titre: 'Logements sociaux : statut SRU de la commune et PLH', pourquoi: S.sru.soumise === 'probable' ? 'commune a priori soumise à la loi SRU : taux et carence inconnus' : 'commune peut-être soumise à la loi SRU',
      query: `${commune} : la commune est-elle soumise à l'article 55 de la loi SRU ? Quel est son taux de logements sociaux, est-elle déficitaire ou carencée (arrêté de carence, bilan triennal 2023-2025) ? Le PLU, une OAP ou le programme local de l'habitat (PLH)${S.sru.epci ? ` de ${S.sru.epci}` : ''} imposent-ils une part de logements sociaux dans les opérations privées, et à partir de quel seuil ?`, schema: SCH_QUESTION });
  for (const c of (S.constats || []).filter(c => c.ppr)) {
    t.push({ cle: 'ppr-' + c.ppr, titre: `Zonage du ${c.titre.toLowerCase()}`, pourquoi: 'le plan de prévention s\'applique mais sa zone sur la parcelle est inconnue',
      query: `${c.titre} de ${commune}${c.source.split(' : ')[1] ? ` (${c.source.split(' : ')[1]})` : ''} : quelle zone (rouge, bleue…) couvre ${S.label || 'la ' + D_ref(p)}, et que permet-elle pour des logements neufs ?`, schema: SCH_QUESTION });
    break;
  }
  for (const c of (S.constats || []).filter(c => /à vérifier/.test(c.titre)).slice(0, 2)) {
    const q = /Montagne/.test(c.titre) ? `La commune de ${commune} est-elle classée en zone de montagne au titre de la loi Montagne ?`
      : /50 pas/.test(c.titre) ? `La zone des cinquante pas géométriques couvre-t-elle ${S.label || 'le centre'} à ${commune} ?` : null;
    if (q) t.push({ cle: 'verif-' + c.titre.slice(0, 20), titre: c.titre.replace(/\s*\(à vérifier\)/, ''), pourquoi: 'estimation du code à confirmer', query: q, schema: SCH_QUESTION });
  }
  // Taxe d'aménagement : le taux communal (1 à 5 %, jusqu'à 20 % en secteur majoré) n'est dans aucune API
  t.push({ cle: 'ta', titre: "Taxe d'aménagement, participations et PLH", pourquoi: 'le bilan suppose un taux type, la commune vote le sien',
    query: `Taxe d'aménagement à ${commune} : quel est le taux de la part communale (ou intercommunale) en vigueur, selon quelle délibération, et existe-t-il des secteurs à taux majoré${S.label ? ` couvrant ${S.label}` : ''} ? Existe-t-il un projet urbain partenarial (PUP) ou une ZAC dans ce secteur ? Que prévoit le programme local de l'habitat (PLH) de l'intercommunalité pour la commune ?`, schema: SCH_TA });
  // Réseaux : le zonage d'assainissement, l'eau potable et la défense incendie ne sont dans aucune API nationale
  t.push({ cle: 'reseaux', titre: 'Réseaux : assainissement, eaux pluviales, eau potable, incendie', pourquoi: 'souvent bloquant hors des centres, et absent des bases nationales',
    query: `${S.label || commune} : le secteur est-il en assainissement collectif ou non collectif selon le zonage d'assainissement ? La station d'épuration de ${commune} est-elle saturée ou en travaux, et des permis sont-ils refusés ou différés pour cette raison ? Qui a la compétence eaux pluviales (commune ou intercommunalité), une étude ou un schéma de gestion des eaux pluviales impose-t-il un débit de fuite ou des ouvrages pour ce secteur ? Le réseau d'eaux usées du secteur est-il unitaire (eaux usées et pluie mélangées) ou séparatif, et des travaux de mise en séparatif ou d'extension sont-ils prévus ? Cherche dans le schéma directeur d'assainissement, le dossier du zonage d'assainissement (y compris l'avis de l'Autorité environnementale), le rapport annuel du service de l'eau et les annexes sanitaires du PLU. Y a-t-il des limites liées à l'eau potable ou à la défense extérieure contre l'incendie ?`, schema: SCH_QUESTION });
  // Délibérations : ce que le conseil municipal a décidé récemment sur le PLU et ce secteur (modification, révision, ouverture, projet voisin)
  t.push({ cle: 'deliberations', titre: 'Décisions récentes du conseil municipal', pourquoi: "une modification ou une révision du PLU en cours peut changer la règle avant le permis",
    query: `${commune} : procès-verbaux et délibérations récentes du conseil municipal ou de l'intercommunalité sur le PLU (modification, révision, mise en compatibilité, ouverture à l'urbanisation)${z.libelle ? `, en particulier la zone ${z.libelle}` : ''}${S.oap?.nom ? ` et l'${S.oap.nom}` : ''}${S.label ? `, ou un projet près de ${S.label}` : ''}. Qu'est-ce qui a été décidé et à quelle date ?`, schema: SCH_QUESTION });
  // Zones humides et archéologie : inventaires locaux (SAGE, DREAL) et zones de présomption fixées par arrêté
  t.push({ cle: 'milieux', titre: 'Zones humides et archéologie', pourquoi: 'inventaires et arrêtés locaux, sans base nationale complète',
    query: `${commune}${S.label ? `, ${S.label}` : ''} : le terrain est-il dans une zone humide inventoriée (SAGE, DREAL, PLU) ? La commune a-t-elle une zone de présomption de prescription archéologique (ZPPA) fixée par arrêté du préfet de région, et couvre-t-elle ce secteur ?`, schema: SCH_QUESTION });
  // test à l'aveugle de l'agent : ni statut SRU ni PLH venus du code
  if (/[?&]aveugle\b/.test(globalThis.location?.search || '')) return t.filter(x => !['sru', 'ta'].includes(x.cle)).slice(0, 8);
  return t.slice(0, 8);
}
const D_ref = p => `parcelle ${String(p.section).replace(/^0+/, '')} ${parseInt(p.numero, 10)}`;

const cacheTrous = new Map();
export async function comblerTrous(cfg, liste, onUn) {
  const pause = ms => new Promise(r => setTimeout(r, ms));
  const res = await Promise.allSettled(liste.map(async (t, i) => {
    if (cacheTrous.has(t.query)) { const r = cacheTrous.get(t.query); onUn?.(r); return r; }
    // Exa limite à 10 requêtes par seconde, recherche web comprise : on étale les départs et on retente une fois
    await pause(i * 400);
    const q = { query: t.query, type: 'deep', systemPrompt: SYSTEME_TROU, outputSchema: t.schema, numResults: 6, contents: { highlights: true } };
    let j;
    try { j = await appel(cfg, '/search', q); } catch (e) { if (!/rate limit|429|requests per second/i.test(e.message)) throw e; await pause(2500 + i * 300); j = await appel(cfg, '/search', q); }
    const o = sortie(j);
    const r = { ...t, reponse: o, cout: cout(j), sources: (o.sources || []).filter(u => typeof u === 'string' && /^https?:\/\//.test(u)).slice(0, 4) };
    delete r.schema;
    cacheTrous.set(t.query, r); onUn?.(r);
    return r;
  }));
  return res.map((x, i) => x.status === 'fulfilled' ? x.value : { ...liste[i], schema: undefined, erreur: x.reason?.message });
}

// Valeurs du web à reprendre dans les règles (seulement là où le code n'a rien lu)
export function reglesDuWeb(rules, trou) {
  const o = trou?.reponse;
  if (!o?.zone_trouvee) return null;
  const src = `Lu sur le web (Exa), à vérifier dans le règlement : ${(o.resume || '').slice(0, 220)}${trou.sources[0] ? ` — ${trou.sources[0]}` : ''}`;
  const r = { ...rules }; let n = 0;
  const put = (k, v, min, max) => { if (typeof v === 'number' && v >= min && v <= max && /défaut|valeur type/i.test(r[k + 'Source'] || '')) { r[k] = v; r[k + 'Source'] = src; n++; } };
  put('hauteur', o.hauteur_m, 3, 80); put('ces', o.emprise_pct, 0, 100); put('reculVoie', o.recul_voie_m, 0, 40);
  // En ordre continu, le recul « aux limites » cité par le web vise souvent le fond de parcelle : on garde la mitoyenneté
  if (!(rules.urbain && /continu|mitoyen|lat[ée]ral|sur (?:les |une )?limites?/i.test(o.resume || ''))) put('reculLimites', o.recul_limites_m, 0, 30);
  put('stationnement', o.stationnement_par_logement, 0, 4); put('logementSocial', o.logement_social_pct, 0, 100);
  // Bande principale citée par le web : la hauteur trouvée ne vaut que dans la bande
  const bd = !r.bande && lireBande(o.resume || '');
  if (bd) { r.bande = bd.bande; r.bandeSource = bd.profondeurSupposee ? `Bande citée sans sa profondeur : 20 m retenus (valeur courante, à vérifier). ${src}` : src; if (bd.hb) { r.hauteurHorsBande = bd.hauteurHorsBande; r.hauteurHorsBandeSource = src; } n++; }
  if (o.logements_autorises === 'non') (r.notes = [...(r.notes || [])]).push(`D'après le web, la zone n'autorise pas les logements (${(o.resume || '').slice(0, 80)}) : à vérifier.`);
  return n || o.logements_autorises === 'non' ? r : null;
}
