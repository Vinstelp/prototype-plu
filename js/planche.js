// Planche de synthèse d'une page (paysage) : plan des contraintes, enveloppe 3D, scénarios, vigilance.
// Tout est dessiné en SVG à partir des géométries, pour s'imprimer net sans dépendre de la carte.
import { localFrame } from './geo.js?v=1796415267';
import { refTexte } from './data.js?v=1796415267';

const C = { bleu: '#0e4c6e', ciel: '#9fd3ef', vert: '#7cbf7a', orange: '#e0752d', gris: '#8d939b', grisC: '#c9cdd2', eau: '#1f6fd1', rouge: '#c8371e' };
const fmt = (n, d = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d });
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const rings = g => !g ? [] : g.type === 'Polygon' ? [g.coordinates[0]] : g.type === 'MultiPolygon' ? g.coordinates.map(p => p[0]) : [];
const holes = g => !g ? [] : g.type === 'Polygon' ? g.coordinates.slice(1) : g.type === 'MultiPolygon' ? g.coordinates.flatMap(p => p.slice(1)) : [];

// ---------- 1. Plan des contraintes ----------
export function plan(S, W, H, opts = {}) {
  const F = localFrame(S.parcel);
  const toXY = c => F.toXY(c);
  const pr = rings(S.parcel.geometry).map(r => r.map(toXY));
  const all = pr.flat(); const xs = all.map(p => p[0]), ys = all.map(p => p[1]);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 20);
  const k = Math.min(W * 0.8 / Math.max(Math.max(...xs) - Math.min(...xs), 15), H * 0.72 / Math.max(Math.max(...ys) - Math.min(...ys), 15));
  const P = ([x, y]) => [W / 2 + (x - cx) * k, H / 2 - (y - cy) * k];
  const path = (rs) => rs.map(r => 'M' + r.map(p => P(p).map(v => v.toFixed(1)).join(',')).join('L') + 'Z').join('');
  const geomPath = g => path([...rings(g), ...holes(g)].map(r => r.map(toXY)));
  const visible = f => turf.coordAll(f).some(c => { const [x, y] = P(toXY(c)); return x > -50 && x < W + 50 && y > -50 && y < H + 50; });
  let svg = `<defs><pattern id="hach" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="7" stroke="${C.ciel}" stroke-width="2.2"/></pattern>
    <marker id="fl" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${C.eau}"/></marker>
    <marker id="fb" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${C.bleu}"/></marker></defs>
    <rect width="${W}" height="${H}" fill="#f6f7f4"/>`;
  // rues : bande grise le long des côtés sur rue
  for (const e of (S.edges || []).filter(e => e.type === 'voie' && e.longueur > 3)) {
    const [a, b] = [P(toXY(e.A)), P(toXY(e.B))];
    svg += `<line x1="${a[0]}" y1="${a[1]}" x2="${b[0]}" y2="${b[1]}" stroke="#d9dbdf" stroke-width="${Math.max(14, 9 * k)}" stroke-linecap="round"/>`;
  }
  // bâti voisin et existant
  for (const f of (S.existant?.autour || []).filter(visible)) svg += `<path d="${geomPath(f.geometry)}" fill="${C.grisC}" stroke="${C.gris}" stroke-width=".6"/>`;
  // parcelle, bandes de recul (hachures), zone constructible
  svg += `<path d="${path(pr)}" fill="url(#hach)" stroke="none"/>`;
  if (S.buildable) svg += `<path d="${geomPath(S.buildable.geometry)}" fill="#d7eef9" stroke="${C.bleu}" stroke-width=".8" fill-rule="evenodd"/>`;
  for (const b of S.existant?.batiments || []) svg += `<path d="${geomPath(b.f.geometry)}" fill="${C.gris}" fill-opacity=".55" stroke="#555" stroke-width=".8" stroke-dasharray="3 2"/>`;
  svg += `<path d="${path(pr)}" fill="none" stroke="${C.bleu}" stroke-width="2.4" stroke-dasharray="7 4"/>`;
  // axes de ruissellement calculés sur le relief et points bas
  for (const a of S.ruiss?.axes || []) { const [p1, p2] = a.geometry.coordinates.map(c => P(toXY(c))); if (Math.max(p1[0], p2[0]) < -20 || Math.min(p1[0], p2[0]) > W + 20 || Math.max(p1[1], p2[1]) < -20 || Math.min(p1[1], p2[1]) > H + 20) continue;
    svg += `<line x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" stroke="${C.eau}" stroke-width="${Math.min(5, 1 + a.properties.acc / 40)}" stroke-linecap="round" opacity=".7"/>`; }
  for (const c of S.ruiss?.cuvettes || []) { const [x, y] = P(toXY(c.geometry.coordinates)); if (x > 0 && x < W && y > 0 && y < H) svg += `<circle cx="${x}" cy="${y}" r="5" fill="${C.eau}" fill-opacity=".25" stroke="${C.eau}"/>`; }
  // implantation retenue (parti)
  if (opts.blocs) for (const b of opts.blocs) svg += `<path d="${geomPath(b.geometry)}" fill="${C.orange}" fill-opacity=".8" stroke="#7a3410" stroke-width="1"/>`;
  // ruissellement : trois flèches dans le sens de la pente
  if (S.ter && S.ter.pente >= 1.5) {
    const a = S.ter.sensEau * Math.PI / 180, dx = Math.sin(a), dy = Math.cos(a), L = span * 0.35;
    for (const o of [-0.25, 0, 0.25]) {
      const ox = cx - dy * o * span, oy = cy + dx * o * span;
      const p1 = P([ox - dx * L, oy - dy * L]), p2 = P([ox + dx * L * 0.4, oy + dy * L * 0.4]);
      svg += `<line x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" stroke="${C.eau}" stroke-width="3" marker-end="url(#fl)" opacity=".9"/>`;
    }
  }
  // accès : flèche depuis le plus long côté sur rue
  const acc = (S.edges || []).filter(e => e.type === 'voie').sort((a, b) => b.longueur - a.longueur)[0];
  let accTxt = '';
  if (acc) {
    const [ax, ay] = toXY(acc.A), [bx, by] = toXY(acc.B), mx = (ax + bx) / 2, my = (ay + by) / 2;
    let nx = -(by - ay), ny = bx - ax; const n = Math.hypot(nx, ny); nx /= n; ny /= n;
    if (Math.hypot(mx + nx - cx, my + ny - cy) > Math.hypot(mx - nx - cx, my - ny - cy)) { nx = -nx; ny = -ny; }
    const p1 = P([mx - nx * 9, my - ny * 9]), p2 = P([mx + nx * 4, my + ny * 4]);
    svg += `<line x1="${p1[0]}" y1="${p1[1]}" x2="${p2[0]}" y2="${p2[1]}" stroke="${C.bleu}" stroke-width="3" marker-end="url(#fb)"/>`;
    accTxt = `<g transform="translate(${Math.min(W - 120, Math.max(4, p1[0] - 55))},${Math.min(H - 30, Math.max(4, p1[1] + 6))})"><rect width="112" height="22" fill="#fff" stroke="${C.bleu}"/><text x="56" y="15" text-anchor="middle" font-size="10" font-weight="700" fill="${C.bleu}">Accès à organiser</text></g>`;
  }
  // étiquette de la zone constructible
  const surf = S.buildable ? turf.area(S.buildable) : 0;
  const c0 = P(toXY(turf.pointOnFeature(S.buildable || S.parcel).geometry.coordinates));
  svg += `<text x="${c0[0]}" y="${c0[1] - 4}" text-anchor="middle" font-size="12" font-weight="700" fill="${C.bleu}">${surf ? 'Espace constructible' : 'Aucun espace libre'}</text>
    <text x="${c0[0]}" y="${c0[1] + 10}" text-anchor="middle" font-size="10" fill="${C.bleu}">${surf ? `${fmt(surf)} m² au sol, avant emprise max` : 'après reculs'}</text>`;
  svg += accTxt;
  if (opts.blocs && S.ter && S.ter.pente >= 2) { // jardins en bas de pente
    const a = S.ter.sensEau * Math.PI / 180, q = P([cx + Math.sin(a) * span * 0.42, cy + Math.cos(a) * span * 0.42]);
    svg += `<g transform="translate(${Math.max(4, Math.min(W - 124, q[0] - 60))},${Math.max(4, Math.min(H - 26, q[1] - 11))})"><rect width="120" height="22" fill="#eef6ea" stroke="${C.vert}"/><text x="60" y="15" text-anchor="middle" font-size="10" font-weight="700" fill="#2e6a48">Jardins, pleine terre</text></g>`;
  }
  if (opts.soleil) svg += `<g transform="translate(18,${H - 34})"><circle r="7" fill="#f4c542"/>${[...Array(8)].map((_, i) => { const t = i * Math.PI / 4; return `<line x1="${Math.cos(t) * 9}" y1="${Math.sin(t) * 9}" x2="${Math.cos(t) * 12}" y2="${Math.sin(t) * 12}" stroke="#d9a300" stroke-width="1.5"/>`; }).join('')}<text x="16" y="4" font-size="9.5" fill="#8a6500">Sud, soleil</text></g>`;
  const cn = eauCatnat(S);
  if ((!S.ter || S.ter.pente < 1.5) && (cn.length || S.ruiss?.axeProche)) svg += `<g transform="translate(${W - 150},8)"><rect width="142" height="34" fill="#fff" stroke="${C.orange}"/><text x="71" y="15" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.orange}">Ruissellement : risque</text><text x="71" y="28" text-anchor="middle" font-size="9.5" fill="${C.orange}">à localiser${cn.length ? `, ${cn.length} arrêté(s) CatNat` : ''}</text></g>`;
  if (S.ter && S.ter.pente >= 1.5) svg += `<g transform="translate(${W - 150},8)"><rect width="142" height="34" fill="#fff" stroke="${C.eau}"/><text x="71" y="15" text-anchor="middle" font-size="10.5" font-weight="700" fill="${C.eau}">Ruissellement vers ${esc(S.ter.sensEauTexte)}</text><text x="71" y="28" text-anchor="middle" font-size="9.5" fill="${C.eau}">pente ${fmt(S.ter.pente, 1)} %, ${fmt(S.ter.denivele, 1)} m</text></g>`;
  // nord et échelle
  const sc = [10, 20, 50, 100].find(v => v * k > 50) || 100;
  svg += `<g transform="translate(${W - 22},${H - 58})"><path d="M0,-14L6,6L0,2L-6,6Z" fill="#222"/><text y="18" text-anchor="middle" font-size="10" font-weight="700">N</text></g>
    <g transform="translate(10,${H - 12})"><line x1="0" y1="0" x2="${sc * k}" y2="0" stroke="#222" stroke-width="2"/><text x="${sc * k / 2}" y="-4" text-anchor="middle" font-size="9">${sc} m</text></g>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" style="font-family:var(--sans,system-ui,sans-serif)">${svg}</svg>`;
}

