import * as D from './data.js?v=1796332950';
import * as Geo from './geo.js?v=1796332950';
import * as R from './rules.js?v=1796332950';
import * as A from './analysis.js?v=1796332950';
import * as RL from './relecture.js?v=1796332950';
import { reportHTML, tableauBilans } from './report.js?v=1796332950';
import * as PA from './parti.js?v=1796332950';
import * as OB from './obligations.js?v=1796332950';
import * as PC from './pieces.js?v=1796332950';
import { plancheHTML, plancheCSS } from './planche.js?v=1796332950';
import { rechercheWeb, trous as trouverTrous, comblerTrous, reglesDuWeb, laissezPasser } from './web.js?v=1796332950';

const $ = s => document.querySelector(s);
export const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const fmt = (n, d = 0) => n == null || isNaN(n) ? '—' : Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: d });
const out = $('#out');
const TEL = () => matchMedia('(max-width: 860px)').matches; // téléphone (mise en page sur une colonne)
const store = { get: k => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k, v) => { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, v); } catch {} } };
// Relais du site : les clés Exa et Claude y sont des secrets, le navigateur n'en voit aucune.
// Claude n'est appelé que lorsque l'utilisateur lance la vérification par l'agent (S.ia).
// ?aveugle : test de l'agent sans les détections d'obligations du code (logement social, SRU, typologie), pour voir s'il les trouve seul
const AVEUGLE = /[?&]aveugle\b/.test(location.search);
const RELAIS = 'https://exa-relais.vincent-ducastel-pro.workers.dev';
const exaCfg = () => ({ cle: '', relais: RELAIS });
const apiKey = () => (S?.ia ? 'relais' : null);
// Code d'accès personnel de l'agent IA : demandé une fois, gardé dans ce navigateur. Il protège la clé Claude du relais.
const codeAgent = () => { const c = store.get('codeAgent'); return c ? String(c).normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase() : null; };
// Fenêtre du site (pas l'alerte du navigateur) : le code est normalisé (casse et accents ignorés)
const normCode = c => String(c || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
function demanderCode() {
  return new Promise(res => {
    const d = document.createElement('div');
    d.className = 'modal';
    d.innerHTML = `<form class="modal-box" autocomplete="off"><h3>Code d'accès</h3><p>L'analyse approfondie est réservée aux testeurs. Saisissez le code qui vous a été donné : il est demandé une seule fois sur ce navigateur.</p>
      <input type="password" name="code" aria-label="Code d'accès" autofocus><p class="err" hidden></p>
      <div class="choix"><button type="submit">Valider</button><button type="button" class="ghost" data-x>Annuler</button></div></form>`;
    document.body.appendChild(d);
    const f = d.querySelector('form'), i = f.code;
    const fin = c => { d.remove(); if (c) store.set('codeAgent', c); res(c || null); };
    f.onsubmit = e => { e.preventDefault(); const c = normCode(i.value); if (!c) { const p = f.querySelector('.err'); p.hidden = false; p.textContent = 'Saisissez le code.'; return; } fin(c); };
    d.querySelector('[data-x]').onclick = () => fin(null);
    d.onclick = e => { if (e.target === d) fin(null); };
    setTimeout(() => i.focus(), 30);
  });
}
R.configurerRelais({ url: RELAIS, pass: () => laissezPasser(exaCfg()), code: codeAgent });
['claudeKey', 'exaKey', 'exaRelais'].forEach(k => store.set(k, null)); // anciennes clés saisies dans le navigateur

let S = null; // état de l'analyse en cours
let tab = 'synthese';
let runId = 0;

// ---------------- Carte ----------------
const wmts = (layer, fmt, style = 'normal') => `https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=${layer}&STYLE=${encodeURIComponent(style)}&TILEMATRIXSET=PM&FORMAT=${fmt}&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}`;
const EMPTY = { type: 'FeatureCollection', features: [] };
const map = new maplibregl.Map({
  container: 'map', center: [2.4, 46.6], zoom: 5.2, maxPitch: 75, preserveDrawingBuffer: true, cooperativeGestures: matchMedia('(max-width: 860px)').matches,
  style: {
    version: 8,
    glyphs: 'https://demotiles.maplibre.org/font/{fontstack}/{range}.pbf',
    sources: {
      plan: { type: 'raster', tiles: [wmts('GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2', 'image/png')], tileSize: 256, maxzoom: 19, attribution: '© IGN Géoplateforme' },
      ortho: { type: 'raster', tiles: [wmts('ORTHOIMAGERY.ORTHOPHOTOS', 'image/jpeg')], tileSize: 256, maxzoom: 20, attribution: '© IGN Géoplateforme' },
      cadastre: { type: 'raster', tiles: [wmts('CADASTRALPARCELS.PARCELLAIRE_EXPRESS', 'image/png', 'PCI vecteur')], tileSize: 256, minzoom: 14, maxzoom: 20 },
      bdtopo: { type: 'vector', tiles: ['https://data.geopf.fr/tms/1.0.0/BDTOPO/{z}/{x}/{y}.pbf'], minzoom: 15, maxzoom: 19, attribution: 'BD TOPO © IGN' },
      zone: { type: 'geojson', data: EMPTY }, parcel: { type: 'geojson', data: EMPTY }, buildable: { type: 'geojson', data: EMPTY },
      blocks: { type: 'geojson', data: EMPTY }, existant: { type: 'geojson', data: EMPTY }, eau: { type: 'geojson', data: EMPTY }, flow: { type: 'geojson', data: EMPTY },
    },
    layers: [
      { id: 'plan', type: 'raster', source: 'plan' },
      { id: 'ortho', type: 'raster', source: 'ortho', layout: { visibility: 'none' } },
      { id: 'cadastre', type: 'raster', source: 'cadastre', minzoom: 15, paint: { 'raster-opacity': .7 } },
      { id: 'zone-line', type: 'line', source: 'zone', paint: { 'line-color': '#a24b20', 'line-width': 1.5, 'line-dasharray': [2, 2] } },
      { id: 'eau', type: 'line', source: 'eau', paint: { 'line-color': '#2c6fb5', 'line-width': 3, 'line-opacity': .85 } },
      { id: 'parcel-fill', type: 'fill', source: 'parcel', paint: { 'fill-color': '#292724', 'fill-opacity': .1 } },
      { id: 'parcel-line', type: 'line', source: 'parcel', paint: { 'line-color': '#292724', 'line-width': 3 } },
      { id: 'buildable', type: 'fill', source: 'buildable', paint: { 'fill-color': '#2e6a48', 'fill-opacity': .22 } },
      { id: 'buildable-line', type: 'line', source: 'buildable', paint: { 'line-color': '#2e6a48', 'line-width': 1.5, 'line-dasharray': [3, 2] } },
      { id: 'existant', type: 'line', source: 'existant', paint: { 'line-color': '#514c46', 'line-width': 2, 'line-dasharray': [1, 1] } },
      { id: 'bati3d', type: 'fill-extrusion', source: 'bdtopo', 'source-layer': 'batiment', minzoom: 15, layout: { visibility: 'none' }, paint: { 'fill-extrusion-color': '#d3cfc7', 'fill-extrusion-height': ['coalesce', ['get', 'hauteur'], 6], 'fill-extrusion-opacity': .85 } },
      { id: 'blocks', type: 'fill-extrusion', source: 'blocks', paint: { 'fill-extrusion-color': '#e96923', 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'b'], 'fill-extrusion-opacity': .9 } },
      { id: 'flow', type: 'line', source: 'flow', paint: { 'line-color': '#2c6fb5', 'line-width': 4 }, layout: { 'line-cap': 'round' } },
      { id: 'flow-head', type: 'symbol', source: 'flow', filter: ['==', ['get', 'k'], 'head'], layout: { 'text-field': '▲', 'text-size': 22, 'text-rotate': ['get', 'rot'], 'text-rotation-alignment': 'map', 'text-allow-overlap': true, 'text-font': ['Open Sans Regular'] }, paint: { 'text-color': '#2c6fb5' } },
    ],
  },
});
map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'bottom-right');
map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-right');
// Rotation : boutons ↺ ↻ (15° par appui) et geste de rotation à deux doigts du trackpad (iPad, Mac : événements « gesture » de Safari)
class RotationControl {
  onAdd(m) {
    const d = document.createElement('div'); d.className = 'maplibregl-ctrl maplibregl-ctrl-group';
    const b = (txt, titre, f) => { const x = document.createElement('button'); x.type = 'button'; x.title = titre; x.setAttribute('aria-label', titre); x.textContent = txt; x.style.fontSize = '18px'; x.onclick = f; d.appendChild(x); };
    b('↺', 'Tourner la carte vers la gauche', () => m.easeTo({ bearing: m.getBearing() - 15, duration: 300 }));
    b('↻', 'Tourner la carte vers la droite', () => m.easeTo({ bearing: m.getBearing() + 15, duration: 300 }));
    return d;
  }
  onRemove() {}
}
map.addControl(new RotationControl(), 'bottom-right');
{
  const el = map.getContainer(); let b0 = 0;
  el.addEventListener('gesturestart', e => { e.preventDefault(); b0 = map.getBearing(); }, { passive: false });
  el.addEventListener('gesturechange', e => { e.preventDefault(); if (typeof e.rotation === 'number' && Math.abs(e.rotation) > 2) map.setBearing(b0 - e.rotation); }, { passive: false });
  el.addEventListener('gestureend', e => e.preventDefault(), { passive: false });
  // Chrome et Firefox ne transmettent pas le geste de rotation du trackpad : Option (⌥) + glisser à deux doigts fait pivoter
  el.addEventListener('wheel', e => {
    if (!e.altKey) return;
    e.preventDefault(); e.stopPropagation();
    const d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    map.setBearing(map.getBearing() + d * 0.25);
  }, { passive: false, capture: true });
}
// Si la carte ne se charge pas (onglet en arrière-plan, réseau), l'analyse continue quand même : les dessins sont ignorés
const SRC_VIDE = { setData() {} };
const src = id => map.getSource(id) || SRC_VIDE;
const mapReady = Promise.race([new Promise(r => { const t = setInterval(() => { if (map.getSource('parcel')) { clearInterval(t); r(); } }, 50); }), new Promise(r => setTimeout(r, 6000))]);
document.querySelectorAll('[data-b]').forEach(b => b.onclick = () => {
  document.querySelectorAll('[data-b]').forEach(x => x.classList.toggle('on', x === b));
  map.setLayoutProperty('plan', 'visibility', b.dataset.b === 'plan' ? 'visible' : 'none');
  map.setLayoutProperty('ortho', 'visibility', b.dataset.b === 'ortho' ? 'visible' : 'none');
});
const toggle = (btn, layers, cb) => btn.onclick = () => { const on = !btn.classList.contains('on'); btn.classList.toggle('on', on); layers.forEach(l => map.setLayoutProperty(l, 'visibility', on ? 'visible' : 'none')); cb?.(on); };
toggle($('#b3d'), ['bati3d'], on => map.easeTo({ pitch: on ? 60 : 0, bearing: on ? -25 : 0, duration: 800 }));
toggle($('#bGab'), ['buildable', 'buildable-line', 'blocks']);
toggle($('#bEau'), ['eau', 'flow', 'flow-head']);
map.on('click', e => { if (busyClick) return; if (S?.ajout) return ajouterParcelle(e.lngLat.lng, e.lngLat.lat); if (choix) return basculer(e.lngLat.lng, e.lngLat.lat); confirmerClic(e.lngLat.lng, e.lngLat.lat); });
// Un clic sur la carte peut être involontaire : on montre la parcelle et on demande avant de lancer l'analyse (et la recherche web payante)
const COUT_WEB = 'environ 0,05 à 0,08 $ de recherche web';
let clicMarque = null;
async function confirmerClic(lon, lat) {
  const n = ++clicId;
  let p = null; try { p = await D.parcelAt(lon, lat); } catch {}
  if (n !== clicId) return;
  if (!p) { status('Aucune parcelle cadastrale ici (voirie ou domaine public ?).'); return; }
  const r = await demander(p, n);
  if (r) run(r.parcel, null, r.membres.length > 1 ? r.membres : null, { agent: r.mode === 'agent' });
}
let clicId = 0;
let busyClick = false;
// Sélection en cours avant l'analyse : chaque clic sur la carte ajoute ou retire une parcelle du terrain
let choix = null;
// Parcelle trouvée (recherche ou clic) : on la montre, puis on propose les deux analyses avec leur coût. Rien ne part avant.
// Tant que le choix est affiché, un clic sur une autre parcelle l'ajoute au terrain (ou la retire).
// Renvoie { mode: 'simple' | 'agent', parcel, membres } ou null (annulé, ou remplacé par une autre sélection).
async function demander(p, n = ++clicId, membres = null) {
  await mapReady;
  return new Promise(r => {
    choix = { n, membres: membres?.length ? [...membres] : [p], r };
    afficherChoix();
  });
}
function afficherChoix() {
  const c = choix; if (!c) return;
  const pf = D.fusion(c.membres), plusieurs = c.membres.length > 1;
  src('parcel').setData(pf);
  { const b = turf.bbox(pf); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: TEL() ? { top: 50, left: 30, right: 50, bottom: Math.min(230, map.getContainer().clientHeight * 0.55) } : 140, maxZoom: 18.5, duration: 700 }); }
  status(`${plusieurs ? `${c.membres.length} parcelles` : 'Parcelle'} <b>${esc(D.refTexte(pf.properties))}</b> · ${esc(pf.properties.nom_com)}${plusieurs ? ` · ${fmt(turf.area(pf))} m² au total` : ''}.<div class="choix"><button id="goOk">Analyser</button><button id="goAgent">Analyse approfondie</button><button class="ghost" id="goNon">Annuler</button></div><span style="font-size:12px"><b>Plusieurs parcelles ?</b> ${TEL() ? 'Touchez' : 'Cliquez'} les parcelles voisines sur la carte pour les ajouter au terrain (ou les retirer). Analyser : ${COUT_WEB}. Analyse approfondie, vérifiée par nos agents aux sources officielles : ${COUT_AGENT} de plus.</span>`);
  const fin = m => () => { if (choix !== c) return; choix = null; if (c.n === clicId) clicId++; c.r(m ? { mode: m, parcel: pf, membres: c.membres } : null); };
  $('#goOk').onclick = fin('simple');
  $('#goAgent').onclick = async () => { if (codeAgent() || await demanderCode()) fin('agent')(); };
  $('#goNon').onclick = () => { if (choix !== c) return; choix = null; clicId++; src('parcel').setData(S?.parcel || EMPTY); status(S ? 'Annulé : l\'analyse affichée est inchangée.' : 'Annulé.'); c.r(null); };
}
async function basculer(lon, lat) {
  const c = choix;
  let p = null; try { p = await D.parcelAt(lon, lat); } catch {}
  if (!p || choix !== c) return;
  const k = c.membres.findIndex(x => x.properties.idu === p.properties.idu);
  if (k >= 0) { if (c.membres.length > 1) c.membres.splice(k, 1); }
  else if (p.properties.code_insee !== c.membres[0].properties.code_insee) { status(`<span class="err">Cette parcelle est dans une autre commune : un terrain ne peut regrouper que des parcelles d'une même commune.</span>`); setTimeout(() => choix === c && afficherChoix(), 2500); return; }
  else c.membres.push(p);
  afficherChoix();
}

