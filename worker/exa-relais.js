// Relais Exa pour le prototype PLU (Cloudflare Worker).
// Exa refuse les appels directs depuis un navigateur (CORS). Ce relais reçoit la requête du site,
// la transmet à api.exa.ai avec la clé Exa (secret EXA_API_KEY), et renvoie la réponse.
//
// Protection : seul un vrai visiteur du site peut s'en servir.
// 1. Le site passe un test Cloudflare Turnstile invisible et envoie le jeton à /pass.
// 2. Le relais vérifie ce jeton auprès de Cloudflare (secret TURNSTILE_SECRET) et rend un laissez-passer
//    signé, valable 1 heure.
// 3. Chaque recherche doit présenter ce laissez-passer. Sans lui, le relais refuse.
// Un script qui imite le site ne peut pas obtenir de jeton Turnstile, donc pas de laissez-passer.
// Seules les recherches utilisées par le site passent (pas de mode agent, 10 résultats au plus).
//
// Secrets du Worker (Settings > Variables and Secrets) : EXA_API_KEY, TURNSTILE_SECRET.

const ORIGINES = ['https://vinstelp.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const TYPES = ['deep', 'deep-lite', 'auto', 'fast', 'lite', 'instant', 'neural', 'keyword'];
const DUREE = 3600; // laissez-passer : 1 heure

const enc = new TextEncoder();
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function signe(secret, texte) {
  const k = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64(await crypto.subtle.sign('HMAC', k, enc.encode(texte)));
}
async function passValide(secret, pass) {
  const [exp, sig] = String(pass || '').split('.');
  if (!exp || !sig || +exp < Date.now() / 1000) return false;
  return sig === await signe(secret, 'pass:' + exp);
}

export default {
  async fetch(req, env) {
    const origine = req.headers.get('Origin') || '';
    const autorise = ORIGINES.includes(origine);
    const cors = {
      'Access-Control-Allow-Origin': autorise ? origine : ORIGINES[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, x-exa-key, x-pass',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const json = (obj, status) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'content-type': 'application/json' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const chemin = new URL(req.url).pathname;
    if (!autorise) return json({ error: 'origine non autorisée' }, 403);
    if (req.method !== 'POST') return json({ error: 'méthode non autorisée' }, 405);

    // Étape 1 : échange d'un jeton Turnstile contre un laissez-passer
    if (chemin === '/pass') {
      if (!env.TURNSTILE_SECRET) return json({ pass: null, protection: false }, 200);
      const { token } = await req.json().catch(() => ({}));
      const f = new FormData();
      f.append('secret', env.TURNSTILE_SECRET); f.append('response', token || '');
      const ip = req.headers.get('CF-Connecting-IP'); if (ip) f.append('remoteip', ip);
      const v = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: f }).then(r => r.json()).catch(() => ({}));
      if (!v.success) return json({ error: 'vérification Turnstile refusée' }, 403);
      const exp = Math.floor(Date.now() / 1000) + DUREE;
      return json({ pass: `${exp}.${await signe(env.TURNSTILE_SECRET, 'pass:' + exp)}`, exp }, 200);
    }

    if (chemin !== '/search') return json({ error: 'chemin non autorisé' }, 404);

    // Une clé Exa envoyée par le navigateur (celle du visiteur) passe sans laissez-passer.
    const cleVisiteur = req.headers.get('x-exa-key');
    if (!cleVisiteur) {
      if (env.TURNSTILE_SECRET && !await passValide(env.TURNSTILE_SECRET, req.headers.get('x-pass'))) return json({ error: 'laissez-passer manquant ou expiré' }, 401);
      if (!env.EXA_API_KEY) return json({ error: 'clé Exa absente du relais' }, 500);
    }

    // Seules les recherches dont le site a besoin
    const corps = await req.json().catch(() => null);
    if (!corps || typeof corps.query !== 'string' || corps.query.length > 2000) return json({ error: 'requête invalide' }, 400);
    if (corps.type && !TYPES.includes(corps.type)) return json({ error: 'type de recherche non autorisé' }, 400);
    corps.numResults = Math.min(+corps.numResults || 10, 10);

    const r = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': cleVisiteur || env.EXA_API_KEY },
      body: JSON.stringify(corps),
    });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'content-type': r.headers.get('content-type') || 'application/json' } });
  },
};
