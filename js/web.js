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
async function laissezPasser(cfg, neuf) {
  if (cfg.cle) return null; // clé du visiteur : pas besoin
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