// ---------------- Recherche ----------------
const sugg = $('#sugg'); let tmr, items = [], sel = -1;
// Référence cadastrale : « 80495 I 763 », « 80495000I0763 », ou plusieurs numéros « 80495 I 763, 764 et 765 »
const refParse = v => {
  const t = v.toUpperCase().replace(/\s+/g, ' ').trim();
  const idus = t.split(/\s*[,;+]\s*|\s+ET\s+/);
  if (idus.length > 1 && idus.every(x => /^\d[\dAB]\d{3}\d{3}[0-9A-Z]{2}\d{4}$/.test(x.replace(/\s/g, '')))) {
    const r = idus.map(x => x.replace(/\s/g, '')); // liste d'identifiants complets
    return { insee: r[0].slice(0, 5), section: r[0].slice(8, 10), numeros: r.map(x => x.slice(10)) };
  }
  const m = t.match(/^(\d[\dAB]\d{3})\s*(?:\d{3}\s*)?([0-9A-Z]{1,2})\s*(\d{1,4}(?:\s*(?:[,;/+-]|\bET\b)?\s*\d{1,4})*)$/);
  if (!m) return null;
  return { insee: m[1], section: m[2].padStart(2, '0'), numeros: m[3].split(/[^\d]+/).filter(Boolean).map(n => n.padStart(4, '0')) };
};
$('#q').placeholder = 'Adresse, ou parcelles : 80495 I 763, 764, 765';
$('#q').addEventListener('input', e => {
  clearTimeout(tmr); const v = e.target.value.trim();
  if (v.length < 4 || refParse(v)) { sugg.hidden = true; return; }
  tmr = setTimeout(async () => {
    try { items = await D.geocode(v, 6); } catch { items = []; }
    sel = -1; sugg.innerHTML = items.map((f, i) => `<li data-i="${i}">${esc(f.properties.label)}</li>`).join(''); sugg.hidden = !items.length;
  }, 250);
});
$('#q').addEventListener('keydown', e => {
  if (sugg.hidden) return;
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length; sugg.querySelectorAll('li[data-i]').forEach((li, i) => li.classList.toggle('on', i === sel)); }
  if (e.key === 'Enter' && sel >= 0) { e.preventDefault(); pick(items[sel]); }
  if (e.key === 'Escape') sugg.hidden = true;
});
sugg.addEventListener('mousedown', e => { const li = e.target.closest('li'); if (li) pick(items[+li.dataset.i]); });
function pick(f, tape) {
  sugg.hidden = true; $('#q').value = f.properties.label;
  if (f.properties.type === 'municipality') return communeSeule(f);
  analyseAt(...f.geometry.coordinates, f.properties.label, tape ? D.confianceAdresse(tape, f) : null);
}
// Une commune seule ne désigne pas un terrain : on centre la carte et on demande de cliquer la parcelle
function communeSeule(f) {
  map.flyTo({ center: f.geometry.coordinates, zoom: 15.5, duration: 900 });
  status(`<b>${esc(f.properties.city || f.properties.label)}</b> : c'est une commune, pas un terrain. Cliquez sur la parcelle à étudier sur la carte (zoomez pour voir le cadastre), ou tapez une adresse avec un numéro.`);
}
// Adresse incertaine : on montre les candidats au lieu de prendre le premier au hasard
function candidats(v, fs, raisons) {
  items = fs; sel = -1;
  sugg.innerHTML = `<li class="hd" style="pointer-events:none;font-size:13px;color:#a24b20">Adresse incertaine (${esc(raisons.join(', '))}) : choisissez</li>` + fs.map((f, i) => `<li data-i="${i}">${esc(f.properties.label)} <span class="hint">${esc({ housenumber: 'adresse', street: 'voie', locality: 'lieu-dit', municipality: 'commune' }[f.properties.type] || '')}</span></li>`).join('');
  sugg.hidden = false;
  status(`Adresse incertaine pour « ${esc(v)} » : ${esc(raisons.join(', '))}. Choisissez dans la liste, ou cliquez la parcelle sur la carte.`);
}
$('#f').addEventListener('submit', async e => {
  e.preventDefault(); sugg.hidden = true;
  const v = $('#q').value.trim(); if (!v) { status('Tapez une adresse ou une référence cadastrale, ou cliquez la parcelle sur la carte.'); return; }
  try {
    const ref = refParse(v);
    if (ref) {
      status(ref.numeros.length > 1 ? `Recherche des ${ref.numeros.length} parcelles…` : 'Recherche de la parcelle…');
      const ps = await Promise.all(ref.numeros.map(n => D.parcelByRef(ref.insee, ref.section, n)));
      const manque = ref.numeros.filter((n, i) => !ps[i]);
      if (manque.length) throw new Error(`Parcelle${manque.length > 1 ? 's' : ''} introuvable${manque.length > 1 ? 's' : ''} : section ${ref.section.replace(/^0+/, '')} n° ${manque.map(n => parseInt(n, 10)).join(', ')}`);
      const r = await demander(ps[0], undefined, ps); if (!r) return;
      return run(r.parcel, null, r.membres.length > 1 ? r.membres : null, { agent: r.mode === 'agent' });
    }
    const fs = await D.geocode(v, 6); if (!fs.length) throw new Error('Adresse introuvable');
    const c = D.confianceAdresse(v, fs[0]);
    if (c.commune && fs.filter(f => f.properties.type !== 'municipality').length === 0) return communeSeule(fs[0]);
    if (!c.sur || c.commune) return candidats(v, fs, c.raisons);
    pick(fs[0], v);
  } catch (err) { status(`<span class="err">${esc(err.message)}</span>`); }
});

// ---------------- Onglets ----------------
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => { tab = b.dataset.t; document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('on', x === b)); render(); out.scrollTop = 0; if (TEL()) { const t = $('#tabs'); if (t.getBoundingClientRect().top < 0 || t.getBoundingClientRect().top > 80) t.scrollIntoView({ block: 'start' }); b.scrollIntoView({ inline: 'nearest', block: 'nearest' }); } });

function status(html, pct) {
  $('#status').innerHTML = html;
  $('#prog').hidden = pct == null; if (pct != null) $('#prog i').style.width = `${pct}%`;
}

// Ligne d'état après l'analyse : ce qui tourne encore (recherche web, recherches ciblées, agent) est dit, pas caché
function majStatut() {
  if (!S || S.dureeAnalyse == null) return;
  // Pour l'utilisateur : ce qui compte, c'est si c'est fini. Le détail (durées, étapes) reste dans le journal.
  const A_ = S.agent;
  const webEnCours = !S.webDiffere && !['ok', 'erreur'].includes(S.webEtat);
  const trous = (S.trous || []).some(x => x.etat === 'en-cours');
  if (A_ && !A_.resultat && !A_.erreur && /en cours|préparation|démarrage/.test(A_.statut || '')) { status('Analyse approfondie en cours…', 98); return; }
  if (A_?.erreur) { status('<span class="err">La vérification n\'a pas pu aboutir.</span>'); return; }
  if (webEnCours || trous) { status('Analyse terminée. Compléments en cours…', 98); return; }
  status(`Analyse terminée.${S.errors.length ? ` <span class="err">${S.errors.length} source(s) indisponible(s).</span>` : ''}${A_?.resultat ? ' Dossier vérifié.' : ''}`);
}

// ---------------- Pipeline ----------------
async function analyseAt(lon, lat, label, conf) {
  status('Recherche de la parcelle…');
  try {
    const p = await D.parcelAt(lon, lat, label ? 40 : 0); if (!p) throw new Error('Aucune parcelle cadastrale ici (voirie ou domaine public ?)');
    const approx = !turf.booleanPointInPolygon([lon, lat], p);
    const c = await demander(p); if (!c) return;
    const pr = run(c.parcel, label, c.membres.length > 1 ? c.membres : null, { agent: c.mode === 'agent' });
    if (approx && c.membres.length === 1) S.approx = true;
    if (conf?.raisons?.length) S.adresseDoute = conf.raisons;
    await pr;
  }
  catch (err) { status(`<span class="err">${esc(err.message)}</span>`); }
}

// Unité foncière : ajouter ou retirer une parcelle voisine d'un clic sur la carte
async function ajouterParcelle(lon, lat) {
  try {
    const p = await D.parcelAt(lon, lat); if (!p) return;
    const m = S.membres || [S.parcel];
    const k = m.findIndex(x => x.properties.idu === p.properties.idu);
    const nv = k >= 0 ? m.filter((_, i) => i !== k) : [...m, p];
    if (!nv.length) return;
    if (nv.some(x => x.properties.code_insee !== nv[0].properties.code_insee)) throw new Error('Parcelle dans une autre commune');
    run(D.fusion(nv), S.label, nv, { web: false, agent: S.avecAgent }); S.ajout = true;
  } catch (err) { status(`<span class="err">${esc(err.message)}</span>`); }
}

async function run(parcel, label, membres, opts = {}) {
  const id = ++runId;
  const pt = turf.pointOnFeature(parcel).geometry;
  const [lon, lat] = pt.coordinates;
  S = { rulesErr: null, parcel, label, pt, lon, lat, parcelArea: turf.area(parcel), perimetre: turf.length(turf.polygonToLine(parcel), { units: 'meters' }), rules: { ...R.DEFAULT_RULES }, rulesState: 'attente', bilanP: {}, synthAI: null, aiState: null, selIdx: 0, startedAt: new Date(), membres: membres || [parcel] };
  $('#tabs').hidden = false;
  await mapReady; if (id !== runId) return;
  src('parcel').setData(parcel); ['zone', 'buildable', 'blocks', 'eau', 'flow', 'existant'].forEach(s => src(s).setData(EMPTY));
  const b = turf.bbox(parcel); map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { padding: 140, maxZoom: 18.5, duration: 900 });
  status('Collecte des données : urbanisme, risques, relief, cours d\'eau, prix…', 15);
  render();
  const labelP = label ? Promise.resolve(label) : D.reverse(lon, lat);
  S.labelP = labelP.catch(() => null);
  S.avecAgent = !!opts.agent;
  S.webDiffere = opts.web === false; // ajout de parcelles : la recherche web attend « Terminer la sélection »
  if (!S.webDiffere) lancerWeb(id);
  S.sru = null; if (!AVEUGLE) OB.statutSRU(parcel.properties.code_insee, parcel.properties.code_dep).then(x => { if (id === runId) { S.sru = x; if (S.edges) recompute(); } }, e => { if (id === runId) S.sru = { erreur: e.message }; });
  S.assain = null; S.archeo = null; S.chaleur = null;
  D.chaleurUrbaine(lon, lat).then(x => { if (id === runId) { S.chaleur = x; if (S.edges) recompute(); } }, e => { if (id === runId) S.chaleur = { erreur: e.message }; });
  D.assainissement(parcel, parcel.properties.code_insee).then(x => { if (id === runId) { S.assain = x; if (S.edges) recompute(); } }, e => { if (id === runId) S.assain = { erreur: e.message }; });
  D.archeoInrap(lon, lat).then(x => { if (id === runId) { S.archeo = x; if (S.edges) recompute(); } }, () => {});
  // Documents qui s'imposent au PLU et usage agricole du terrain
  S.scot = null; S.rpg = null; S.padd = null; S.dg = null;
  PC.scot(lon, lat, parcel.properties.nom_com).then(x => { if (id === runId) { S.scot = x; if (S.edges) recompute(); } }, e => { if (id === runId) S.scot = { erreur: e.message }; });
  PC.terresAgricoles(parcel).then(x => { if (id === runId) { S.rpg = x; if (S.edges) recompute(); } }, e => { if (id === runId) S.rpg = { erreur: e.message }; });
  labelP.then(l => D.permis(parcel, l)).then(r => { if (id === runId) { S.permis = r; if (S.edges) recompute(); } }, err => { if (id === runId) { S.permis = { erreur: err.message }; if (S.edges) render(); } });
  const [gpu, neigh, risques, eau, grid, dvf, bati, cim, patr, large, etu, dens, nat] = await Promise.allSettled([
    D.gpuAll(parcel, pt), D.neighbours(parcel), D.risques(lon, lat, parcel.properties.code_insee),
    D.coursDeau(lon, lat, 300), D.reliefGrid(parcel), D.dvfElargi(lon, lat, parcel.properties.code_insee, parcel.properties.code_dep), D.batiExistant(parcel), D.cimetieres(parcel), D.patrimoineProche(parcel),
    D.reliefLarge(lon, lat), D.etudes(parcel.properties.nom_com), D.densiteBati(parcel), D.nature(parcel),
  ]);
  if (id !== runId) return;
  const v = r => r.status === 'fulfilled' ? r.value : null;
  S.gpu = v(gpu) || { docs: [], sup: [], prescriptions: [], infos: [], zone: null, errors: [gpu.reason?.message] };
  S.zone = S.gpu.zone; S.neigh = v(neigh) || []; S.risques = v(risques) || {}; S.dvf = v(dvf); S.existant = v(bati); S.cimetieres = v(cim) || []; S.patrimoine = v(patr) || [];
  S.errors = [gpu, neigh, risques, eau, grid, dvf, bati, cim, patr].map((r, i) => r.status === 'rejected' ? `${['Urbanisme', 'Voisins', 'Risques', "Cours d'eau", 'Relief', 'Prix DVF', 'Bâti existant', 'Cimetières', 'Patrimoine voisin'][i]} : ${r.reason?.message}` : null).filter(Boolean);
  S.eau = (v(eau) || []).map(f => ({ f, nom: f.properties.cpx_toponyme_de_cours_d_eau || 'cours d\'eau sans nom', permanent: f.properties.persistance === 'Permanent', dist: Geo.distanceTo(parcel, f) })).filter(e => e.dist != null && e.dist <= 300);
  S.ter = Geo.terrain(v(grid), parcel);
  { const zs = (v(grid) || []).map(q => q.z).filter(z => z > -1000); // risque d'inondation : hauteur du terrain au-dessus de la rivière
    if (zs.length && (S.risques.azi || []).length) D.hauteurSurEau(parcel, Math.min(...zs)).then(h => { if (id === runId && h) { S.surEau = h; recompute(); } }, () => {}); }
  try { S.ruiss = Geo.ruissellement(v(large), parcel); } catch (e) { S.ruiss = null; }
  S.etudes = v(etu) || [];
  S.densite = v(dens); S.nature = v(nat);
  S.edges = Geo.classifyEdges(parcel, S.neigh);
  S.voies = Geo.voiesEnFace(parcel, S.edges, S.existant?.autour || []);
  S.idf = ['75', '77', '78', '91', '92', '93', '94', '95'].includes(parcel.properties.code_dep);
  if (S.zone) src('zone').setData(S.zone);
  if (S.existant?.batiments?.length) src('existant').setData(turf.featureCollection(S.existant.batiments.map(b => b.f)));
  src('eau').setData(turf.featureCollection(S.eau.map(e => e.f)));
  drawFlow();
  if (S.gpu.rnu || S.gpu.cc) { S.rules = R.rnuRules(S.existant, S.gpu.cc, S.densite, S.parcelArea); S.rulesState = S.gpu.cc ? 'cc' : 'rnu'; }
  recompute();
  RL.lireOAP(S).then(o => { if (id === runId && o) { S.oap = o; recompute(); } }, e => console.warn('OAP', e))
    .finally(() => { if (id === runId) PC.lirePADD(S).then(x => { if (id === runId && x) { S.padd = x; recompute(); } }, e => console.warn('PADD', e)); });
  status('Données collectées. Lecture du règlement…', 45);
  await readReglement(false);
}

// Recherche web (Exa) : passe large puis recherches ciblées, sans bloquer l'analyse
function lancerWeb(id) {
  const cfg = exaCfg(); if (!cfg || !S) return;
  const s0 = S, p = S.parcel.properties;
  S.webEtat = 'en-cours'; S.webErr = null;
  S.webP = s0.labelP.then(l => rechercheWeb(cfg, {
    lieu: `${l ? l + ', ' : ''}${(s0.membres?.length || 1) > 1 ? 'parcelles' : 'parcelle'} ${D.refTexte(p)}, commune de ${p.nom_com} (département ${p.code_dep})`,
    commune: p.nom_com, dep: p.code_dep,
  }, () => S === s0 ? S : null, t => { if (id === runId && S === s0) { S.webEtat = t; if (S.gpu) render(); } }))
    .then(w => { if (S !== s0) return; S.web = w; S.webEtat = 'ok'; if (S.gpu) render(); majStatut(); },
      e => { if (S !== s0) return; S.webEtat = 'erreur'; S.webErr = e.message; if (S.gpu) render(); majStatut(); });
}

// Partie non prédéfinie : ce que l'analyse n'a pas su établir part en recherche ciblée (Exa), sans IA
function lancerTrous(id) {
  if (S.trousP) return;
  const liste = trouverTrous(S);
  S.trous = liste.map(t => ({ ...t, etat: 'en-cours', schema: undefined }));
  if (!liste.length) return;
  const s0 = S;
  S.trousP = comblerTrous(exaCfg(), liste, r => { if (S !== s0) return; S.trous = S.trous.map(t => t.cle === r.cle ? { ...r, etat: 'ok' } : t); render(); })
    .then(res => {
      if (S !== s0 || id !== runId) return;
      S.trous = res.map(r => ({ ...r, etat: r.erreur ? 'erreur' : 'ok' }));
      // Le règlement officiel a été lu pour cette zone : une valeur qu'il ne donne pas n'est pas « inconnue », et le web (pages anciennes) ne la remplace pas
      // Taux de taxe d'aménagement trouvé (délibération) : repris dans le bilan si l'utilisateur n'en a pas saisi
      const ta = S.trous.find(t => t.cle === 'ta')?.reponse;
      if (ta && ta.taux_pct >= 0.5 && ta.taux_pct <= 20 && S.bilanP.tauxTA == null) { S.bilanP.tauxTA = ta.taux_pct; S.taWeb = ta; }
      const nr = S.zp ? null : reglesDuWeb(S.rules, S.trous.find(t => t.cle === 'regles'));
      if (nr) { S.rules = nr; S.synthAI = null; recompute(); } else render();
      majStatut();
    });
}