// ---------- 2. Vue axonométrique ----------
export function axo(S, etages, W, H, opts = {}) {
  const F = localFrame(S.parcel);
  const cos = Math.cos(Math.PI / 6), sin = Math.sin(Math.PI / 6);
  const rot = (opts.rot ?? 35) * Math.PI / 180;
  const iso = ([x, y], z = 0) => { const X = x * Math.cos(rot) - y * Math.sin(rot), Y = x * Math.sin(rot) + y * Math.cos(rot); return [(X - Y) * cos, -(X + Y) * sin - z]; };
  const depth = ([x, y]) => { const X = x * Math.cos(rot) - y * Math.sin(rot), Y = x * Math.sin(rot) + y * Math.cos(rot); return X + Y; };
  const pr = rings(S.parcel.geometry).map(r => r.map(c => F.toXY(c)));
  const Hm = S.rules.hauteur || 10;
  const pts = pr.flat().flatMap(p => [iso(p, 0), iso(p, Hm)]);
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const k = Math.min(W * 0.82 / (Math.max(...xs) - Math.min(...xs) || 1), H * 0.78 / (Math.max(...ys) - Math.min(...ys) || 1));
  const ox = W / 2 - (Math.max(...xs) + Math.min(...xs)) / 2 * k, oy = H / 2 - (Math.max(...ys) + Math.min(...ys)) / 2 * k + (opts.small ? 0 : 10);
  const S2 = (p, z) => { const [a, b] = iso(p, z); return [ox + a * k, oy + b * k]; };
  const poly = (r, z, attrs) => `<path d="M${r.map(p => S2(p, z).map(v => v.toFixed(1)).join(',')).join('L')}Z" ${attrs}/>`;
  const faces = []; // [profondeur, svg]
  const prism = (r, z0, z1, fill, stroke, op = 1, dash = '') => {
    for (let i = 0; i < r.length - 1; i++) {
      const a = r[i], b = r[i + 1];
      const quad = [S2(a, z0), S2(b, z0), S2(b, z1), S2(a, z1)];
      faces.push([-(depth(a) + depth(b)) / 2 + z0 * 0.001, `<path d="M${quad.map(q => q.map(v => v.toFixed(1)).join(',')).join('L')}Z" fill="${fill}" fill-opacity="${op}" stroke="${stroke}" stroke-width=".7" ${dash}/>`]);
    }
    faces.push([-Math.min(...r.map(depth)) - 1e3 + z1 * 0.01, poly(r, z1, `fill="${fill}" fill-opacity="${op}" stroke="${stroke}" stroke-width=".7" ${dash}`)]);
  };
  let svg = `<rect width="${W}" height="${H}" fill="${opts.small ? '#fff' : '#f6f7f4'}"/>`;
  svg += pr.map(r => poly(r, 0, `fill="#e3f1df" stroke="${C.bleu}" stroke-width="${opts.small ? 1 : 1.6}" stroke-dasharray="6 3"`)).join('');
  if (S.buildable && !opts.small) svg += rings(S.buildable.geometry).map(r => poly(r.map(c => F.toXY(c)), 0, `fill="#cfe7c9" stroke="${C.vert}" stroke-width="1"`)).join('');
  // voisins (petits volumes gris) pour le contexte
  if (!opts.small) for (const f of (S.existant?.autour || []).slice(0, 40)) {
    const r = rings(f.geometry)[0]; if (!r) continue; const rr = r.map(c => F.toXY(c));
    if (rr.some(p => Math.hypot(p[0], p[1]) > 90)) continue;
    prism(rr, 0, Math.min(f.properties.hauteur || 6, 25), '#d5d8dc', '#9aa0a6', 0.95);
  }
  if (opts.existant) for (const b of S.existant?.batiments || []) prism(rings(b.f.geometry)[0].map(c => F.toXY(c)), 0, b.hauteur || b.niveaux * 3, '#b9bec4', '#555', 1);
  // enveloppe : zone constructible extrudée à la hauteur max, translucide
  if (opts.enveloppe && S.buildable) for (const r of rings(S.buildable.geometry)) prism(r.map(c => F.toXY(c)), 0, Hm, C.ciel, '#3d8fc0', 0.22, 'stroke-dasharray="4 3"');
  for (const e of etages || []) for (const r of rings(e.poly.geometry)) prism(r.map(c => F.toXY(c)), e.base, e.top, '#f3efe8', '#5a5048', 1);
  faces.sort((a, b) => a[0] - b[0]);
  svg += faces.map(f => f[1]).join('');
  if (!opts.small && !opts.noLabels) {
    // annotations : hauteur, reculs
    const top = pr[0].reduce((m, p) => S2(p, Hm)[1] < S2(m, Hm)[1] ? p : m, pr[0][0]);
    const [tx, ty] = S2(top, Hm), [bx, by] = S2(top, 0);
    svg += `<line x1="${tx}" y1="${ty}" x2="${bx}" y2="${by}" stroke="${C.bleu}" stroke-width="1.5" marker-start="url(#fb2)" marker-end="url(#fb2)"/>`;
    svg = `<defs><marker id="fb2" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0,0L10,5L0,10z" fill="${C.bleu}"/></marker></defs>` + svg;
    const lab = (x, y, t1, t2, col) => `<g transform="translate(${Math.max(2, Math.min(W - 150, x))},${Math.max(2, Math.min(H - 36, y))})"><rect width="146" height="${t2 ? 32 : 19}" fill="#fff" stroke="${col}"/><text x="73" y="13" text-anchor="middle" font-size="10.5" font-weight="700" fill="${col}">${esc(t1)}</text>${t2 ? `<text x="73" y="26" text-anchor="middle" font-size="8.8" fill="${col}">${esc(t2)}</text>` : ''}</g>`;
    svg += lab(tx - 160, (ty + by) / 2 - 16, `Hauteur max ${fmt(Hm, 1)} m`, short(S.rules.hauteurSource), C.bleu);
    svg += lab(6, H - 40, `Recul rue ${fmt(S.rules.reculVoie, 1)} m`, short(S.rules.reculVoieSource), C.orange);
    svg += lab(W - 152, H - 40, `Recul limites ${fmt(S.rules.reculLimites, 1)} m`, short(S.rules.reculLimitesSource), C.orange);
    if (S.rules.ces) svg += lab(W - 152, 6, `Emprise max ${S.rules.ces} %`, `${fmt(S.parcelArea * S.rules.ces / 100)} m² au sol`, C.bleu);
  }
  return `<svg viewBox="0 0 ${W} ${H}" width="100%" xmlns="http://www.w3.org/2000/svg" style="font-family:var(--sans,system-ui,sans-serif)">${svg}</svg>`;
}
const cut = (t, n) => { t = String(t || ''); return t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t; };
const short = s => { s = String(s || ''); const m = /p\. \d+/.exec(s); return /défaut/i.test(s) ? 'valeur par défaut, à vérifier' : m ? `règlement, ${m[0]}` : s.slice(0, 32); };

