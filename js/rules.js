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
  logementSocial: 0, logementSocialSource: '',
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

let pdfjsPromise;
async function pdfjs() {
  pdfjsPromise ||= import(PDFJS).then(m => { m.GlobalWorkerOptions.workerSrc = PDFJS_WORKER; return m; });
  return pdfjsPromise;
}

// Texte des pages (avec progression)
export async function pdfPages(url, onProgress) {
  const lib = await pdfjs();
  const doc = await lib.getDocument({ url, disableAutoFetch: false, isEvalSupported: false }).promise;
  const pages = [];
  for (let i = 1; i <= doc.numPages; i++) {
    const p = await doc.getPage(i);
    const tc = await p.getTextContent();
    pages.push(tc.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('').replace(/[ \t]+/g, ' '));
    if (i % 10 === 0) onProgress?.(i, doc.numPages);
  }
  return pages;
}

// Pages qui concernent la zone (ex. "UCe1b" -> on cherche UCe1b, puis UCe1, puis UCe)
export function zonePages(pages, label, max = 45) {
  const variants = [];
  for (let l = label.length; l >= 2; l--) { const v = label.slice(0, l); if (!variants.includes(v)) variants.push(v); }
  for (const v of variants) {
    const re = new RegExp(`(^|[^A-Za-z0-9])${v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9]|$)`, 'g');
    const score = pages.map(t => (t.match(re) || []).length);
    if (score.reduce((a, b) => a + b, 0) < 3) continue;
    // fenêtre de pages consécutives la plus dense
    let bestI = 0, bestS = -1; const W = Math.min(max, pages.length);
    for (let i = 0; i + W <= pages.length; i++) {
      let s = 0; for (let k = i; k < i + W; k++) s += score[k];
      if (s > bestS) { bestS = s; bestI = i; }
    }
    // on resserre sur les pages qui citent la zone, plus 2 pages de marge
    const idx = []; for (let k = bestI; k < bestI + W; k++) if (score[k]) idx.push(k);
    const a = Math.max(0, idx[0] - 1), b = Math.min(pages.length - 1, idx[idx.length - 1] + 2);
    return { variante: v, debut: a + 1, fin: b + 1, texte: pages.slice(a, b + 1).map((t, k) => `\n[[page ${a + k + 1}]]\n${t}`).join('') };
  }
  return null;
}