// Périmètre d'attente de projet (L151-41 5°) : codé 05-07 dans le standard CNIG, ce n'est pas un emplacement réservé
const isPAPAG = p => (p.properties.typepsc === '05' && p.properties.stypepsc === '07') || /constructibilit[ée] limit|attente de projet|L\.?\s?151-41/i.test(`${p.properties.libelle} ${p.properties.txt}`);
// Un polygone d'inconstructibilité qui recouvre exactement le périmètre d'attente en est un doublon
const doublonPAPAG = p => S.gpu.prescriptions.some(q => isPAPAG(q) && q.geometry && p.geometry && Math.abs(turf.area(q) - turf.area(p)) < 0.01 * turf.area(q));
function exclusions() {
  const ex = [];
  for (const p of S.gpu.prescriptions) {
    if (!p.geometry || !/Polygon/.test(p.geometry.type) || isPAPAG(p)) continue;
    const t = `${p.properties.libelle} ${p.properties.txt}`;
    // « Emplacement réservé SMS1 : servitude de mixité sociale » (Lille) n'est pas une emprise réservée : il couvre toute la zone
    if (/espace boisé|EBC/i.test(t) || (/emplacement réservé/i.test(t) && !/mixit|taille de logement|servitude/i.test(t)) || ['01', '05'].includes(p.properties.typepsc)) ex.push(p);
    else if (/inconstructib/i.test(t) && !doublonPAPAG(p)) ex.push(p);
  }
  for (const p of S.rules.empriseGraphique || []) ex.push(p); // emprise 0 % dessinée sur le plan
  if (S.rules.reculCimetiere > 0) for (const c of S.cimetieres) if (c.dist <= S.rules.reculCimetiere + 5) { try { ex.push(turf.buffer(c.f, S.rules.reculCimetiere, { units: 'meters' })); } catch {} }
  if (S.gpu.cc && S.gpu.secteurs?.length) { // hors secteur constructible de la carte communale
    const zc = S.gpu.secteurs.filter(f => D.ccConstructible(f.properties));
    try { let u = zc[0]; for (const f of zc.slice(1)) u = turf.union(turf.featureCollection([u, f])) || u; const d = u ? turf.difference(turf.featureCollection([turf.feature(S.parcel.geometry), u])) : S.parcel; if (d) ex.push(d); } catch {}
  }
  // Parcelle à cheval sur plusieurs zones : on ne bâtit que dans la zone étudiée
  const zp = S.gpu.zonesParcelle || [];
  if (zp.length > 1 && S.zone) {
    const z = zp.find(x => x.libelle === S.zone.properties.libelle);
    if (z) { try { let u = z.features[0]; for (const f of z.features.slice(1)) u = turf.union(turf.featureCollection([u, f])) || u; const d = turf.difference(turf.featureCollection([turf.feature(S.parcel.geometry), u])); if (d && turf.area(d) > 20) ex.push({ ...d, properties: { ...(d.properties || {}), horsZone: true } }); } catch {} }
  }
  for (const e of S.eau) if (e.dist <= (S.rules.reculCoursEau || 0) + 5) { try { ex.push(turf.buffer(e.f, S.rules.reculCoursEau, { units: 'meters' })); } catch {} }
  return ex;
}

// Ville dense : les valeurs par défaut (reculs de banlieue) faussent tout ; on prend les valeurs types du tissu
function reglesUrbaines() {
  if (!S.gpu || S.gpu.rnu || S.gpu.cc || S.rules.urbain) return;
  if (R.estUrbainDense(S.zone, S.existant, S.parcelArea)) S.rules = R.urbainRules(S.rules, S.existant);
}
function recompute() {
  reglesUrbaines();
  // Règles dessinées sur le plan (emprise par polygone, hauteur par secteur) : elles priment sur les valeurs types
  if (S.gpu && !S.rules.graphique && S.gpu.prescriptions?.length) S.rules = R.reglesGraphiques(S.rules, S.gpu.prescriptions, S.parcel);
  const r = S.rules;
  // Bande de constructibilité : ordre continu dans la bande, hauteur réduite au-delà
  const rg = r.bande > 0 ? { ...r, bandePoly: Geo.bandePoly(S.parcel, S.edges, r.bande) } : r;
  const ex = exclusions();
  S.buildable = Geo.footprintZone(S.parcel, S.edges, rg, ex);
  S.surfReculs = (() => { const z = ex.length ? Geo.footprintZone(S.parcel, S.edges, rg, []) : S.buildable; return z ? turf.area(z) : 0; })();
  S.allScen = Geo.scenarios(S.parcel, S.buildable, rg, S.ter, S.voies);
  S.picks = Geo.pickScenarios(S.allScen, S.ter);
  // Tissu pavillonnaire ou RNU : on propose aussi des maisons individuelles
  if (S.gpu.cc || S.gpu.rnu || r.hauteur <= 10) { try { const m = Geo.maisons(S.parcel, S.buildable, r, S.ter, S.voies); if (m) S.picks.push(m); } catch (e) { console.warn(e); } }
  // Parti d'aménagement : implantation conseillée et pourquoi (ajoutée aux scénarios si elle est nouvelle)
  const parti = () => {
    try { S.parti = PA.partiLocal(S); } catch (e) { S.parti = null; console.warn(e); }
    if (S.parti?.reco && S.parti.recoIdx < 0) { S.picks.push({ ...S.parti.reco, label: 'Parti recommandé', cle: 'parti' }); S.parti.recoIdx = S.picks.length - 1; }
  };
  // Garder le bâti existant et construire à côté : la distance entre bâtiments s'applique aussi à lui
  S.aCote = null;
  if (S.buildable && S.existant?.batiments?.length && S.existant.sdp >= 40) {
    try {
      const gap = Math.max(r.entreBatimentsMin || 0, r.prospectRatio ? r.hauteur * r.prospectRatio : 0, 4);
      let z = S.buildable;
      for (const b of S.existant.batiments.filter(b => b.part > 0.5)) { if (!z) break; z = turf.difference(turf.featureCollection([z, turf.buffer(b.f, gap, { units: 'meters', steps: 4 })])); }
      const sc = z ? Geo.scenarios(S.parcel, z, rg, S.ter, S.voies) : [];
      S.aCote = { gap, sdp: sc.reduce((m, x) => Math.max(m, x.sdp || 0), 0) };
    } catch (e) { console.warn(e); }
  }
  parti();
  if (!S.selManuel) { const i = S.partiIA?.recoIdx ?? S.parti?.recoIdx; if (i >= 0 && i < S.picks.length) S.selIdx = i; }
  if (S.selIdx >= S.picks.length) S.selIdx = 0;
  S.constats = A.analyse({ dep: S.parcel.properties.code_dep, zone: S.zone, gpu: S.gpu, rules: r, risques: S.risques, eau: S.eau, surEau: S.surEau, ter: S.ter, scen: S.picks, parcelArea: S.parcelArea, perimetre: S.perimetre, existant: S.existant, permis: S.permis, ruiss: S.ruiss, etudes: S.etudes, cimetieres: S.cimetieres, patrimoine: S.patrimoine, voies: S.voies, surfReculs: S.surfReculs, surfConstructible: S.buildable ? turf.area(S.buildable) : 0, trous: S.trous, papag: S.gpu.prescriptions.filter(p => isPAPAG(p) || (/inconstructib/i.test(p.properties.libelle || '') && doublonPAPAG(p))), texteReglement: S.zp?.texte, edges: S.edges, densite: S.densite, nature: S.nature, oap: S.oap, sru: S.sru, social: S.social, typologie: S.typologie, assain: S.assain, chaleur: S.chaleur, archeo: S.archeo, padd: S.padd, dg: S.dg, scot: S.scot, rpg: S.rpg, pluDate: datePLU(), nums: (S.parcel.properties.numeros || [S.parcel.properties.numero]).map(n => parseInt(n, 10)) });
  constatExistant();
  corrigerConstats();
  S.bloque = ['A', 'N', 'AUs'].includes(S.zone?.properties?.typezone);
  const parDefaut = ['hauteur', 'ces', 'reculVoie', 'reculLimites'].filter(k => /défaut|valeur type/i.test(r[k + 'Source'] || '')).length >= 2;
  // un bilan par scénario : individuel groupé en maisons, le reste en collectif
  S.bilans = S.bloque ? [] : S.picks.map(pk => A.bilan(pk.sdp, r, S.dvf, S.idf, { ...S.bilanP, parcelArea: S.parcelArea, reglesParDefaut: parDefaut, typo: pk.cle === 'maisons' ? 'maisons' : 'collectif', nbLots: pk.cle === 'maisons' ? pk.nbBlocs : null }));
  S.bilan = S.bilans[S.selIdx] || null;
  S.bilanAgent = bilanAgent(r, parDefaut);
  const pm = S.picks.find(x => x.cle === 'maisons');
  S.lotissement = S.bloque || !pm ? null : A.lotissement(pm.nbBlocs, S.parcelArea, S.dvf, S.bilanP);
  S.synth = A.localSynthese(S.constats, S.picks[S.selIdx] || S.picks[0], S.bilan, S.existant);
  parti(); // second passage : le programme dépend du bilan
  try { S.controles = RL.controles(S); } catch (e) { S.controles = [{ gravite: 'faible', point: 'Contrôles interrompus', pourquoi: e.message, source: 'Relecteur' }]; }
  drawScenario();
  render();
}

// Démolir ou garder : on dit clairement pourquoi le neuf n'est possible qu'après démolition (ou pas)
function constatExistant() {
  const ex = S.existant, a = S.aCote, r = S.rules;
  const best = (S.parti?.recoIdx >= 0 && S.picks[S.parti.recoIdx]) || S.picks.reduce((m, x) => x.sdp > (m?.sdp || 0) ? x : m, null);
  const cb = r.combles ? ', plus un niveau de combles' : '';
  if (!ex || !a || !best || ex.sdp < 40) return;
  const ecart = r.prospectRatio >= 1 ? `une distance au moins égale à leur hauteur (environ ${fmt(a.gap, 1)} m ici)` : `au moins ${fmt(a.gap, 1)} m`;
  if (a.sdp < 60) S.constats.push({ domaine: 'Existant', gravite: 'majeur', titre: 'Garder le bâtiment existant et construire à côté : pas la place',
    detail: `Le PLU impose entre deux bâtiments d'un même terrain ${ecart}, en plus des reculs aux limites. À côté du bâtiment existant (environ ${fmt(ex.sdp)} m² de plancher), il ne reste donc pas la place d'un bâtiment neuf. Un bâtiment neuf n'est possible qu'en démolissant : environ ${fmt(best.sdp)} m² de plancher${cb}. Sans démolir, on peut agrandir ou surélever l'existant, dans la limite de la hauteur et de l'emprise autorisées.`,
    source: 'Moteur d\'implantation, règles retenues + BD TOPO', parade: 'Comparer les deux voies : démolir pour reconstruire (permis de démolir, accord de l\'ABF en secteur protégé), ou garder et agrandir l\'existant.' });
  else S.constats.push({ domaine: 'Existant', gravite: 'info', titre: `Garder le bâtiment existant et construire à côté : environ ${fmt(a.sdp)} m² neufs`,
    detail: `En gardant le bâtiment existant (environ ${fmt(ex.sdp)} m²) et en respectant ${ecart} entre les deux, un bâtiment neuf d'environ ${fmt(a.sdp)} m² tient encore sur le terrain, contre environ ${fmt(best.sdp)} m² si l'on démolit.`,
    source: 'Moteur d\'implantation, règles retenues + BD TOPO', parade: 'Chiffrer les deux voies dans le bilan.' });
}

