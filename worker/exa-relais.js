// Relais Exa pour le prototype PLU (Cloudflare Worker).
// Exa refuse les appels directs depuis un navigateur (CORS). Ce relais reçoit la requête du site,
// la transmet à api.exa.ai avec la clé Exa, et renvoie la réponse avec les bons en-têtes CORS.
// Il ne stocke rien. La clé vient de l'en-tête x-exa-key envoyé par le site, ou, à défaut,
// du secret EXA_API_KEY du Worker (Settings > Variables and Secrets).

const ORIGINES = ['https://vinstelp.github.io', 'http://localhost:8000', 'http://127.0.0.1:8000'];
const CHEMINS = ['/search', '/answer', '/contents'];

export default {
  async fetch(req, env) {
    const origine = req.headers.get('Origin') || '';
    const autorise = ORIGINES.includes(origine);
    const cors = {
      'Access-Control-Allow-Origin': autorise ? origine : ORIGINES[0],
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type, x-exa-key',
      'Access-Control-Max-Age': '86400',
      'Vary': 'Origin',
    };
    const json = (obj, status) => new Response(JSON.stringify(obj), { status, headers: { ...cors, 'content-type': 'application/json' } });

    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    const chemin = new URL(req.url).pathname;
    if (!autorise) return json({ error: 'origine non autorisée' }, 403);
    if (req.method !== 'POST' || !CHEMINS.includes(chemin)) return json({ error: 'chemin non autorisé' }, 404);

    const cle = req.headers.get('x-exa-key') || env.EXA_API_KEY;
    if (!cle) return json({ error: 'clé Exa manquante' }, 401);

    const r = await fetch('https://api.exa.ai' + chemin, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-api-key': cle },
      body: await req.text(),
    });
    return new Response(r.body, { status: r.status, headers: { ...cors, 'content-type': r.headers.get('content-type') || 'application/json' } });
  },
};