// ---------- Sans IA : motifs ----------
export function regexRules(text) {
  const r = { ...DEFAULT_RULES, origine: 'motifs', notes: [] };
  const t = text.replace(/\s+/g, ' ');
  const pageOf = i => { const m = text.slice(0, text.indexOf(t.slice(i, i + 30).split(' ')[0], 0) + 1).match(/\[\[page (\d+)\]\]/g); return m ? m[m.length - 1].replace(/\D/g, '') : '?'; };
  const find = (re, key, conv = Number) => {
    const m = re.exec(t);
    if (m) { r[key] = conv(m[1].replace(',', '.')); r[key + 'Source'] = `Lu automatiquement : « ${m[0].slice(0, 110)}… »`; return true; }
    return false;
  };
  find(/hauteur (?:maximale|maximum|des constructions)[^.]{0,120}?(?:ne peut|ne doit|est limitée|est fixée|ne pourra)[^.]{0,60}?(\d{1,2}(?:[.,]\d)?)\s?(?:m\b|mètres)/i, 'hauteur');
  find(/emprise au sol[^.]{0,120}?(?:ne peut|ne doit|est limitée|ne pourra|maximale)[^.]{0,60}?(\d{1,2})\s?%/i, 'ces');
  find(/(?:voies?|emprises? publiques?|alignement)[^.]{0,160}?(?:recul|retrait)[^.]{0,60}?(?:minimum|minimal|au moins|d'au moins)?[^.]{0,20}?(\d{1,2}(?:[.,]\d)?)\s?(?:m\b|mètres)/i, 'reculVoie');
  find(/limites? séparatives?[^.]{0,160}?(?:au moins|minimum|minimale|ne peut être inférieure à)[^.]{0,40}?(\d{1,2}(?:[.,]\d)?)\s?(?:m\b|mètres)/i, 'reculLimites');
  find(/(?:pleine terre|espaces? verts?)[^.]{0,120}?(\d{1,2})\s?%/i, 'pleineTerre');
  if (/H\s?\/\s?2|moitié de la hauteur/i.test(t)) { r.prospectRatio = 0.5; r.entreBatimentsSource = 'Règle de prospect L ≥ H/2 trouvée dans le texte'; }
  return r;
}

// ---------- Avec Claude ----------
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['hauteur_max_m', 'emprise_sol_max_pct', 'recul_voie_m', 'recul_limites_m', 'distance_entre_batiments', 'pleine_terre_pct', 'stationnement_par_logement', 'recul_cours_eau_m', 'logement_social_pct', 'destinations_interdites', 'points_attention'],
  properties: Object.fromEntries([
    ['hauteur_max_m', 'number'], ['emprise_sol_max_pct', 'number'], ['recul_voie_m', 'number'], ['recul_limites_m', 'number'],
    ['pleine_terre_pct', 'number'], ['stationnement_par_logement', 'number'], ['recul_cours_eau_m', 'number'], ['logement_social_pct', 'number'],
  ].map(([k]) => [k, {
    type: 'object', additionalProperties: false, required: ['valeur', 'trouve', 'article', 'page', 'citation'],
    properties: { valeur: { type: 'number' }, trouve: { type: 'boolean' }, article: { type: 'string' }, page: { type: 'integer' }, citation: { type: 'string' } },
  }]).concat([
    ['distance_entre_batiments', {
      type: 'object', additionalProperties: false, required: ['ratio_hauteur', 'minimum_m', 'trouve', 'article', 'page', 'citation'],
      properties: { ratio_hauteur: { type: 'number' }, minimum_m: { type: 'number' }, trouve: { type: 'boolean' }, article: { type: 'string' }, page: { type: 'integer' }, citation: { type: 'string' } },
    }],
    ['destinations_interdites', { type: 'array', items: { type: 'string' } }],
    ['points_attention', { type: 'array', items: { type: 'string' } }],
  ])),
};

export async function claudeClient(apiKey) {
  const { default: Anthropic } = await import(SDK);
  return new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
}

// Appel commun : Claude Opus 5.5, réflexion adaptative, sortie JSON contrainte, repli serveur en cas de refus
export async function askClaude(apiKey, { system, user, schema, effort = 'medium', maxTokens = 16000 }) {
  const client = await claudeClient(apiKey);
  const params = {
    model: MODEL, max_tokens: maxTokens, system,
    thinking: { type: 'adaptive' },
    output_config: { effort, format: { type: 'json_schema', schema } },
    messages: [{ role: 'user', content: user }],
  };
  let res;
  try {
    res = await client.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' });
  } catch (e) {
    if (e?.status === 400) res = await client.messages.create(params); else throw e;
  }
  if (res.stop_reason === 'refusal') throw new Error("Claude a refusé la demande");
  const txt = res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  return JSON.parse(txt);
}

export async function aiRules(apiKey, zoneLabel, zp, docTitle) {
  const system = "Tu es instructeur des autorisations d'urbanisme. Tu lis un extrait de règlement de PLU et tu en tires les règles chiffrées applicables à une zone précise. Tu ne devines jamais : si une règle n'est pas écrite pour cette zone, mets trouve=false, valeur=0 et explique dans citation. Pour chaque valeur trouvée, donne l'article, la page (numéro indiqué par [[page N]]) et une citation courte (moins de 25 mots). Si plusieurs valeurs existent selon les secteurs ou les cas, prends celle qui s'applique au cas général d'un immeuble de logements dans la zone demandée et signale les variantes dans points_attention. Hauteur en mètres à l'égout ou à l'acrotère (précise lequel dans citation). distance_entre_batiments : ratio de la hauteur (0,5 pour L ≥ H/2) et minimum en mètres pour deux bâtiments sur un même terrain.";
  const user = `Document : ${docTitle || 'PLU'}\nZone de la parcelle : ${zoneLabel} (le texte peut utiliser la variante « ${zp.variante} »)\nPages ${zp.debut} à ${zp.fin} du règlement :\n${zp.texte.slice(0, 380000)}`;
  const j = await askClaude(apiKey, { system, user, schema: SCHEMA, effort: 'medium' });
  const r = { ...DEFAULT_RULES, origine: 'ia', notes: j.points_attention || [], interdits: j.destinations_interdites || [] };
  const put = (key, o) => { if (o?.trouve) { r[key] = o.valeur; r[key + 'Source'] = `${o.article || 'Article ?'}, p. ${o.page} : « ${o.citation} »`; } else if (o) { r[key + 'Source'] = `Non trouvé dans le règlement (${o.citation || 'pas de règle'}), valeur par défaut gardée`; } };
  put('hauteur', j.hauteur_max_m); put('ces', j.emprise_sol_max_pct); put('reculVoie', j.recul_voie_m); put('reculLimites', j.recul_limites_m);
  put('pleineTerre', j.pleine_terre_pct); put('stationnement', j.stationnement_par_logement); put('reculCoursEau', j.recul_cours_eau_m); put('logementSocial', j.logement_social_pct);
  const d = j.distance_entre_batiments;
  if (d?.trouve) { r.prospectRatio = d.ratio_hauteur; r.entreBatimentsMin = d.minimum_m; r.entreBatimentsSource = `${d.article}, p. ${d.page} : « ${d.citation} »`; }
  if (j.emprise_sol_max_pct && !j.emprise_sol_max_pct.trouve) { r.ces = 0; r.cesSource = "Pas d'emprise maximale écrite pour cette zone"; }
  return r;
}