// ---------------- Corrections de l'agent IA, appliquées à chaque onglet ----------------
const CS = () => S?.agent?.resultat?.corrections_site || null;
const normT = t => String(t || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const REGLES_AGENT = { hauteur: 'Hauteur maximale', ces: 'Emprise au sol', reculVoie: 'Recul sur rue', reculLimites: 'Recul aux limites', pleineTerre: 'Pleine terre', stationnement: 'Stationnement', logementSocial: 'Logements sociaux' };
// Règles et prix vérifiés par l'agent : posés une fois, puis tout est recalculé (implantation, bilans, contraintes)
function appliquerAgent() {
  const c = CS();
  if (!c || S.agentApplique) return;
  S.agentApplique = true;
  S.reglesAgent = [];
  for (const [k, o] of Object.entries(c.regles || {})) {
    if (!(k in REGLES_AGENT) || !o || typeof o !== 'object') continue;
    const sk = SRC_KEY[k] || k + 'Source', avant = S.rules[k];
    const v = typeof o.valeur === 'number' && isFinite(o.valeur) && o.valeur >= 0 ? o.valeur : null;
    if (v != null) S.rules[k] = v;
    else if (k === 'ces') S.rules.ces = 0; // 0 = pas de limite
    // hauteur au faîtage : le toit prend le dernier niveau, on compte les niveaux à l'égout (combles en plus)
    if (k === 'hauteur' && v != null && /fa[iî]tage/i.test(o.mesure || '')) { S.rules.hauteurFaitage = v; S.rules.hauteur = Math.max(3.5, v - 3.5); S.rules.combles = true; }
    if (k === 'hauteur' && v != null && /acrot/i.test(o.mesure || '')) { S.rules.combles = false; delete S.rules.hauteurFaitage; }
    // règle par paliers lue dans le texte : on la garde, la valeur par logement n'en est qu'un équivalent
    if (k === 'stationnement' && S.rules.stationnementPaliers?.length && !o.paliers_lus) { S.rules.stationnement = avant; }
    if (k === 'logementSocial' && S.rules.logementSocialPaliers?.length && !o.paliers_lus) { S.rules.logementSocial = avant; }
    // Recul aux limites : « sur au moins une limite latérale », « égal à H avec un minimum de 4 m » ne veut pas dire 12 m de tous les côtés
    if (k === 'reculLimites' && v != null) {
      if (o.sur_limites_laterales) S.rules.limitesLaterales0 = true;
      if (o.egale_hauteur || typeof o.ratio_hauteur === 'number') { S.rules.reculLimitesEgaleH = true; if (typeof o.ratio_hauteur === 'number' && o.ratio_hauteur > 0) S.rules.reculLimitesRatio = o.ratio_hauteur; }
      const t = `${o.source || ''} ${o.detail || ''}`;
      if (/(?:sur|en|contre)\s+(?:au moins\s+)?(?:une|l.une|les?|la|deux)\s+(?:des\s+)?(?:deux\s+)?limites?\s+(?:séparatives?\s+)?latérales?|mitoyennet|limite à limite|ordre continu/i.test(t)) S.rules.limitesLaterales0 = true;
      if (/égale?s?\s+(?:à\s+)?(?:la\s+)?(?:hauteur|H\b)|=\s*H\b|\bH\s+avec/i.test(t)) {
        const mn = /(\d+(?:[.,]\d+)?)\s*m(?:ètres?)?\s*(?:au\s+)?minimum|minimum\s+(?:de\s+)?(\d+(?:[.,]\d+)?)\s*m/i.exec(t);
        S.rules.reculLimitesEgaleH = true;
        if (mn) S.rules.reculLimites = parseFloat((mn[1] || mn[2]).replace(',', '.'));
      }
    }
    S.rules[sk] = `Vérifié par nos agents${v == null ? ' : non réglementé' : ''} · ${o.source || 'source non citée'}`;
    S.reglesAgent.push({ cle: k, nom: REGLES_AGENT[k], avant, apres: v, source: o.source || '' });
  }
  // Distance entre deux bâtiments sur le même terrain (clé entreBatiments, ou ligne « distance entre bâtiments » des corrections)
  const eb = c.regles?.entreBatiments;
  const ebTxt = eb ? `${eb.regle || ''} ${eb.source || ''}` : (S.agent.resultat.corrections || []).filter(x => /distance entre (?:les )?(?:deux )?b[aâ]timents|entre (?:deux )?constructions/i.test(x?.donnee || '')).map(x => x.valeur_verifiee || '').join(' ');
  if (eb || ebTxt) {
    const ratio = typeof eb?.ratio_hauteur === 'number' ? eb.ratio_hauteur : eb?.egale_hauteur ? 1 : /\bH\s*\/\s*2|moitié/i.test(ebTxt) && !/\bH\b(?!\s*\/)/.test(ebTxt.replace(/H\s*\/\s*2/gi, '')) ? 0.5 : /\bH\b|hauteur/i.test(ebTxt) ? 1 : null;
    const mn = typeof eb?.valeur === 'number' ? eb.valeur : (m => m ? parseFloat((m[1] || m[2]).replace(',', '.')) : null)(/(\d+(?:[.,]\d+)?)\s*m(?:ètres?)?\s*(?:au\s+)?minimum|minimum\s+(?:de\s+)?(\d+(?:[.,]\d+)?)\s*m/i.exec(ebTxt));
    if (ratio != null) S.rules.prospectRatio = ratio;
    if (mn != null) S.rules.entreBatimentsMin = mn;
    if (ratio != null || mn != null) S.rules.entreBatimentsSource = `Vérifié par nos agents · ${(eb?.source || ebTxt).slice(0, 200)}`;
  }
  const pv = c.prix_vente_m2;
  if (pv && typeof pv.valeur === 'number' && pv.valeur > 300 && !S.bilanP.prixNeufM2) { S.bilanP.prixNeufM2 = pv.valeur; S.bilanP.prixNeufSource = `vérifié par nos agents : ${pv.source || 'source non citée'}`; }
  recompute();
}
// Points faux retirés, points trouvés par l'agent ajoutés (recalculé à chaque recompute)
function corrigerConstats() {
  const c = CS();
  if (!c) return;
  const faux = (c.constats_faux || []).map(normT).filter(t => t.length > 3);
  S.constatsRetires = [];
  if (faux.length) S.constats = S.constats.filter(x => { const t = normT(x.titre); const ko = faux.some(f => t === f || t.includes(f) || f.includes(t)); if (ko) S.constatsRetires.push(x); return !ko; });
  const G = ['bloquant', 'majeur', 'mineur', 'info'];
  // Un point « bloquant » ne bloque pas si les agents retiennent eux-mêmes un programme constructible : il le limite
  const prog = S.agent?.resultat?.capacite?.programme || '', constructible = /\d/.test(prog) && !/aucun|impossible|inconstructible/i.test(prog);
  for (const a of c.constats_ajoutes || []) {
    if (!a?.titre) continue;
    const g = G.includes(a.gravite) ? a.gravite : 'mineur';
    S.constats.push({ domaine: a.domaine || 'Vérification', gravite: g === 'bloquant' && constructible ? 'majeur' : g, titre: a.titre, detail: a.detail || '', source: `Vérification · ${a.source || 'source non citée'}`, agent: true });
  }
  S.constats.sort((x, y) => G.indexOf(x.gravite) - G.indexOf(y.gravite));
}
// Bilan refait sur le programme retenu par l'agent (OAP, règlement vérifié)
function bilanAgent(r, parDefaut) {
  const pg = CS()?.programme;
  if (!pg || !(pg.logements > 0 || pg.surface_plancher_m2 > 0)) return null;
  const mais = /maison|individu/i.test(pg.typologie || '');
  const sdp = pg.surface_plancher_m2 > 0 ? pg.surface_plancher_m2 : pg.logements * (mais ? 105 : 68);
  const n = x => typeof x === 'number' && isFinite(x) && x >= 0 ? x : null;
  try { const b = A.bilan(sdp, r, S.dvf, S.idf, { ...S.bilanP, parcelArea: S.parcelArea, reglesParDefaut: parDefaut && !S.reglesAgent?.length, typo: mais ? 'maisons' : 'collectif', nbLots: mais && pg.logements > 0 ? pg.logements : null,
    places: n(pg.places_stationnement), placesSousSol: n(pg.places_sous_sol), logementsSociaux: n(pg.logements_sociaux) }); return b && { ...b, programme: pg, sdpAgent: sdp }; }
  catch (e) { console.warn(e); return null; }
}
const bandeauAgent = html => S.avecAgent && S.agent && !S.agent.resultat ? `<div class="card"><p class="err" style="margin:0">La vérification n'a pas pu aboutir${S.agent.erreur ? ` (${esc(S.agent.erreur)})` : S.agent.statut ? ` (${esc(S.agent.statut)})` : ''} : ce qui suit n'a pas été vérifié et ne doit pas être transmis tel quel.</p></div>` : S.agent?.resultat ? `<div class="card" style="border-left:4px solid var(--ok,#2e7d32)"><h2 style="margin-bottom:4px">Vérifié par nos agents <span class="tag">confiance ${esc(S.agent.resultat.confiance || '?')}</span></h2>${html}</div>` : '';

async function readReglement(force) {
  const id = runId;
  if (S.gpu.cc) { S.rulesState = 'cc'; finish(); return; } // carte communale : pas de règlement écrit, RNU
  if (!S.zone) { S.rulesState = S.gpu.rnu ? 'rnu' : 'pas-de-zone'; recompute(); finish(); return; }
  const url = D.reglementUrl(S.zone, S.gpu.details);
  if (!url) { S.rulesState = 'pas-de-pdf'; recompute(); finish(); return; }
  S.reglementUrl = url;
  try {
    if (!S.pages || force) {
      S.rulesState = 'pdf'; render();
      // Un PDF qui ne répond pas ne doit pas bloquer la suite (recherches ciblées, relecture)
      const prog = (i, n) => { if (id === runId) status(`Lecture du règlement : page ${i} sur ${n}…`, 45 + 30 * i / n); };
      // une coupure réseau passagère ne doit pas faire abandonner le règlement : un second essai
      try { S.pages = await R.pdfPages(url, prog, 90000); }
      catch (e) { if (!/network|fetch|réseau|Failed/i.test(e.message)) throw e; await new Promise(r => setTimeout(r, 2000)); S.pages = await R.pdfPages(url, prog, 90000); }
    }
    if (id !== runId) return;
    S.zp = R.zonePages(S.pages, S.zone.properties.libelle);
    // Règlement découpé en plusieurs fichiers (livres, dispositions générales à part) : on essaie les autres pièces
    const pages0 = S.pages, url0 = S.reglementUrl;
    if (!S.zp || S.pages.length < 3) {
      for (const u of D.reglementFichiers(S.zone, S.gpu.details).filter(u => u !== url).slice(0, 6)) {
        status(`Le règlement est en plusieurs fichiers : lecture de ${esc(decodeURIComponent(u.split('/').pop()))}…`, 70);
        try { const pg = await R.pdfPages(u, null, 60000); const zp = R.zonePages(pg, S.zone.properties.libelle); if (zp) { S.pages = pg; S.zp = zp; S.reglementUrl = u; break; } } catch {}
        if (id !== runId) return;
      }
    }
    // Logements sociaux : le règlement entier (dispositions générales comprises), pas seulement les pages de la zone
    lireSocial(pages0, url0);
    try { S.dg = { url: url0, passages: PC.dispositionsGenerales(pages0, pages0 === S.pages ? S.zp : null) }; } catch (e) { console.warn('DG', e); }
    if (!S.zp) { S.rulesState = 'zone-introuvable'; appliquerSocial(); recompute(); finish(); return; }
    const key = apiKey();
    if (key) {
      S.rulesState = 'ia'; render(); status(`Lecture du règlement…`, 80);
      try {
        S.rules = { ...await R.aiRules(key, S.zone.properties.libelle, S.zp, S.gpu.details?.title), epaisseur: S.rules.epaisseur };
        S.rulesState = 'ok-ia';
      } catch (err) {
        // Clé refusée, quota, réseau : on retombe sur la lecture par mots-clés
        S.rules = { ...R.regexRules(S.zp.texte, S.zone.properties.libelle), epaisseur: S.rules.epaisseur };
        S.rulesState = 'ok-motifs'; S.rulesErr = `Lecture détaillée indisponible (${err.message}) : lecture par mots-clés à la place.`;
      }
    } else {
      S.rules = { ...R.regexRules(S.zp.texte, S.zone.properties.libelle), epaisseur: S.rules.epaisseur };
      S.rulesState = 'ok-motifs';
    }
  } catch (err) {
    S.rulesState = 'erreur'; S.rulesErr = err.message;
  }
  if (id !== runId) return;
  appliquerSocial();
  recompute();
  finish();
}
function lireSocial(pages0, url0) {
  if (AVEUGLE) { S.social = null; S.typologie = null; return; }
  try {
    const zl = S.zone?.properties?.libelle;
    const a = OB.socialDansReglement(S.pages, zl, S.zp ? { debut: S.zp.debut, fin: S.zp.fin } : null), b = pages0 && pages0 !== S.pages ? OB.socialDansReglement(pages0, zl) : { passages: [], retenu: null };
    const nomF = u => { try { return decodeURIComponent(u.split('/').pop()); } catch { return 'règlement'; } };
    a.passages.forEach(x => x.url = S.reglementUrl); b.passages.forEach(x => x.url = url0);
    const passages = [...a.passages, ...b.passages].slice(0, 8);
    const retenu = a.retenu || b.retenu;
    S.social = { passages, retenu: retenu && { ...retenu, fichier: nomF(retenu.url || S.reglementUrl || '') } };
    const pl = S.zp ? { debut: S.zp.debut, fin: S.zp.fin } : null;
    S.typologie = [...OB.typologieDansReglement(S.pages, zl, pl), ...(pages0 && pages0 !== S.pages ? OB.typologieDansReglement(pages0, zl, null) : [])].slice(0, 5);
  } catch (e) { console.warn(e); S.social = null; }
}
// Taux lu dans le règlement entier : repris seulement si la lecture de la zone n'en a pas donné
function appliquerSocial() {
  const t = S.social?.retenu;
  if (!t || S.rules.logementSocial > 0) return;
  S.rules = { ...S.rules, logementSocial: t.pct, logementSocialSeuil: t.seuilLogements || null, logementSocialSeuilM2: t.seuilM2 || null,
    logementSocialSource: `Règlement p. ${t.page}${t.toutes ? ' (dispositions valables pour toutes les zones)' : ''}${t.seuilLogements ? `, à partir de ${t.seuilLogements} logements` : t.seuilM2 ? `, au-delà de ${t.seuilM2} m² de plancher` : ''} : « ${t.phrase.slice(0, 220)}… »` };
}

async function finish() {
  const id = runId;
  const key = apiKey();
  if (!S.webDiffere) lancerTrous(id);
  if (key && S.webP && !S.web) { status('Analyse en cours…', 90); await Promise.race([S.webP, new Promise(r => setTimeout(r, 45000))]); if (id !== runId) return; }
  if (key && (!S.synthAI || !S.partiIA)) {
    S.aiState = 'en-cours'; render(); status('Analyse en cours…', 92);
    const doss = dossier();
    await Promise.all([
      S.synthAI ? null : A.aiSynthese(key, doss).then(j => { S.synthAI = j; S.aiState = 'ok'; }).catch(err => { S.aiState = 'erreur'; S.aiErr = err.message; }),
      S.partiIA || !S.parti ? null : PA.partiIA(key, doss, S.parti, S.picks).then(j => { S.partiIA = j; }).catch(err => { S.partiErr = err.message; }),
    ]);
    if (id !== runId) return;
    if (S.partiIA) recompute();
  }
  const secs = Math.round((new Date() - S.startedAt) / 1000);
  status(`Analyse terminée en ${secs} s.${S.errors.length ? ` <span class="err">${S.errors.length} source(s) indisponible(s).</span>` : ''} Relecture en cours…`);
  render();
  await relire(id, key);
  if (id !== runId) return;
  S.dureeAnalyse = Math.round((new Date() - S.startedAt) / 1000);
  majStatut();
  journaliser(S);
  if (S.avecAgent && !S.agent && !S.webDiffere) lancerAgent(true);
}

// Agent relecteur : lit les annexes, puis (avec clé) fait relire tout le dossier par Claude
async function relire(id, key) {
  if (!S.annexes) {
    S.relState = 'annexes'; render();
    try { S.annexes = await RL.lireAnnexes(S, (i, n, f) => { if (id === runId) status(`Relecture : annexe ${i} sur ${n} (${esc(f)})…`, 95); }); }
    catch (e) { S.annexes = []; }
    if (id !== runId) return;
  }
  if (key && !S.relIA) {
    S.relState = 'ia'; render(); status('Analyse en cours…', 97);
    try { S.relIA = await RL.relecteurIA(key, dossier(), S.controles, S.annexes); }
    catch (e) { S.relErr = e.message; }
    if (id !== runId) return;
  }
  S.relState = 'ok'; render();
}

// ---------------- Agent vérificateur (Claude Platform, via le relais) ----------------
const COUT_AGENT = "environ 1 à 3 $ (plafond 3 $), et quelques minutes";
function vAgent() {
  const A_ = S.agent;
  if (!A_) return '';
  const r = A_.resultat;
  if (!r) return `<div class="card"><h2>Vérification aux sources officielles</h2>
    ${A_.erreur ? `<p class="err">${esc(A_.erreur)}</p>` : `<div class="loader-l"><span class="spin"></span> Vérification en cours · ${chrono(S.startedAt)}</div>`}</div>`;
  const vc = /défavorable/.test(r.verdict) ? 'bloquant' : /difficile|conditions/.test(r.verdict) ? 'majeur' : 'info';
  return `<div class="card"><h2>Vérification aux sources officielles <span class="tag">confiance ${esc(r.confiance || '?')}</span></h2>
    <div class="f ${vc}"><div class="t">${esc(r.verdict)}${r.verdict_change ? ' (verdict corrigé)' : ''}</div><div class="d">${esc(r.resume)}</div></div>
    ${r.capacite?.programme ? `<p style="font-size:14px;margin:6px 0"><b>Capacité :</b> ${esc(r.capacite.programme)} <span class="hint">(${esc(r.capacite.base || '')}${r.capacite.detail ? ' : ' + esc(r.capacite.detail) : ''})</span></p>` : ''}
    ${r.corrections?.length ? `<h3 style="margin:10px 0 4px;font-size:14px">Corrigé</h3>${r.corrections.map(c => `<div class="f majeur"><div class="t">${esc(c.donnee)}</div><div class="d">Première lecture : ${esc(c.valeur_site)}. Vérifié : <b>${esc(c.valeur_verifiee)}</b></div><div class="s">${lien(c.source)}</div></div>`).join('')}` : ''}
    ${r.ajouts?.length ? `<h3 style="margin:10px 0 4px;font-size:14px">Trouvé en plus</h3>${r.ajouts.map(c => `<div class="f mineur"><div class="t">${esc(c.sujet)} : ${esc(c.constat)}</div><div class="d">${esc(c.consequence)}</div><div class="s">${lien(c.source)}</div></div>`).join('')}` : ''}
    ${r.obligations?.length ? `<h3 style="margin:10px 0 4px;font-size:14px">Ce que le projet devra respecter (${r.obligations.length})</h3>${r.obligations.map(o => `<div class="f ${o.statut === 's\'applique' ? 'majeur' : o.statut === 'à vérifier' ? 'mineur' : 'info'}"><div class="t">${esc(o.sujet)} : ${esc(o.regle)} <span class="tag">${esc(o.statut || '')}</span>${o.dans_le_dossier === false ? ' <span class="tag">absent du dossier</span>' : ''}</div>${o.consequence ? `<div class="d">${esc(o.consequence)}</div>` : ''}<div class="s">${lien(o.source)}</div></div>`).join('')}` : ''}
    ${r.a_faire?.length ? `<h3 style="margin:10px 0 4px;font-size:14px">À faire</h3><ol class="l">${r.a_faire.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    ${r.verifications?.length ? `<details style="margin-top:6px"><summary style="cursor:pointer;font-size:14px">Vérifications obligatoires (${r.verifications.filter(v => v.statut === 'confirmé').length} confirmées, ${r.verifications.filter(v => v.statut === 'corrigé').length} corrigées, ${r.verifications.filter(v => v.statut === 'non vérifiable').length} non vérifiables)</summary>${r.verifications.map(v => `<div class="f ${v.statut === 'corrigé' ? 'majeur' : v.statut === 'confirmé' ? 'info' : 'mineur'}"><div class="t">${esc(v.point)} : ${esc(v.statut)}</div><div class="d">${esc(v.detail)}</div><div class="s">${lien(v.source)}</div></div>`).join('')}</details>` : ''}</div>`;
}
const lien = t => esc(t || '').replace(/https?:\/\/[^\s)»"]+/g, u => `<a href="${u}" target="_blank" rel="noopener">${u.length > 70 ? u.slice(0, 67) + '…' : u}</a>`);

async function relaisPost(chemin, corps) {
  const code = chemin.startsWith('/agent/') ? codeAgent() : null;
  const go = async neuf => { const p = await laissezPasser(exaCfg(), neuf); return fetch(RELAIS + chemin, { method: 'POST', headers: { 'content-type': 'application/json', ...(p ? { 'x-pass': p } : {}), ...(code ? { 'x-agent': code } : {}) }, body: JSON.stringify(corps) }); };
  let r = await go(false);
  if (r.status === 401) r = await go(true);
  const j = await r.json().catch(() => ({}));
  if (j.code_agent) { store.set('codeAgent', null); throw new Error(`${j.error}. Le code vous sera redemandé à la prochaine analyse approfondie.`); }
  if (!r.ok) throw new Error(j.error?.message || j.error || `relais ${r.status}`);
  return j;
}

// Lancé par « Analyser avec l'agent IA » (le coût a été confirmé avant l'analyse)
async function lancerAgent() {
  if (!S || S.agent) return;
  const id = runId, sess = S;
  S.ia = true; S.agent = { statut: 'préparation' }; render();
  // L'agent doit recevoir tout ce qu'on a collecté : on attend la recherche web et les recherches ciblées (2 min au plus)
  status('Analyse approfondie en cours…', 96);
  await Promise.race([Promise.allSettled([S.webP, S.trousP].filter(Boolean)), new Promise(r => setTimeout(r, 120000))]);
  if (id !== runId) return;
  // 1. lecture du règlement et synthèse par Claude (via le relais), pour donner à l'agent le meilleur dossier
  try { await readReglement(true); } catch {}
  if (id !== runId) return;
  sess.agent = { statut: 'démarrage' }; render();
  try {
    const d = { ...dossier(), geometrie_parcelle: arrondi(sess.parcel.geometry), insee: sess.parcel.properties.code_insee, section: sess.parcel.properties.section, numeros: sess.parcel.properties.numeros || [sess.parcel.properties.numero],
      zones_sur_parcelle: (sess.gpu.zonesParcelle || []).map(z => ({ zone: z.libelle, type: z.typezone, libelle: z.libelong, surface_m2: Math.round(z.aire), part_pct: Math.round(100 * z.part) })),
      oap: sess.oap || null, pieces_plu: pieces(), reglement_url: sess.reglementUrl || null,
      synthese_du_site: (s => s && { verdict: s.verdict, synthese: s.synthese, conseils: s.conseils, verifications: s.verifications })(sess.synthAI || sess.synth),
      bilans_par_scenario: (sess.bilans || []).map((b, i) => b && { scenario: sess.picks[i]?.label, typologie: b.typo, logements: b.nbLog, prix_vente_m2: b.prixNeuf, source_prix: b.prixSource, ca_ht: Math.round(b.caHT), prix_terrain_max: Math.round(b.prixTerrain), alerte: b.alerte || null }),
      lotissement: sess.lotissement && { lots: sess.lotissement.nbLots, surface_lot_m2: Math.round(sess.lotissement.surfLot), prix_lot: Math.round(sess.lotissement.prixLot), prix_terrain_max: Math.round(sess.lotissement.prixTerrain) },
      relecture_automatique: sess.relIA || sess.controles || null,
      rapport_complet: texteRapport(sess) };
    // ?variante=sonnet-xhigh (etc.) : banc d'essai des modèles, même dossier, même plafond
    const variante = new URLSearchParams(location.search).get('variante') || undefined;
    const r = await relaisPost('/agent/start', { dossier: d, resume: resumeLog(sess), variante });
    sess.agent = { statut: 'en cours', session: r.session, variante: r.variante };
    window.__agentSession = r.session;
    render(); majStatut();
    suivreAgent(sess);
  } catch (e) { sess.agent = { statut: 'erreur', erreur: /chemin non autoris|ANTHROPIC|LOGS/i.test(e.message) ? `L'analyse approfondie n'est pas disponible pour le moment (${e.message}).` : e.message }; render(); majStatut(); }
}
// Le rapport complet, tel que le client le recevrait, en texte (sans nom de client ni de société : il part au journal)
function texteRapport(s) {
  try {
    const html = reportHTML(s, 'pro', null, { esc, fmt, rulesBadge, RULE_FIELDS, SRC_KEY, annexeNom, client: '', emetteur: '' })
      .replace(/<(style|script|svg)[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<\/(p|li|tr|h\d|div|section|table|ol|ul)>|<br\s*\/?>/gi, '\n').replace(/<\/t[dh]>/gi, ' | ');
    const txt = new DOMParser().parseFromString(html, 'text/html').body.textContent;
    return txt.replace(/[ \t]+/g, ' ').replace(/\s*\n\s*/g, '\n').replace(/\n{2,}/g, '\n').trim().slice(0, 90000);
  } catch (e) { return `rapport indisponible : ${e.message}`; }
}
async function suivreAgent(sess) {
  for (let i = 0; i < 240; i++) { // jusqu'à 40 minutes
    await new Promise(r => setTimeout(r, 10000));
    try {
      const j = await relaisPost('/agent/poll', { session: sess.agent.session });
      Object.assign(sess.agent, { statut: j.statut, etapes: j.etapes, nb: j.nb_etapes, cout: j.cout_usd, resultat: j.resultat, dernier: j.dernier_message });
    } catch (e) { sess.agent.erreurPoll = e.message; }
    if (S === sess) { if (sess.agent.resultat) appliquerAgent(); render(); majStatut(); }
    if (sess.agent.statut !== 'en cours') return;
  }
}
const arrondi = g => JSON.parse(JSON.stringify(g, (k, v) => typeof v === 'number' ? Math.round(v * 1e6) / 1e6 : v));
function pieces() {
  const wm = S.gpu?.details?.writingMaterials || {}, q = S.zone?.properties || {};
  const part = q.partition || S.gpu?.details?.partition, id = q.gpu_doc_id || S.gpu?.details?.id;
  return Object.keys(wm).filter(f => /\.pdf$/i.test(f)).map(f => ({ piece: f, url: part && id ? `https://data.geopf.fr/annexes/gpu/documents/${encodeURIComponent(part)}/${encodeURIComponent(id)}/${encodeURIComponent(f)}` : wm[f] }));
}
// Ce que le journal garde d'une analyse : de quoi itérer, sans le nom du client
function resumeLog(s) {
  const p = s.parcel.properties, best = s.picks?.[s.selIdx];
  return {
    titre: `${p.nom_com} ${D.refTexte(p, true)}`, commune: p.nom_com, insee: p.code_insee, ref: D.refTexte(p, true), surface_m2: Math.round(s.parcelArea),
    zone: s.zone?.properties?.libelle || null, zones: (s.gpu?.zonesParcelle || []).map(z => `${z.libelle} ${Math.round(100 * z.part)} %`),
    verdict: (s.synthAI || s.synth)?.verdict || null, sdp_m2: best ? Math.round(best.sdp) : null, oap_logements: s.oap?.logements || null,
    constats: (s.constats || []).filter(c => c.gravite !== 'info').map(c => `${c.gravite} · ${c.titre}`).slice(0, 20),
    web: (s.web?.elements || []).map(e => ({ categorie: e.categorie, source: e.source_url })).slice(0, 20),
    regles: s.rulesState,
  };
}
// Journal de chaque analyse (sans IA, gratuit) : il sert à construire la liste des recherches prédéfinies
function journaliser(s) {
  if (s.journalise) return; s.journalise = true;
  relaisPost('/log', resumeLog(s)).catch(() => {});
}

// Date du PLU en vigueur, lue dans le nom normalisé du règlement sur le Géoportail
function datePLU() {
  const noms = [S.reglementUrl, ...Object.keys(S.gpu?.details?.writingMaterials || {})].filter(Boolean).map(u => { try { return decodeURIComponent(u.split('/').pop()); } catch { return u; } });
  return noms.map(PC.dateFichier).find(Boolean) || null;
}
function dossier() {
  const s = S.picks[S.selIdx];
  return {
    parcelle: { ref: D.refTexte(S.parcel.properties), nb_parcelles: S.membres?.length || 1, commune: S.parcel.properties.nom_com, surface_m2: Math.round(S.parcelArea), contenance_cadastrale_m2: S.parcel.properties.contenance || null, adresse: S.label },
    plu: { document: S.gpu.details?.title || S.gpu.docs[0]?.du_type, zone: S.zone?.properties?.libelle, description: S.zone?.properties?.libelong, rnu: S.gpu.rnu },
    regles: S.rules,
    contraintes: S.constats,
    relief: S.ter && { pente_pct: S.ter.pente, denivele_m: S.ter.denivele, eau_vers: S.ter.sensEauTexte },
    cours_eau: S.eau.slice(0, 3).map(e => ({ nom: e.nom, distance_m: e.dist, permanent: e.permanent })),
    servitudes: [...new Set(S.gpu.sup.map(x => `${x.properties.suptype} ${x.properties.nomsuplitt || ''}`))],
    risques: S.risques,
    ruissellement_relief: S.ruiss && { axe_traverse: S.ruiss.traverse, axe_proche: S.ruiss.axeProche, cuvette_proche: S.ruiss.cuvetteProche },
    etudes_publiques: S.etudes,
    trous_combles: (S.trous || []).filter(t => t.reponse).map(t => ({ sujet: t.titre, pourquoi: t.pourquoi, reponse: t.reponse, sources: t.sources })),
    recherche_web: S.web && { elements: S.web.elements, recherches_ciblees: S.web.recherches.map(r => ({ sujet: r.sujet, resultats: r.resultats.map(x => ({ titre: x.titre, url: x.url, date: x.date, extrait: x.extrait.slice(0, 300) })) })) },
    permis_deposes: S.permis?.ici?.map(x => ({ type: x.type, nature: x.nature, date: x.date, etat: x.etat, logements: x.logements, surface_m2: x.surfHab || x.surfLoc })),
    patrimoine_voisin: S.patrimoine?.map(x => ({ nom: x.nom, protection: x.libelle, distance_m: x.dist })),
    cimetiere_proche: S.cimetieres?.[0] && { distance_m: S.cimetieres[0].dist },
    facade_en_face_m: S.voies?.map(v => v.L),
    bati_existant: S.existant && { emprise_m2: Math.round(S.existant.emprise), sdp_estimee_m2: Math.round(S.existant.sdp), niveaux: S.existant.niveauxMax, logements: S.existant.logements, usages: S.existant.usages },
    cotes_parcelle: S.edges.map(e => ({ type: e.type, longueur_m: Math.round(e.longueur) })),
    scenarios: S.picks.map(p => ({ nom: p.label, orientation_deg: p.orientation, sdp_m2: Math.round(p.sdp), emprise_m2: Math.round(p.emprise), niveaux: p.niveaux, batiments: p.nbBlocs, terrassement_m3: p.terrassement, angle_avec_ecoulement_deg: p.barrageEau })),
    bilan: S.bilan && { prix_vente_m2: S.bilan.prixNeuf, ca_ht: Math.round(S.bilan.caHT), charge_fonciere: Math.round(S.bilan.charge), prix_terrain_max: Math.round(S.bilan.prixTerrain) },
    marche_dvf: S.dvf,
    assainissement: S.assain,
    reseau_de_chaleur: S.chaleur,
    archeologie_inrap_autour: S.archeo,
    pieces_du_plu: { date_du_document: datePLU()?.toISOString().slice(0, 10) || null, padd_passages_du_secteur: S.padd?.passages || null, dispositions_generales: S.dg?.passages || null, oap_exigences: S.oap?.exigences || null },
    scot: S.scot && !S.scot.erreur ? { ...S.scot, date: S.scot.date?.toISOString().slice(0, 10) || null } : null,
    terres_agricoles_pac: S.rpg && !S.rpg.erreur ? S.rpg : null,
    ...(AVEUGLE ? {} : { obligations_logement_social: { statut_sru_commune: S.sru, taux_retenu: S.rules.logementSocial || 0, source_taux: S.rules.logementSocialSource, passages_du_reglement: (S.social?.passages || []).map(x => ({ page: x.page, fichier: x.url, taux_pct: x.pct, seuil_logements: x.seuilLogements, seuil_m2: x.seuilM2, phrase: x.phrase })) },
    taille_typologie_logements: (S.typologie || []).map(x => ({ page: x.page, dans_la_zone: x.dansZone, toutes_zones: x.toutes, phrase: x.phrase })) }),
  };
}

// ---------------- Dessin ----------------
function drawScenario() {
  src('buildable').setData(S.buildable || EMPTY);
  const s = S.picks[S.selIdx];
  src('blocks').setData(turf.featureCollection((s?.etages || []).map(e => ({ ...e.poly, properties: { b: e.base, h: e.top } }))));
}
function drawFlow() {
  if (!S.ter || S.ter.pente < 1) { src('flow').setData(EMPTY); return; }
  const c = turf.centroid(S.parcel).geometry.coordinates;
  const L = Math.max(12, Math.sqrt(S.parcelArea) * 0.45);
  const a = turf.destination(c, L / 1000, S.ter.sensEau + 180), b = turf.destination(c, L / 1000, S.ter.sensEau);
  src('flow').setData(turf.featureCollection([
    turf.lineString([a.geometry.coordinates, b.geometry.coordinates], { k: 'line' }),
    turf.point(b.geometry.coordinates, { k: 'head', rot: S.ter.sensEau }),
  ]));
}

// ---------------- Rendu ----------------
const fItem = c => `<div class="f ${c.gravite}"><div class="t"><span class="tag ${c.gravite}">${esc(c.gravite)}</span>${esc(c.titre)}</div><div class="d">${esc(c.detail)}</div>${c.parade ? `<div class="p">${esc(c.parade)}</div>` : ''}<div class="s">${esc(c.domaine)} · ${esc(c.source)}</div></div>`;
const vClass = v => ({ 'favorable': 'favorable', 'favorable sous conditions': 'sous', 'difficile': 'difficile', 'défavorable': 'defavorable' }[v] || 'sous');

function render() {
  if (!S) return;
  const p = S.parcel.properties;
  if (!S.gpu) { out.innerHTML = `<div class="card"><h2>Parcelle</h2><div class="big">${esc(D.refTexte(p, true))} · ${esc(p.nom_com)}</div><p class="load">Collecte des données en cours…</p></div>`; return; }
  // Analyse avec l'agent : rien n'est montré tant qu'il n'a pas tout vérifié (on ne livre pas un rapport non relu)
  const attente = S.avecAgent && !S.webDiffere && !(S.agent && (S.agent.resultat || S.agent.erreur || (S.agent.statut && !/en cours|préparation|démarrage/.test(S.agent.statut))));
  $('#tabs').hidden = attente;
  if (attente) { out.innerHTML = vAttenteAgent(); bind(); return; }
  out.innerHTML = ({ synthese: vSynthese, regles: vRegles, contraintes: vContraintes, implantation: vImplantation, bilan: vBilan, rapport: vRapport })[tab]();
  bind();
}

// Attente de l'analyse approfondie : un loader et le temps écoulé, rien de technique (le détail est au journal)
const DUREE_APPROFONDIE = 10; // minutes, ordre de grandeur constaté
const chrono = t0 => { const s_ = Math.max(0, Math.round((Date.now() - (t0 ? +new Date(t0) : Date.now())) / 1000)); return `${Math.floor(s_ / 60)} min ${String(s_ % 60).padStart(2, '0')} s`; };
function vAttenteAgent() {
  const p = S.parcel.properties;
  const ecoule = (Date.now() - +new Date(S.startedAt)) / 60000;
  const reste = Math.max(1, Math.round(DUREE_APPROFONDIE - ecoule));
  return `<div class="card attente"><h2>Analyse approfondie · ${esc(D.refTexte(p, true))} · ${esc(p.nom_com)}</h2>
    <div class="loader"><span class="spin"></span><div><div class="loader-t" id="chrono">${chrono(S.startedAt)}</div><div class="hint">${ecoule < DUREE_APPROFONDIE ? `Encore ${reste} minute${reste > 1 ? 's' : ''} environ` : 'Presque terminé'}</div></div></div>
    <p style="margin:10px 0 0;font-size:14px">Nos agents lisent le plan local d'urbanisme en entier et vérifient chaque point du dossier aux sources officielles. Le rapport s'affichera à la fin, en une dizaine de minutes. Vous pouvez laisser la page ouverte.</p></div>`;
}
// Le chronomètre avance chaque seconde sans tout redessiner
setInterval(() => { const c = document.getElementById('chrono'); if (c && S?.startedAt) c.textContent = chrono(S.startedAt); }, 1000);

function vSynthese() {
  const s = S.picks[S.selIdx], z = S.zone?.properties, p = S.parcel.properties, ag = S.agent?.resultat;
  const syn = ag?.verdict ? { ...(S.synthAI || S.synth), verdict: ag.verdict, synthese: ag.resume || (S.synthAI || S.synth).synthese } : (S.synthAI || S.synth);
  const ai = ag?.verdict ? `<span class="tag">Vérifié par nos agents${ag.verdict_change ? ' · verdict corrigé' : ''}</span>` : S.synthAI ? '<span class="tag">Analyse approfondie</span>' : S.aiState === 'en-cours' ? '<span class="tag">Analyse en cours…</span>' : '<span class="tag">Synthèse automatique</span>';
  return `
  ${S.agent?.resultat ? '' : bandeauAgent('')}<div class="card"><h2>${(S.membres?.length || 1) > 1 ? `${S.membres.length} parcelles` : 'Parcelle'} ${esc(D.refTexte(p, true))} · ${esc(p.nom_com)}${S.label ? ` · ${esc(S.label)}` : ''}</h2>
    ${S.adresseDoute?.length ? `<p class="err" style="margin:0 0 6px">Adresse à confirmer : ${esc(S.adresseDoute.join(', '))}. Cliquez sur la bonne parcelle si ce n'est pas elle.</p>` : S.approx ? `<p class="hint" style="margin:0 0 6px">Adresse sans numéro : la parcelle la plus proche du point de la rue a été retenue. Cliquez sur la bonne parcelle si ce n'est pas elle.</p>` : ''}
    <p class="hint" style="margin:0 0 8px">${S.ajout ? '<b>Cliquez sur la carte</b> sur une parcelle pour l\'ajouter (ou la retirer). ' : ''}<button class="ghost" id="btnAjout">${S.ajout ? 'Terminer la sélection' : 'Ajouter ou retirer des parcelles voisines'}</button>${(S.membres?.length || 1) > 1 ? ` Terrain de ${fmt(S.parcelArea)} m² au total.` : ''}</p>
    ${ag?.capacite?.programme ? `<div class="huge">${esc(ag.capacite.programme)}</div><div class="hint" style="margin-top:2px">Capacité vérifiée par nos agents (${esc(ag.capacite.base || '')})${ag.capacite.detail ? ' : ' + esc(ag.capacite.detail) : ''}</div>` : (() => {
      const nomZ = `${/^zone/i.test(z?.libelle || '') ? '' : 'Zone '}${z?.libelle || ''}`;
      const psmv = S.constats.some(c => c.psmv), occ = S.constats.some(c => c.occupe), defRegles = S.constats.some(c => c.fiabilite && c.gravite !== 'info');
      if (S.bloque) return `<div class="huge">${esc(nomZ)} : ${z.typezone === 'AUs' ? 'urbanisable plus tard' : 'non constructible'}</div><div class="hint" style="margin-top:2px">${z.cc ? 'Secteur non constructible de la carte communale' : `Zone ${z.typezone === 'A' ? 'agricole' : z.typezone === 'N' ? 'naturelle' : 'à urbaniser fermée'}`} : construction neuve en principe interdite${z.typezone === 'AUs' ? " tant que le PLU n'a pas ouvert la zone" : ''}.${z.partParcelle && z.partParcelle < 0.98 ? ` Cette zone couvre ${fmt(100 * z.partParcelle)} % du terrain (${fmt(z.aireParcelle)} m²).` : ''}${S.oap?.logements ? ` Si la zone s'ouvre, l'OAP fixe le programme : environ ${S.oap.logements} logements${S.oap.typologie === 'individuel' ? ' individuels' : S.oap.typologie === 'collectif' ? ' collectifs' : ''}.` : z.typezone === 'AUs' ? ' Les règles de gabarit seront écrites à l\'ouverture de la zone : aucun volume ne peut être calculé aujourd\'hui.' : s ? ` Calcul théorique si la zone s'ouvrait : ${fmt(s.sdp)} m².` : ''}${S.oap?.densite && S.oap?.logements ? ` Densité de l'OAP : ${fmt(S.oap.densite, 1)} logements/ha.` : ''}</div>`;
      const bloq = S.constats.find(c => c.gravite === 'bloquant');
      if (bloq) return `<div class="huge">Bloqué : ${esc(bloq.titre.toLowerCase())}</div><div class="hint" style="margin-top:2px">${s ? `Calcul théorique si ce point était levé : ${fmt(s.sdp)} m².` : ''}</div>`;
      if (psmv && S.existant?.sdp) return `<div class="huge">Réhabilitation : ≈ ${fmt(S.existant.sdp)} m²</div><div class="hint" style="margin-top:2px">Immeuble existant en secteur sauvegardé : on part de l'existant (restauration, surélévation si le PSMV l'autorise).${s ? ` Le neuf (${fmt(s.sdp)} m²) n'est qu'un calcul théorique.` : ''}</div>`;
      if (!s && S.existant?.sdp > 0 && S.parcelArea < 400) return `<div class="huge">Existant : ≈ ${fmt(S.existant.sdp)} m²</div><div class="hint" style="margin-top:2px">Aucun bâtiment neuf ne tient avec les règles retenues (parcelle petite ou étroite) : le potentiel est dans l'existant (réhabilitation, surélévation).</div>`;
      if (!s && defRegles) return `<div class="huge">Volume non calculé</div><div class="hint" style="margin-top:2px">Les règles de la zone n'ont pas été lues : saisissez-les dans l'onglet Règles.</div>`;
      if (!s) return `<div class="huge">Non constructible en l'état</div>`;
      return `<div class="huge">${defRegles ? '≈ ' : ''}${fmt(s.sdp)} m²</div><div class="hint" style="margin-top:2px">de surface de plancher possible, ${s.niveaux} niveaux (R+${s.niveaux - 1}), ${s.nbBlocs} bâtiment(s)${defRegles ? ', sur des règles non lues : ordre de grandeur' : ''}${occ ? `. Terrain occupé (${S.existant?.logements ? S.existant.logements + ' logements' : fmt(S.existant?.sdp) + ' m² existants'}) : la maîtrise du foncier passe avant.` : ''}</div>`;
    })()}
    <p style="margin:10px 0 0"><span class="verdict ${vClass(syn.verdict)}">${esc(syn.verdict)}</span> ${ai}</p>
    <dl class="kv" style="margin-top:10px"><dt>Terrain</dt><dd>${(c => c && Math.abs(c - S.parcelArea) > 0.005 * c ? `${fmt(c)} m² au cadastre <span class="hint">(${fmt(S.parcelArea)} m² mesurés sur le plan, base des calculs)</span>` : `${fmt(S.parcelArea)} m²`)(S.parcel.properties.contenance)}</dd>
    <dt>Déjà construit</dt><dd>${S.existant?.emprise ? `${fmt(S.existant.emprise)} m² au sol, ${S.existant.niveauxMax} niveau(x), environ ${fmt(S.existant.sdp)} m² de plancher${S.existant.logements ? `, ${S.existant.logements} logement(s)` : ''}` : S.existant ? 'terrain nu (BD TOPO)' : 'inconnu'}</dd>
    <dt>Zone</dt><dd>${z ? `${esc(z.libelle)} (${esc(S.gpu.docs[0]?.du_type || '')})` : S.gpu.rnu ? 'RNU' : '—'}</dd>
    ${s ? `<dt>Emprise au sol</dt><dd>${fmt(s.emprise)} m² (${fmt(100 * s.emprise / S.parcelArea)} %)</dd>` : ''}
    ${S.ter ? `<dt>Relief</dt><dd>pente ${fmt(S.ter.pente, 1)} %, l'eau va vers ${esc(S.ter.sensEauTexte)}</dd>` : ''}
    ${S.bilanAgent ? `<dt>Prix max du terrain</dt><dd>${bilanTxt(S.bilanAgent)} <span class="hint">sur le programme vérifié${S.bloque ? ', si la zone s\'ouvre' : ''}</span></dd>` : S.bilan ? `<dt>Prix max du terrain</dt><dd>${bilanTxt(S.bilan)}</dd>` : ''}
    <dt>Règles</dt><dd>${esc(rulesBadge())}</dd></dl>
  </div>
  <div class="card"><h2>Synthèse</h2><p style="margin:0">${esc(syn.synthese)}</p></div>
  ${syn.conseils?.length ? `<div class="card"><h2>Conseils et parades</h2>${syn.conseils.slice(0, 8).map(c => `<div class="f info"><div class="t">${esc(c.conseil)}</div><div class="d">${esc(c.pourquoi)}</div><div class="s">${esc(c.source)}</div></div>`).join('')}</div>` : ''}
  ${S.agent ? vAgent() : ''}
  ${vRelecture()}
  <div class="card"><h2>Points principaux</h2>${S.constats.filter(c => c.gravite !== 'info').slice(0, 6).map(fItem).join('') || '<p class="empty">Aucun point bloquant ou majeur détecté.</p>'}</div>
  ${syn.verifications?.length ? `<div class="card"><h2>À vérifier</h2><ul class="l">${syn.verifications.map(v => `<li>${esc(v)}</li>`).join('')}</ul></div>` : ''}
  ${S.aiState === 'erreur' ? `<p class="err">Analyse approfondie indisponible : ${esc(S.aiErr)}</p>` : ''}
  ${S.agent ? '' : vAgent()}`;
}

const GR = { fort: 'majeur', moyen: 'mineur', faible: 'info' };
const bilanTxt = b => b.alerte === 'non-rentable' ? '<b>non rentable à ce prix</b> (le bilan ne dégage pas de charge foncière)' : b.alerte === 'improbable' ? `<b>chiffre improbable</b> (${fmt(b.prixTerrain / 1000)} k€) : les règles retenues surestiment sans doute le volume` : `<b>${fmt(b.prixTerrain / 1000)} k€</b> (bilan indicatif${b.alerte === 'regles-defaut' ? ', sur des règles non lues' : ''})`;
function vRelecture() {
  const ia = S.relIA, ctrl = S.controles || [], ann = (S.annexes || []).filter(a => a.extraits?.length);
  const liste = ia ? ia.doutes : ctrl;
  const head = ia ? `<span class="tag">Relu en détail · confiance ${esc(ia.confiance)}</span>` : `<span class="tag">Contrôles automatiques</span>`;
  return `<div class="card"><h2>Relecture : ${liste.length ? `${liste.length} point(s) à vérifier` : 'aucune incohérence repérée'} ${head}</h2>
    ${ia ? `<p style="margin:0 0 6px;font-size:14px">${esc(ia.resume)}</p>` : ''}
    ${liste.map(d => `<div class="f ${GR[d.gravite] || 'mineur'}"><div class="t">${esc(d.point)}</div><div class="d">${esc(d.pourquoi)}</div>${d.a_faire ? `<div class="p">${esc(d.a_faire)}</div>` : ''}<div class="s">${esc(d.source)}</div></div>`).join('')}
    ${ann.length ? `<details style="margin-top:6px"><summary style="cursor:pointer;font-size:14px">Mentions trouvées dans les annexes du PLU (${ann.reduce((n, a) => n + a.extraits.length, 0)})</summary>${ann.map(a => a.extraits.map(x => `<div class="f info"><div class="t">${esc(x.quoi)} · ${esc(annexeNom(a.doc))}, p. ${x.page}</div><div class="d">« ${esc(x.texte)} »</div><div class="s"><a href="${esc(a.url)}" target="_blank" rel="noopener">Ouvrir l'annexe</a></div></div>`).join('')).join('')}</details>` : ''}
    <p class="hint">${S.relState === 'annexes' ? 'Lecture des annexes en cours…' : S.relState === 'ia' ? 'Relecture en cours…' : `${(S.annexes || []).filter(a => a.lu).length} annexe(s) lue(s) sur ${(S.annexes || []).length}.`}${S.relErr ? ` Relecture indisponible pour le moment.` : ''}</p></div>`;
}

function vTrous() {
  const T = S.trous || [];
  if (!T.length) return '';
  const lien = u => { try { return `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(new URL(u).hostname.replace(/^www\./, ''))}</a>`; } catch { return ''; } };
  const corps = t => {
    if (t.etat === 'en-cours') return '<div class="d load">Recherche ciblée en cours…</div>';
    if (t.erreur) return `<div class="d err">Recherche impossible : ${esc(t.erreur)}</div>`;
    const o = t.reponse || {};
    if (t.cle === 'regles') {
      if (!o.zone_trouvee) return '<div class="d">Rien de fiable trouvé sur le web pour cette zone : les valeurs restent à saisir.</div>';
      const v = (x, u) => typeof x === 'number' && x >= 0 ? `${fmt(x, 1)}${u}` : '—';
      return `<div class="d">${esc(o.resume || '')}</div><div class="d">Logements : ${esc(o.logements_autorises || '—')} · hauteur ${v(o.hauteur_m, ' m')} · emprise ${o.emprise_pct === 0 ? 'non réglementée' : v(o.emprise_pct, ' %')} · recul rue ${v(o.recul_voie_m, ' m')} · limites ${v(o.recul_limites_m, ' m')} · stationnement ${v(o.stationnement_par_logement, '/logt')} · social ${v(o.logement_social_pct, ' %')}</div><div class="p">Reprises dans l'onglet Règles là où rien n'avait été lu, marquées « lu sur le web ».</div>`;
    }
    if (t.cle === 'ta') return `<div class="d"><b>${o.taux_pct >= 0 ? `${fmt(o.taux_pct, 1)} %` : 'taux inconnu'}</b>${o.secteur_majore === 'oui' ? ' (secteur à taux majoré)' : ''} : ${esc(o.explication || '')}</div>${o.participations ? `<div class="d">Participations : ${esc(o.participations)}</div>` : ''}${o.plh ? `<div class="d">PLH : ${esc(o.plh)}</div>` : ''}${o.taux_pct >= 0.5 && o.taux_pct <= 20 ? '<div class="p">Repris dans le bilan (onglet Bilan, hypothèses), sauf si vous avez saisi un autre taux.</div>' : ''}`;
    return `<div class="d"><b>${esc(o.reponse || 'inconnu')}</b> : ${esc(o.explication || '')}</div>`;
  };
  return `<div class="card"><h2>Trous comblés par recherche ciblée <span class="tag">recherche web</span></h2>
    <p class="hint" style="margin:0 0 6px">Ce que l'analyse n'a pas pu établir avec les sources officielles part en recherche web ciblée. À vérifier dans la source.</p>
    ${T.map(t => `<div class="f ${t.reponse?.zone_trouvee || ['oui', 'non', 'en partie'].includes(t.reponse?.reponse) ? 'info' : 'mineur'}"><div class="t">${esc(t.titre)} <span class="hint">(${esc(t.pourquoi)})</span></div>${corps(t)}${t.sources?.length ? `<div class="s">${t.sources.map(lien).join(' · ')}${t.cout ? ` · ${fmt(t.cout, 3)} $` : ''}</div>` : ''}</div>`).join('')}</div>`;
}

function vWeb() {
  const w = S.web;
  if (!w) return `<div class="card"><h2>Recherche web</h2><p class="${S.webEtat === 'erreur' ? 'err' : 'load'}" style="margin:0">${S.webEtat === 'erreur' ? `Recherche web indisponible : ${esc(S.webErr)}` : esc(S.webEtat || 'Recherche web…')}</p></div>`;
  const lien = u => { try { return `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(new URL(u).hostname.replace(/^www\./, ''))}</a>`; } catch { return esc(u); } };
  const ciblees = w.recherches.filter(r => r.resultats.length);
  return `<div class="card"><h2>Recherche web : ${w.elements.length} élément(s) <span class="tag">Exa · ${w.duree} s · ${fmt(w.cout, 3)} $</span></h2>
    ${w.elements.map(e => `<div class="f info"><div class="t">${esc(e.constat)}</div>${e.impact_projet ? `<div class="p">${esc(e.impact_projet)}</div>` : ''}<div class="s">${esc(e.categorie)} · ${lien(e.source_url)}</div></div>`).join('') || '<p class="empty">Rien de propre à cette adresse dans la recherche large.</p>'}
    ${ciblees.length ? `<h3 style="margin:12px 0 4px;font-size:15px">Recherches ciblées</h3>${ciblees.map(r => `<div style="margin-bottom:8px"><b style="font-size:14px">${esc(r.sujet)}</b>${r.resultats.map(x => `<div class="f info"><div class="t"><a href="${esc(x.url)}" target="_blank" rel="noopener">${esc(x.titre)}</a>${x.date ? ` <span class="hint">(${esc(x.date)})</span>` : ''}</div>${x.extrait ? `<div class="d">« ${esc(x.extrait.slice(0, 300))} »</div>` : ''}</div>`).join('')}</div>`).join('')}` : ''}
    <p class="hint" style="margin:6px 0 0">Résultats du web, à vérifier dans la source. Les servitudes officielles viennent du Géoportail de l'urbanisme, plus haut.</p></div>`;
}