// ---------- 3. Planche ----------
export function plancheHTML(S) {
  const p = S.parcel.properties, z = S.zone?.properties, d = S.gpu?.details;
  const rue = (S.label || '').replace(/^\d+\s*(bis|ter)?\s*/i, '').replace(/\s+\d{5}.*$/, '');
  const date = new Date().toLocaleDateString('fr-FR');
  const permis = S.permis?.ici?.[0];
  const ex = S.existant;
  // scénarios : les variantes calculées, plus « conserver l'existant » s'il y a du bâti
  const PA = S.partiIA || S.parti || {}, ri = PA.recoIdx >= 0 ? PA.recoIdx : S.selIdx;
  const sc = [];
  // un permis accordé récemment est le premier scénario : c'est la référence connue
  const pa = permisRecent(S);
  if (pa) {
    const m = S.picks.find(x => x.cle === 'maisons'), b0 = m?.blocs?.[0];
    sc.push({ t: `Permis accordé : ${fmt(pa.surfHab)} m²`, sous: `${pa.logements > 1 ? `${pa.logements} logements` : 'Maison individuelle'}, ${pa.type} du ${pa.date}${pa.surfaceTerrain ? ` sur ${fmt(pa.surfaceTerrain)} m² de terrain` : ''}`, svg: axo(S, b0 ? m.etages.filter((e, i) => e.base === 3 * i) : [], 210, 120, { small: true }) });
  }
  const ordre = [ri, S.picks.findIndex(x => x.cle === 'maisons'), ...S.picks.map((_, i) => i)].filter((i, k, a) => i >= 0 && S.picks[i] && a.indexOf(i) === k);
  for (const j of ordre) { if (sc.length >= 3) break; const s = S.picks[j];
    sc.push({ t: `${s.cle === 'maisons' ? 'Individuel groupé' : s.cle === 'surface' ? 'Volume compact' : s.label}${j === ri ? ' (retenu)' : ''}`, sous: `${s.cle === 'maisons' ? `${s.nbBlocs} maisons, ` : ''}${fmt(s.sdp)} m² de plancher, ${s.niveaux} niv.${s.cle === 'maisons' ? '' : `, ${s.nbBlocs} bât.`}`, svg: axo(S, s.etages, 210, 120, { small: true }) }); }
  sc.forEach((x, i) => { x.t = `${'ABC'[i]} · ${x.t}`; });
  if (ex?.emprise > 0 && sc.length < 3) sc.push({ t: `${'ABC'[sc.length]} · Conserver l'existant`, sous: `≈ ${fmt(ex.sdp)} m² existants${ex.logements ? `, ${ex.logements} logts` : ''}, réhabilitation ou surélévation`, svg: axo(S, [], 210, 120, { small: true, existant: true }) });
  if (!sc.length) sc.push({ t: 'Aucun volume neuf', sous: 'Les règles retenues ne laissent pas de place : voir les points de vigilance', svg: axo(S, [], 210, 120, { small: true, existant: true }) });
  const eauLigne = eauCatnat(S).length || S.ruiss?.axeProche;
  const vig = [...S.constats.filter(c => c.gravite === 'bloquant' || c.gravite === 'majeur'), ...S.constats.filter(c => c.gravite === 'mineur' && !/RNU/.test(c.titre))].filter(c => !(eauLigne && c.domaine === 'Eau')).slice(0, 4);
  const rnu = ['cc', 'rnu'].includes(S.rules.origine), R = S.rules;
  const regles = rnu ? `${S.gpu?.cc ? 'carte communale, donc RNU' : 'RNU'} : hauteur ${fmt(R.hauteur, 1)} m à justifier par les voisins (R111-28), D ≥ max(3 m, H/2) = ${fmt(R.reculLimites, 1)} m aux limites sauf sur limite (R111-17), H ≤ L sur rue (R111-16), insertion dans le paysage (R111-27).`
    : `hauteur ${fmt(R.hauteur, 1)} m, emprise ${R.ces ? R.ces + ' %' : 'non limitée'}, recul rue ${fmt(R.reculVoie, 1)} m, limites ${fmt(R.reculLimites, 1)} m, pleine terre ${R.pleineTerre} %${R.prospectVoie ? `, prospect H ≤ ${R.prospectVoie}×L + ${R.prospectVoieAjout} m` : ''}.`;
  const risqueEau = eauCatnat(S);
  const doutes = (S.relIA?.doutes || S.controles || []).filter(x => x.gravite !== 'faible').slice(0, 3);
  const tr = aTransmettre(S);
  return `<div class="planche">
  <div class="pl-head"><div class="pl-t">Simulation du gabarit constructible</div>
    <div class="pl-s">${esc(p.nom_com)} (${esc(p.code_dep)}) · ${esc(rue || 'parcelle')} · ${esc(refTexte(p))} · ${fmt(S.parcelArea)} m² · ${date}</div></div>
  <div class="pl-grid">
    <section class="pl-box"><h3>1. Contraintes en plan</h3>
      <div class="pl-ctx"><b>Contexte connu</b><ul>
        <li>${S.gpu?.cc ? `Carte communale, secteur ${esc(z?.libelle || '?')}${z?.libelong ? ` (${esc(z.libelong.toLowerCase())})` : ''}` : z ? `${/^zone/i.test(z.libelle || '') ? '' : 'Zone '}${esc(z.libelle)}${z.libelong ? ' : ' + esc(z.libelong.slice(0, 70)) : ''}` : S.gpu?.rnu ? 'Règlement national d\'urbanisme' : 'Zone non trouvée'}</li>
        <li>${S.gpu?.cc || S.gpu?.rnu ? 'Règles du Règlement national d\'urbanisme (RNU)' : esc(d?.title ? d.title.replace(/Plan Local d'Urbanisme/i, 'PLU').slice(0, 70) : (S.gpu?.docs?.[0]?.du_type || ''))}</li>
        <li>${ex?.emprise ? `Bâti existant : ${fmt(ex.emprise)} m² au sol, ${ex.niveauxMax} niv.${ex.logements ? `, ${ex.logements} logts` : ''}` : 'Terrain sans bâti repéré'}</li>
        <li>${permis ? `${esc(permis.type || '')} n° ${esc(permis.numero || '')} ${esc(permis.etat)} (${esc(permis.date || '')})${permis.surfHab ? ` : ${permis.logements || 1} logt, ${fmt(permis.surfHab)} m²${permis.surfaceTerrain ? ` sur ${fmt(permis.surfaceTerrain)} m² de terrain déclaré` : ''}` : ''}` : 'Aucun permis enregistré depuis 2013'}</li>
        ${(S.membres?.length || 1) > 1 ? `<li>Unité foncière de ${S.membres.length} parcelles, ${fmt(S.parcelArea)} m²</li>` : ''}
        ${risqueEau.length ? `<li>Ruissellement : ${risqueEau.length} arrêté(s) CatNat « ${esc(risqueEau[0].risque.toLowerCase())} » (dernier : ${esc(risqueEau[0].debut)})${S.etudes?.length ? `, étude ${esc(S.etudes[0].auteurs.split(',')[0] || '')} ${S.etudes[0].annee}` : ''}</li>` : ''}
      </ul></div>
      ${plan(S, 520, 250, { blocs: S.picks[ri]?.blocs })}
      <div class="pl-leg"><span><i style="border:2px dashed ${C.bleu}"></i>Limite de parcelle (cadastre)</span><span><i class="h"></i>Bandes de recul</span><span><i style="background:#d7eef9;border:1px solid ${C.bleu}"></i>Espace constructible</span><span><i style="background:${C.grisC}"></i>Bâti voisin</span><span><i style="background:${C.gris};opacity:.6"></i>Bâti existant</span><span><i style="background:${C.orange}"></i>Implantation proposée</span>${S.ruiss?.axes?.length ? `<span><i style="background:${C.eau};height:3pt"></i>Axe de ruissellement (relief)</span>` : ''}${S.ter?.pente >= 1.5 ? `<span><i style="background:${C.eau}"></i>Ruissellement</span>` : ''}</div>
    </section>
    <section class="pl-box"><h3>2. Enveloppe volumétrique 3D</h3>
      
      ${axo(S, S.picks[ri]?.etages, 520, 230, { enveloppe: true })}
      <div class="pl-scs">Volume bleu : zone constructible montée à la hauteur maximale. Volumes clairs : implantation proposée, pas un projet autorisé.</div>
      <div class="pl-sc"><b>Scénarios</b> (exemples illustratifs, à étudier)<div class="pl-sc3">${sc.map(x => `<div><div class="pl-sct">${esc(x.t)}</div>${x.svg}<div class="pl-scs">${esc(x.sous)}</div></div>`).join('')}</div></div>
    </section>
  </div>
  <div class="pl-grid pl-bas">
    <section class="pl-box pl-v"><h3>Principales règles et points de vigilance</h3><ul>
      ${PA.phrase_cle ? `<li class="pl-parti"><b>Parti proposé</b> : ${esc(PA.phrase_cle)}</li>` : ''}
      <li><b>${rnu ? 'Urbanisme' : 'Règles'}</b> : ${esc(regles)}</li>
      ${vig.map(c => `<li><b>${esc(c.domaine)}</b> : ${esc(c.titre)}${c.parade ? ` → ${esc(cut(c.parade, 110))}` : ''}</li>`).join('')}
      ${risqueEau.length || S.ruiss?.axeProche ? `<li><b>Risque hydraulique</b> : ${risqueEau.length ? `${risqueEau.length} arrêté(s) CatNat sur la commune${S.etudes?.length ? ` et une étude publique (${esc(S.etudes[0].annee)})` : ''}` : ''}${S.ruiss?.axeProche ? `${risqueEau.length ? ', ' : ''}axe de ruissellement ${S.ruiss.traverse ? 'sur le terrain' : `à ${S.ruiss.axeProche.distance} m`}` : ''} → à vérifier sur les parcelles (niveau, axes d'écoulement, mesures).</li>` : ''}
      <li><b>Accès et réseaux</b> : accès depuis la rue à organiser (visibilité, sécurité, R111-5), gestion des eaux pluviales, capacité des réseaux (eau, assainissement, électricité) à confirmer en mairie.</li>
      ${doutes.slice(0, 2).map(x => `<li class="pl-dt"><b>À vérifier</b> : ${esc(cut(x.point, 130))}</li>`).join('')}
    </ul></section>
    <section class="pl-box pl-tr"><h3>Éléments complémentaires à nous transmettre</h3><ul>${tr.slice(0, 6).map(t => `<li>${esc(t)}</li>`).join('')}</ul></section>
  </div>
  <div class="pl-warn">Croquis de principe : ni plan de géomètre, ni validation du droit à construire</div>
  <div class="pl-src">Sources : cadastre et BD TOPO (IGN), Géoportail de l'Urbanisme, Géorisques, RGE ALTI, DVF, Sitadel. Données consultées le ${date}.</div>
</div>`;
}


// Ce que le client doit nous transmettre, déduit des manques
export function aTransmettre(S) {
  const ex = S.existant, risqueEau = eauCatnat(S);
  const tr = [];
  if (S.gpu?.cc) tr.push('Un extrait de la carte communale et les éventuelles prescriptions locales.');
  if (risqueEau.length || S.ter?.pente >= 2 || S.eau?.some(e => e.dist <= 50)) tr.push('Toute information sur le ruissellement : étude, zonage pluvial, préconisations.');
  if (/graphique|plan des hauteurs|défaut/i.test(S.rules.hauteurSource || '')) tr.push('La hauteur autorisée lue sur le plan des hauteurs du PLU (ou un certificat d\'urbanisme).');
  if (S.ter?.pente >= 4 || S.ter?.denivele >= 2) tr.push(`Un relevé topographique (pente de ${fmt(S.ter.pente, 1)} %, ${fmt(S.ter.denivele, 1)} m de dénivelé estimés).`);
  else tr.push('Un relevé de géomètre (limites, niveaux, réseaux) pour caler l\'implantation.');
  if (S.gpu?.sup?.some(s => /^ac/i.test(s.properties.suptype || ''))) tr.push("Tout échange déjà eu avec l'Architecte des Bâtiments de France.");
  if (ex?.sdp >= 40) tr.push('Les plans et l\'occupation du bâtiment existant (baux, logements occupés).');
  if (S.constats.some(c => /attente|OAP/i.test(c.titre))) tr.push("L'orientation d'aménagement (OAP) du secteur et l'avis de la mairie sur le projet attendu.");
  tr.splice(5); tr.push('Vos objectifs : programme, nombre de logements, budget, calendrier.');
  return tr;
}

// Feuille de style de la planche, chargée une seule fois
// Arrêtés CatNat liés à l'eau (inondation, coulée de boue), du plus récent au plus ancien
export const eauCatnat = S => (S.risques?.catnat || []).filter(x => /inond|coul|boue|ruissel/i.test(x.risque));

// Permis accordé (non annulé) depuis moins de 4 ans sur le terrain
export function permisRecent(S) {
  const lim = new Date(); lim.setFullYear(lim.getFullYear() - 4);
  return (S.permis?.ici || []).find(x => x.type === 'PC' && x.surfHab > 0 && !/annul/.test(x.etat) && (x.date || '') >= lim.toISOString().slice(0, 7)) || null;
}

export function plancheCSS() {
  const ex = document.getElementById('planche-css');
  if (ex) return Promise.resolve();
  return new Promise(res => {
    const l = document.createElement('link'); l.id = 'planche-css'; l.rel = 'stylesheet'; l.href = new URL('../css/planche.css' + new URL(import.meta.url).search, import.meta.url).href;
    l.onload = l.onerror = () => res(); document.head.appendChild(l); setTimeout(res, 3000);
  });
}