function rulesBadge() {
  return ({ 'attente': 'en attente', 'pdf': 'lecture du PDF…', 'ia': 'lecture du règlement…', 'ok-ia': 'lues en détail, avec articles', 'ok-motifs': 'lues par mots-clés, à vérifier', 'rnu': "règles nationales (RNU)", 'cc': 'carte communale : règles nationales (RNU)', 'pas-de-zone': 'pas de zone trouvée, valeurs par défaut', 'pas-de-pdf': 'règlement introuvable, valeurs par défaut', 'zone-introuvable': 'zone absente du PDF, valeurs par défaut', 'erreur': 'erreur de lecture, valeurs par défaut' })[S.rulesState] || S.rulesState;
}

const RULE_FIELDS = [
  ['hauteur', 'Hauteur maximale (m)'], ['ces', 'Emprise au sol maximale (%) — 0 = pas de limite'], ['reculVoie', 'Recul par rapport à la rue (m)'],
  ['reculLimites', 'Recul aux limites séparatives (m)'], ['prospectRatio', 'Distance entre bâtiments : ratio de la hauteur (0,5 = H/2)'], ['entreBatimentsMin', 'Distance minimale entre bâtiments (m)'],
  ['pleineTerre', 'Pleine terre (%)'], ['stationnement', 'Places de stationnement par logement'], ['reculCoursEau', "Recul aux cours d'eau (m)"], ['prospectVoie', 'Prospect sur rue : H ≤ ratio × L + ajout, ratio (0 = sans, 1 = 45°)'], ['prospectVoieAjout', 'Prospect sur rue : ajout (m)'], ['reculCimetiere', 'Recul le long d\'un cimetière (m)'], ['epaisseur', 'Épaisseur des bâtiments testés (m)'],
];
const SRC_KEY = { prospectRatio: 'entreBatimentsSource', entreBatimentsMin: 'entreBatimentsSource', prospectVoieAjout: 'prospectVoieSource' };

function vRegles() {
  const d = S.gpu.details, z = S.zone?.properties;
  const links = Object.entries(d?.writingMaterials || {}).filter(([n]) => /reglement|oap/i.test(n)).slice(0, 6).map(([n, u]) => /^https:\/\//.test(u) ? `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(n)}</a></li>` : '').join('');
  const busy = ['pdf', 'ia'].includes(S.rulesState);
  const RA = S.reglesAgent || [];
  return `${bandeauAgent(RA.length ? `<p class="hint" style="margin:0 0 4px">Règles vérifiées à la source et reprises dans les calculs :</p><ul class="l">${RA.map(x => `<li><b>${esc(x.nom)}</b> : ${x.apres == null ? 'non réglementé' : esc(fmt(x.apres, 1))}${x.avant !== x.apres && x.avant != null ? ` <span class="hint">(le site avait ${esc(fmt(x.avant, 1))})</span>` : ''} <span class="hint">${lien(x.source)}</span></li>`).join('')}</ul>` : `<p class="hint" style="margin:0">L'agent n'a corrigé aucune règle chiffrée. Ses vérifications sont dans l'onglet Synthèse.</p>`)}
  <div class="card"><h2>Document d'urbanisme</h2>
    ${S.gpu.docs.length ? `<div class="big">${esc(S.gpu.docs[0].du_type)} ${d?.effectiveStatus === 'EN_VIGUEUR' ? '<span class="tag">En vigueur</span>' : ''}</div>
    <p style="margin:4px 0 8px">${esc(d?.title || S.gpu.docs[0].grid_title)}</p>
    <dl class="kv"><dt>Dernière procédure</dt><dd>${esc(d?.typeproc_title || '—')}</dd><dt>Publié le</dt><dd>${esc(d?.publicationDate?.slice(0, 10) || '—')}</dd></dl>`
      : `<p>${S.gpu.rnu ? 'Commune au règlement national d\'urbanisme (RNU).' : "Aucun document publié sur le Géoportail de l'Urbanisme."}</p>`}
    ${z ? `<p style="margin:10px 0 0">${(z.libelong || '').toLowerCase().includes((z.libelle || '').toLowerCase()) ? esc(z.libelong) : `<b>${/^zone/i.test(z.libelle || "") ? "" : "Zone "}${esc(z.libelle)}</b> : ${esc(z.libelong || '')}`}</p>` : ''}
    ${S.reglementUrl ? `<p style="margin:6px 0 0"><a href="${esc(S.reglementUrl)}" target="_blank" rel="noopener">Règlement de la zone (PDF)</a>${S.zp ? ` · pages ${S.zp.debut} à ${S.zp.fin} analysées` : ''}</p>` : ''}
    ${links ? `<ul class="l" style="margin-top:6px">${links}</ul>` : ''}
  </div>
  <div class="card"><h2>Règles chiffrées retenues · ${esc(rulesBadge())}</h2>
    ${S.rulesErr && ['erreur', 'ok-motifs'].includes(S.rulesState) ? `<p class="err">${esc(S.rulesErr)}</p>` : ''}
    <div class="rules">${RULE_FIELDS.map(([k, lab]) => `<label for="r-${k}">${esc(lab)}</label><input id="r-${k}" type="number" step="any" value="${esc(S.rules[k])}" data-rule="${k}">${k !== 'epaisseur' && !['entreBatimentsMin', 'prospectVoieAjout'].includes(k) ? `<div class="src">${esc(S.rules[SRC_KEY[k] || k + 'Source'] || '')}</div>` : ''}`).join('')}</div>
    <p class="hint">Modifiez une valeur : le gabarit, les scénarios et le bilan se recalculent aussitôt.</p>
    <div class="row" style="justify-content:flex-start;margin-top:8px">
      <button id="btnRead" ${busy ? 'disabled' : ''}>${apiKey() ? 'Relire le règlement en détail' : 'Relire le règlement (mots-clés)'}</button>
    </div>
  </div>
  ${vTrous()}
  ${S.rules.interdits?.length ? `<div class="card"><h2>Destinations interdites dans la zone</h2><ul class="l">${S.rules.interdits.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}`;
}

function vContraintes() {
  const groups = {};
  for (const c of S.constats) (groups[c.domaine] ||= []).push(c);
  const r = S.risques;
  const ret = S.constatsRetires || [], aj = S.constats.filter(c => c.agent);
  return `${bandeauAgent(`<p style="margin:0;font-size:14px">${aj.length ? `${aj.length} point(s) ajouté(s) à la vérification (marqués « Vérification »). ` : ''}${ret.length ? `${ret.length} point(s) retiré(s) car faux ou sans objet : ${ret.map(c => esc(c.titre)).join(' ; ')}.` : 'Aucun point du site n\'a été jugé faux.'}</p>`)}
  ${Object.entries(groups).map(([d, l]) => `<div class="card"><h2>${esc(d)}</h2>${l.map(fItem).join('')}</div>`).join('')}
  ${vTrous()}
  ${vWeb()}
  ${vPermis()}
  ${vAnnexes()}
  <div class="card"><h2>Données brutes</h2><dl class="kv">
    <dt>Rue en face</dt><dd>${S.voies?.length ? S.voies.map(v => `côté de ${fmt(v.longueur)} m : ${v.L != null ? `façade d'en face à ${fmt(v.L, 1)} m` : "pas de bâtiment en face à moins de 50 m"}`).join(' ; ') : 'pas de côté sur rue'}</dd>
    <dt>Patrimoine protégé (150 m)</dt><dd>${S.patrimoine?.length ? S.patrimoine.map(x => `${esc(x.nom || x.libelle)} à ${x.dist} m`).join(', ') : 'aucun'}</dd>
    <dt>Cimetière (150 m)</dt><dd>${S.cimetieres?.length ? S.cimetieres.map(c => `${esc(c.nom)} à ${c.dist} m`).join(', ') : 'aucun'}</dd>
    <dt>Bâti existant</dt><dd>${S.existant?.emprise ? S.existant.batiments.map(b => `${fmt(b.surParcelle)} m² au sol, ${b.niveaux} niv., ${b.hauteur ? fmt(b.hauteur, 1) + ' m' : 'hauteur ?'}${b.usage ? ', ' + esc(b.usage) : ''}`).join(' ; ') : 'aucun'}</dd>
    <dt>Côtés sur rue</dt><dd>${S.edges.filter(e => e.type === 'voie').length} sur ${S.edges.length}</dd>
    ${S.ter ? `<dt>Altitude</dt><dd>${fmt(S.ter.zmin, 1)} à ${fmt(S.ter.zmax, 1)} m</dd>` : ''}
    <dt>Cours d'eau (300 m)</dt><dd>${S.eau.length ? S.eau.slice(0, 3).map(e => `${esc(e.nom)} à ${e.dist} m`).join(', ') : 'aucun'}</dd>
    <dt>Argiles</dt><dd>${esc(r.rga?.exposition || '—')}</dd><dt>Sismicité</dt><dd>${esc(r.sismicite || '—')}</dd>
    <dt>Risques communaux</dt><dd>${esc((r.commune || []).join(', ') || '—')}</dd>
    <dt>Servitudes</dt><dd>${esc([...new Set(S.gpu.sup.map(s => `${(s.properties.suptype || '').toUpperCase()} ${s.properties.nomsuplitt || ''}`.trim()))].join(', ') || 'aucune')}</dd>
    <dt>Prescriptions</dt><dd>${esc([...new Set(S.gpu.prescriptions.map(s => s.properties.libelle || s.properties.txt))].join(', ') || 'aucune')}</dd>
  </dl>${S.errors.length ? `<p class="err">${S.errors.map(esc).join('<br>')}</p>` : ''}</div>`;
}

const ANNEXES = { info_surf_02: 'ZAC', info_surf_04: "Déclaration d'utilité publique", info_surf_14: 'Bruit des infrastructures (isolation acoustique)', info_surf_16: 'Archéologie préventive', info_surf_17: 'Risque plomb', info_surf_27: "Plan d'exposition au bruit (aéroport)", info_surf_32: "Taxe d'aménagement", charte_archi: 'Charte architecturale', clotures: 'Clôtures', permis_demolir: 'Permis de démolir obligatoire', lisieres: 'Lisières des forêts', zh: 'Zones humides', znieff: 'ZNIEFF', liste_sup: "Liste des servitudes d'utilité publique", plan_sup: 'Plan des servitudes', oap: "Orientations d'aménagement (OAP)", padd: 'PADD', rapport: 'Rapport de présentation', reglement_graphique: 'Plan de zonage' };
function annexeNom(f) { for (const [k, v] of Object.entries(ANNEXES)) if (f.includes(k)) return v; return f.replace(/^\d+_|_\d{8}\.pdf$/g, '').replace(/_/g, ' '); }
function vAnnexes() {
  const wm = S.gpu.details?.writingMaterials || {};
  const files = Object.entries(wm).filter(([f]) => !/_reglement_\d|procedure/.test(f));
  const pres = S.gpu.prescriptions, inf = S.gpu.infos || [];
  if (!files.length && !pres.length && !inf.length) return '';
  const lib = x => esc(x.properties.libelle || x.properties.txt || `type ${x.properties.typepsc || x.properties.typeinf}`);
  return `<div class="card"><h2>Plan de zonage et annexes du PLU</h2>
    <p style="margin:0 0 6px;font-size:14px"><b>Sur la parcelle</b> : ${[...pres.map(x => `${lib(x)} <span class="tag">prescription ${esc(x.properties.typepsc || '')}</span>`), ...inf.map(x => `${lib(x)} <span class="tag">information</span>`)].join(', ') || 'aucune prescription ni information graphique'}.</p>
    ${files.length ? `<details><summary style="cursor:pointer;font-size:14px">${files.length} pièces du dossier de PLU à consulter</summary><ul class="l" style="margin-top:6px">${files.map(([f, u]) => `<li><a href="${esc(u)}" target="_blank" rel="noopener">${esc(annexeNom(f))}</a></li>`).join('')}</ul></details>` : ''}
    <p class="hint">Les annexes s'appliquent à toute la commune : la pastille « sur la parcelle » ne liste que ce que le plan place sur ce terrain.</p></div>`;
}
const DEPUIS = m => m ? `${m.slice(5, 7)}/${m.slice(0, 4)}` : '';
function vPermis() {
  const P = S.permis;
  if (!P) return `<div class="card"><h2>Permis et autorisations déposés</h2><p class="load">Recherche dans Sitadel…</p></div>`;
  if (P.erreur) return `<div class="card"><h2>Permis et autorisations déposés</h2><p class="err">Sitadel indisponible : ${esc(P.erreur)}</p></div>`;
  const li = x => `<li><b>${esc(x.type || '')} ${esc(x.nature.toLowerCase())}</b> ${DEPUIS(x.date)} · ${esc(x.etat)}${x.logements ? ` · ${x.logements} logement(s)` : ''}${x.surfHab ? ` · ${fmt(x.surfHab)} m² habitables` : ''}${x.surfLoc ? ` · ${fmt(x.surfLoc)} m² de locaux` : ''}${x.niveaux ? ` · ${x.niveaux} niveaux` : ''}${x.ext ? ' · extension' : ''}${x.surel ? ' · surélévation' : ''}<br><span class="hint">${esc(x.adresse)} · parcelle ${esc(x.parcelle)} · n° ${esc(x.numero || '')}${x.demandeur ? ' · ' + esc(x.demandeur) : ''}</span></li>`;
  return `<div class="card"><h2>Permis et autorisations déposés</h2>
    ${P.ici.length ? `<ul class="l">${P.ici.map(li).join('')}</ul>` : '<p style="margin:0;font-size:14px">Aucune autorisation enregistrée sur cette parcelle depuis 2013 (permis de construire, d\'aménager, de démolir, et déclarations créant des logements ou des locaux).</p>'}
    ${P.rue.length ? `<details style="margin-top:8px"><summary style="cursor:pointer;font-size:14px">Dernières autorisations dans la même rue (${P.rue.length})</summary><ul class="l" style="margin-top:6px">${P.rue.map(li).join('')}</ul></details>` : ''}
    ${P.echecs?.length ? `<p class="err">Recherche incomplète : ${esc(P.echecs.join(', '))} non consultés (service saturé).</p>` : ''}<p class="hint">Source : Sitadel (SDES), données ${esc(P.millesime)}. Les petites déclarations préalables sans création de surface n'y figurent pas.</p></div>`;
}

function vImplantation() {
  if (!S.picks.length) return `${bandeauAgent(S.agent?.resultat?.capacite?.programme ? `<p style="margin:0;font-size:14px"><b>Programme retenu : ${esc(S.agent.resultat.capacite.programme)}</b></p>` : '')}<div class="card"><p>Aucune implantation possible avec les règles retenues : la zone constructible au sol est trop petite après les reculs. Vérifiez les reculs dans l'onglet Règles.</p></div>`;
  const s = S.picks[S.selIdx], P = S.partiIA || S.parti, cap = S.agent?.resultat?.capacite;
  return `${bandeauAgent(`${cap?.programme ? `<p style="margin:0;font-size:14px"><b>Programme retenu : ${esc(cap.programme)}</b> <span class="hint">(${esc(cap.base || '')}${cap.detail ? ' : ' + esc(cap.detail) : ''})</span></p>` : ''}<p class="hint" style="margin:4px 0 0">Les scénarios ci-dessous sont des enveloppes géométriques recalculées avec les règles vérifiées. ${S.bloque ? 'La zone n\'est pas constructible aujourd\'hui : ces volumes sont théoriques.' : 'Le programme retenu par l\'agent prime.'}</p>`)}
  ${P?.decisions?.length ? `<div class="card"><h2>Parti d'aménagement <span class="tag">${P.source === 'claude' ? 'Raisonnement approfondi' : 'Raisonnement par règles'}</span></h2>
    <p style="margin:0 0 8px;font-size:14px"><b>${esc(P.phrase_cle)}</b></p>
    <ul class="l">${P.decisions.map(x => `<li><b>${esc(x.theme)}</b> : ${esc(x.decision)} <span class="hint">${esc(x.parce_que)}</span></li>`).join('')}</ul>
    ${P.arbitrages?.length ? `<p class="hint">Arbitrage : ${P.arbitrages.map(esc).join(' ')}</p>` : ''}</div>` : ''}
  <div class="card"><h2>Scénarios testés (18 orientations, plusieurs décalages)</h2><div class="scen">
    ${S.picks.map((p, i) => `<button data-scen="${i}" class="${i === S.selIdx ? 'on' : ''}"><span class="n">${esc(p.label)}</span><span class="v">${fmt(p.sdp)} m²</span>
      <span class="m">${p.nbBlocs} bâtiment(s), axe à ${p.axeAz}° du nord, emprise ${fmt(p.emprise)} m²${S.ter && S.ter.pente >= 3 ? `, terrassement ≈ ${fmt(p.terrassement)} m³, ${p.barrageEau < 30 ? "l'eau passe entre les bâtiments" : p.barrageEau > 60 ? "fait barrage à l'eau" : "biais par rapport à la pente"}` : ''}</span></button>`).join('')}
  </div></div>
  <div class="card"><h2>Scénario affiché</h2><dl class="kv">
    <dt>Surface de plancher</dt><dd><b>${fmt(s.sdp)} m²</b></dd><dt>Niveaux</dt><dd>${s.niveaux} (R+${s.niveaux - 1}), ${fmt(s.hauteur, 1)} m</dd>
    <dt>Emprise au sol</dt><dd>${fmt(s.emprise)} m²${S.rules.ces ? ` sur ${fmt(S.parcelArea * S.rules.ces / 100)} m² autorisés` : ''}</dd>
    ${s.gradins ? `<dt>Prospect sur rue</dt><dd>étages hauts en gradins (H ≤ ${S.rules.prospectVoie} × L + ${S.rules.prospectVoieAjout} m)</dd>` : ''}<dt>Écart entre bâtiments</dt><dd>${fmt(s.gap, 1)} m</dd><dt>Zone au sol après reculs</dt><dd>${S.buildable ? fmt(turf.area(S.buildable)) : 0} m²</dd></dl>
    <p class="hint">Méthode : la parcelle est réduite des reculs (rue, limites, cours d'eau, espaces boisés), puis remplie de bâtiments de ${fmt(S.rules.epaisseur)} m d'épaisseur espacés selon la règle de distance. On garde la meilleure orientation, et des variantes qui réduisent le terrassement ou laissent passer l'eau. Surface de plancher = emprise × niveaux × 0,9. Le calcul suppose le terrain libéré : le bâti existant${S.existant?.emprise ? ` (${fmt(S.existant.emprise)} m² au sol)` : ''} est comparé dans l'onglet Synthèse.</p></div>`;
}

const lotHTML = L => `<table class="b">
    <tr><td>${L.nbLots} lots d'environ ${fmt(L.surfLot)} m² (15 % du terrain pour la voirie)</td><td>${fmt(L.prixLot / 1000)} k€ le lot</td></tr>
    <tr><td>Prix de référence : terrains à bâtir DVF, ${fmt(L.ref.median)} €/m² (${L.ref.n} ventes, lot médian ${fmt(L.ref.surface)} m² à ${fmt(L.ref.lot / 1000)} k€)</td><td></td></tr>
    <tr><td>Chiffre d'affaires HT</td><td>${fmt(L.ca / 1000)} k€</td></tr>
    <tr><td>− Viabilisation, VRD et raccordements</td><td>${fmt(L.vrd / 1000)} k€</td></tr>
    <tr><td>− Géomètre, études, permis d'aménager (8 %)</td><td>${fmt(L.etudes / 1000)} k€</td></tr>
    <tr><td>− Commercialisation et frais (6 %), marge (10 %)</td><td>${fmt((L.frais + L.marge) / 1000)} k€</td></tr>
    <tr class="tot"><td>Prix maximum du terrain (hors frais)</td><td>${L.prixTerrain > 0 ? fmt(L.prixTerrain / 1000) + ' k€' : 'non rentable'}</td></tr></table>
  <p class="hint">En village, c'est souvent l'opération la plus réaliste : l'aménageur viabilise et vend des terrains, chaque acquéreur fait construire sa maison.</p>`;
const lire = k => { try { return localStorage.getItem(k) || ''; } catch { return ''; } };
const BILAN_FIELDS = [['prixNeufM2', 'Prix de vente neuf (€/m² habitable)'], ['prixSocialM2', 'Prix de vente des logements sociaux au bailleur (€ HT/m²)'], ['coutTravauxM2', 'Coût des travaux en collectif (€/m² SDP)'], ['coutMaisonM2', 'Coût de construction d\'une maison (€/m² SDP)'], ['vrdLot', 'VRD et raccordements par maison (€)'], ['vrdCollectifPct', 'VRD et raccordements en collectif (% des travaux)'], ['coutPlaceSousSol', 'Coût d\'une place en sous-sol (€)'], ['partSousSol', 'Part des places en sous-sol (0 à 1)'], ['tauxTA', 'Taux communal de taxe d\'aménagement (%)'], ['marge', 'Marge visée (% du CA HT)']];
function vBilan() {
  const b = S.bilan, d = S.dvf;
  const mk = D.horsDVF(S.parcel.properties.code_dep) ? "DVF ne couvre pas ce département (Alsace-Moselle, livre foncier, ou Mayotte) : saisissez un prix de vente ci-dessous." : !d ? 'Prix DVF indisponible (service injoignable) : saisissez un prix de vente ci-dessous.' : d.appartements ? `Appartements anciens : médiane ${fmt(d.appartements.median)} €/m² (${d.appartements.n} ventes, ${fmt(d.appartements.p25)} à ${fmt(d.appartements.p75)})` : `Moins de 10 ventes d'appartements autour${d?.peuDeVentes ? ` (${d.peuDeVentes})` : ''} : pas de prix de référence fiable, saisissez-en un ci-dessous.`;
  const BA = S.bilanAgent;
  return `${bandeauAgent(BA ? `<p style="margin:0 0 6px;font-size:14px">Bilan refait sur le programme vérifié : <b>${BA.programme.logements ? `${fmt(BA.programme.logements)} logements` : ''}${BA.programme.typologie ? ` (${esc(BA.programme.typologie)})` : ''}, ${fmt(BA.sdpAgent)} m² de plancher</b>${S.bloque ? ', si la zone s\'ouvre' : ''}. <span class="hint">${lien(BA.programme.source || '')}</span></p>
    <table class="b"><tr><td>Prix de vente (${esc(BA.prixSource)})</td><td>${fmt(BA.prixNeuf)} €/m²</td></tr><tr><td>Chiffre d'affaires HT</td><td>${fmt(BA.caHT / 1000)} k€</td></tr><tr><td>− Marge, construction, VRD, honoraires, taxes, frais</td><td>${fmt((BA.caHT - BA.charge) / 1000)} k€</td></tr><tr class="tot"><td>Prix maximum du terrain (hors frais)</td><td>${BA.alerte === 'non-rentable' ? 'non rentable à ce prix' : fmt(BA.prixTerrain / 1000) + ' k€'}</td></tr></table>` : `<p class="hint" style="margin:0">L'agent n'a pas fixé de programme : le bilan ci-dessous suit le scénario affiché, avec les règles qu'il a vérifiées.${S.bilanP.prixNeufSource ? ' Prix de vente vérifié par l\'agent.' : ''}</p>`)}
  <div class="card"><h2>Marché (DVF, ventes depuis ${d?.depuis || '—'} à moins de ${d?.rayon > 600 ? fmt(d.rayon / 1000, 1) + ' km' : '600 m'})</h2>${d?.rayon > 600 ? `<p class="hint" style="margin:0 0 6px">Trop peu de ventes à 600 m : la recherche a été élargie à ${fmt(d.rayon / 1000, 1)} km. Le prix reflète le secteur, pas la rue.</p>` : ''}<p style="margin:0;font-size:14px">${esc(mk)}${d?.appartementsNeufs ? `<br>Ventes en VEFA (neuf) : médiane ${fmt(d.appartementsNeufs.median)} €/m² (${d.appartementsNeufs.n} ventes)` : ''}${d?.maisons ? `<br>Maisons : médiane ${fmt(d.maisons.median)} €/m² (${d.maisons.n} ventes)` : ''}</p></div>
  ${b ? `<div class="card"><h2>Compte à rebours promoteur · scénario « ${esc(S.picks[S.selIdx].label)} »</h2>
    <table class="b">
      <tr><td>Surface habitable vendue (${fmt(b.nbLog)} logements)</td><td>${fmt(b.shab)} m²</td></tr>
      <tr><td>Prix de vente (${esc(b.prixSource)})</td><td>${fmt(b.prixNeuf)} €/m²</td></tr>
      ${b.shabSoc ? `<tr><td>dont ${fmt(b.nbSoc)} logement${b.nbSoc > 1 ? 's' : ''} socia${b.nbSoc > 1 ? 'ux' : 'l'} vendu${b.nbSoc > 1 ? 's' : ''} à un bailleur (${fmt(b.P.prixSocialM2)} €/m² HT)</td><td>${fmt(b.shabSoc)} m²</td></tr>` : ''}
      <tr><td>Chiffre d'affaires HT</td><td>${fmt(b.caHT / 1000)} k€</td></tr>
      <tr><td>− Marge (${b.P.marge} %)</td><td>${fmt(b.marge / 1000)} k€</td></tr>
      <tr><td>− Construction${b.typo === 'maisons' ? ` (${fmt(b.P.coutMaisonM2)} €/m², maisons)` : ` (${fmt(b.P.coutTravauxM2)} €/m²${b.places ? `, dont ${b.places} places${b.nbSousSol ? `, ${b.nbSousSol} en sous-sol` : ' en surface'}` : ''})`}</td><td>${fmt((b.bati + b.parking) / 1000)} k€</td></tr>
      <tr><td>− VRD et raccordements${b.typo === 'maisons' ? ` (${fmt(b.P.vrdLot)} € par maison)` : ` (${b.P.vrdCollectifPct} % des travaux)`}</td><td>${fmt(b.vrd / 1000)} k€</td></tr>
      <tr><td>− Honoraires techniques</td><td>${fmt(b.honoTech / 1000)} k€</td></tr>
      <tr><td>− Taxe d'aménagement</td><td>${fmt(b.ta / 1000)} k€</td></tr>
      <tr><td>− Gestion, commercialisation, frais financiers</td><td>${fmt((b.moa + b.com + b.fin) / 1000)} k€</td></tr>
      <tr><td>= Charge foncière admissible</td><td>${fmt(b.charge / 1000)} k€</td></tr>
      <tr class="tot"><td>Prix maximum du terrain (hors frais)</td><td>${b.alerte === 'non-rentable' ? 'non rentable à ce prix' : fmt(b.prixTerrain / 1000) + ' k€'}</td></tr>
    </table>${b.alerte && b.alerte !== 'non-rentable' ? `<p class="err">${b.alerte === 'improbable' ? 'Prix de terrain improbable au regard de la surface du terrain : les règles retenues surestiment sans doute le volume. Vérifiez l\'onglet Règles.' : 'Volume calculé sur des règles non lues : bilan à refaire avec les vraies règles.'}</p>` : ''}<p class="hint">Bilan indicatif, hors démolition et dépollution. Méthode du compte à rebours : chiffre d'affaires moins marge et coûts.</p></div>` : ''}
  ${(S.bilans || []).filter(Boolean).length > 1 ? `<div class="card"><h2>Scénarios comparés</h2><div style="overflow-x:auto">${tableauBilans(S, esc, fmt)}</div><p class="hint">Individuel groupé vendu en maisons, les autres scénarios en collectif. Cliquez un scénario dans l'onglet Implantation pour afficher son détail.</p></div>` : ''}
  ${(t => t ? `<div class="card"><p class="err" style="margin:0">${esc(t)}</p></div>` : '')(A.lectureBilans(S.bilans, S.lotissement, S.dvf))}
  ${S.lotissement ? `<div class="card"><h2>Variante : vendre des lots à bâtir</h2>${lotHTML(S.lotissement)}</div>` : ''}
  ${b ? '' : '<div class="card"><p>Bilan impossible : pas de surface constructible ou pas de prix de référence. Saisissez un prix de vente ci-dessous.</p></div>'}
  <div class="card"><h2>Hypothèses</h2><div class="rules">${BILAN_FIELDS.map(([k, l]) => `<label for="b-${k}">${esc(l)}</label><input id="b-${k}" type="number" step="any" value="${esc(S.bilanP[k] ?? (k === 'prixNeufM2' ? (b?.prixNeuf ?? '') : A.DEFAULT_BILAN[k]))}" data-bilan="${k}">`).join('')}</div></div>`;
}

function vRapport() {
  return `${bandeauAgent("")}<div class="card"><h2>Rapport de faisabilité</h2>
    <p style="margin:0 0 10px;font-size:14px">Le rapport complet : note de synthèse pour le client, planche dessinée, avis et parti d'aménagement, volumétrie et scénarios, règles et contraintes avec parades, bilan promoteur de chaque scénario, ${S.agent?.resultat ? 'vérification aux sources officielles, ' : ''}relecture et sources.</p>
    <div class="row" style="justify-content:flex-start;flex-wrap:wrap;gap:8px;margin-top:8px">
      <button id="btnPdf">Télécharger en PDF</button><button id="btnPrint" class="ghost">Imprimer</button><button id="btnHtml" class="ghost">Télécharger en page web</button><button id="btnApercu" class="ghost">Aperçu</button>
    </div>
    ${S.agent && !S.agent.resultat ? '<p class="hint" style="margin:8px 0 0">La vérification est encore en cours : elle s\'ajoutera au rapport à la fin.</p>' : ''}
    <div id="apercu"></div></div>`;
}

// Fenêtre du site (pas d'alerte du navigateur) : titre, texte, boutons [{ t, f, ghost }]
function fenetre(titre, html, boutons = [{ t: 'Fermer' }]) {
  const d = document.createElement('div'); d.className = 'modal';
  d.innerHTML = `<div class="modal-box" role="dialog" aria-modal="true"><h3>${esc(titre)}</h3><div class="modal-txt">${html}</div><div class="choix">${boutons.map((b, i) => `<button type="button" data-i="${i}" class="${b.ghost ? 'ghost' : ''}">${esc(b.t)}</button>`).join('')}</div></div>`;
  document.body.appendChild(d);
  d.querySelectorAll('[data-i]').forEach(x => x.onclick = () => { d.remove(); boutons[+x.dataset.i].f?.(); });
  d.onclick = e => { if (e.target === d) d.remove(); };
  d.querySelector('button')?.focus();
}
const nomRapport = () => { const p = S.parcel.properties; return `Rapport PLU - ${p.nom_com} ${D.refTexte(p)}`.replace(/[\\/:*?"<>|]+/g, ' ').trim(); };
const optsRapport = () => ({ esc, fmt, rulesBadge, RULE_FIELDS, SRC_KEY, annexeNom, client: '', emetteur: '' });
// Prépare le rapport dans #report ; renvoie false (et le dit) s'il n'a pas pu être construit
async function preparerRapport() {
  let img = null; try { img = map.getCanvas().toDataURL('image/jpeg', 0.85); } catch {}
  try { await plancheCSS(); $('#report').innerHTML = reportHTML(S, 'pro', img, optsRapport()); return true; }
  catch (e) { console.error(e); fenetre('Rapport indisponible', '<p>Le rapport n\'a pas pu être préparé. Rechargez la page puis relancez l\'analyse ; si le problème revient, prévenez-nous.</p>'); return false; }
}
async function imprimer() {
  if (!await preparerRapport()) return;
  const t = document.title; document.title = nomRapport();
  window.addEventListener('afterprint', () => { document.title = t; }, { once: true });
  try { await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))); window.print(); }
  catch (e) { document.title = t; fenetre('Impression impossible ici', '<p>Ce navigateur ne permet pas d\'imprimer depuis la page. Téléchargez le rapport en page web : il s\'ouvre et s\'imprime partout.</p>', [{ t: 'Télécharger en page web', f: telechargerHTML }, { t: 'Fermer', ghost: true }]); }
}
// Fichier autonome : le rapport et ses styles dans une seule page, qui s'ouvre et s'imprime partout
async function telechargerHTML() {
  if (!await preparerRapport()) return;
  let css = '';
  for (const u of ['css/app.css', 'css/planche.css']) { try { css += await (await fetch(new URL(u, location.href))).text() + '\n'; } catch {} }
  css += 'body{display:block!important;overflow:visible!important;height:auto!important;background:#fff!important;padding:16px}#report{display:block!important;max-width:1100px;margin:0 auto}';
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(nomRapport())}</title><style>${css}</style></head><body><div id="report">${$('#report').innerHTML}</div></body></html>`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = nomRapport() + '.html';
  document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}
function telechargerPDF() {
  const tel = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
  fenetre('Enregistrer le rapport en PDF', tel
    ? '<p>La fenêtre d\'impression va s\'ouvrir. Sur iPhone : touchez le bouton <b>Partager</b>, puis <b>Enregistrer dans Fichiers</b>. Sur Android : choisissez <b>Enregistrer au format PDF</b> comme imprimante.</p>'
    : '<p>La fenêtre d\'impression va s\'ouvrir. Choisissez <b>Enregistrer au format PDF</b> comme imprimante (ou destination), puis <b>Enregistrer</b>.</p>',
    [{ t: 'Continuer', f: imprimer }, { t: 'Télécharger en page web', f: telechargerHTML, ghost: true }, { t: 'Annuler', ghost: true }]);
}

function bind() {
  out.querySelectorAll('[data-rule]').forEach(i => i.onchange = () => { const v = parseFloat(i.value); if (!isNaN(v)) { S.rules[i.dataset.rule] = v; S.rules[i.dataset.rule + 'Source'] = 'Saisi à la main';
      // une valeur saisie remplace la règle par paliers lue dans le texte, et une hauteur saisie se compte telle quelle
      if (i.dataset.rule === 'stationnement') delete S.rules.stationnementPaliers; if (i.dataset.rule === 'logementSocial') delete S.rules.logementSocialPaliers; if (i.dataset.rule === 'hauteur') S.rules.combles = false; if (i.dataset.rule === 'reculLimites') delete S.rules.reculLimitesEgaleH; S.synthAI = null; S.partiIA = null; S.selManuel = false; recompute(); } });
  out.querySelectorAll('[data-bilan]').forEach(i => i.onchange = () => { const v = parseFloat(i.value); S.bilanP[i.dataset.bilan] = isNaN(v) ? undefined : v; if (i.dataset.bilan === 'prixNeufM2') delete S.bilanP.prixNeufSource; recompute(); });
  out.querySelectorAll('[data-scen]').forEach(b => b.onclick = () => { S.selIdx = +b.dataset.scen; S.selManuel = true; recompute(); });
  $('#btnRead')?.addEventListener('click', () => readReglement(false).then(() => {}));
  $('#btnAjout')?.addEventListener('click', () => {
    S.ajout = !S.ajout;
    // Fin de la sélection : la recherche web part une seule fois, sur le terrain complet
    if (!S.ajout && S.webDiffere) { S.webDiffere = false; lancerWeb(runId); if (S.rulesState !== 'attente' && S.rulesState !== 'pdf') { lancerTrous(runId); if (S.avecAgent && !S.agent) lancerAgent(true); } }
    render();
  });
  $('#btnApercu')?.addEventListener('click', async () => {
    try { await plancheCSS(); $('#apercu').className = 'pl-apercu'; $('#apercu').innerHTML = reportHTML(S, 'pro', null, optsRapport()); }
    catch (e) { console.error(e); fenetre('Aperçu indisponible', '<p>Le rapport n\'a pas pu être préparé. Rechargez la page puis relancez l\'analyse.</p>'); }
  });
  $('#btnPrint')?.addEventListener('click', imprimer);
  $('#btnPdf')?.addEventListener('click', telechargerPDF);
  $('#btnHtml')?.addEventListener('click', telechargerHTML);
}

// ---------------- Largeur du panneau de gauche (glisser le bord droit) ----------------
{
  const h = $('#resize'), MIN = 360, MAX = () => Math.max(MIN, window.innerWidth - 320);
  const poser = w => { w = Math.round(Math.min(MAX(), Math.max(MIN, w))); document.body.style.setProperty('--panneau', w + 'px'); map.resize(); return w; };
  try { const w = +localStorage.getItem('plu_panneau'); if (w) poser(w); } catch {}
  if (h) h.addEventListener('pointerdown', e => {
    e.preventDefault(); h.setPointerCapture(e.pointerId); h.classList.add('on'); document.body.classList.add('resizing');
    const bouge = ev => poser(ev.clientX);
    const fin = ev => { h.releasePointerCapture(ev.pointerId); h.classList.remove('on'); document.body.classList.remove('resizing'); h.removeEventListener('pointermove', bouge); h.removeEventListener('pointerup', fin); try { localStorage.setItem('plu_panneau', String(poser(ev.clientX))); } catch {} };
    h.addEventListener('pointermove', bouge); h.addEventListener('pointerup', fin);
  });
  if (h) h.addEventListener('dblclick', () => { document.body.style.removeProperty('--panneau'); try { localStorage.removeItem('plu_panneau'); } catch {} map.resize(); });
}
// Outil de test (?debug) : accès à l'état pour vérifier l'application des corrections de l'agent
if (/[?&]debug\b/.test(location.search)) window.__plu = { get S() { return S; }, appliquerAgent, render, onglet: t => { tab = t; render(); } };
