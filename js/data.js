// Collecte des données publiques (aucune clé requise).
// Chaque fonction renvoie des données brutes + la source, pour pouvoir la citer dans le rapport.

export async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status} sur ${new URL(url).host}`);
  return r.json();
}

const enc = g => encodeURIComponent(JSON.stringify(g));
export const apicarto = (path, geom) => getJSON(`https://apicarto.ign.fr/api/${path}?geom=${enc(geom)}`);

export const SOURCES = {
  cadastre: { nom: 'Cadastre (API Carto IGN)', url: 'https://apicarto.ign.fr/api/doc/cadastre' },
  gpu: { nom: "Géoportail de l'Urbanisme", url: 'https://www.geoportail-urbanisme.gouv.fr/' },
  georisques: { nom: 'Géorisques', url: 'https://www.georisques.gouv.fr/' },
  bdtopo: { nom: 'BD TOPO (IGN)', url: 'https://geoservices.ign.fr/bdtopo' },
  alti: { nom: 'RGE ALTI (IGN)', url: 'https://geoservices.ign.fr/rgealti' },
  dvf: { nom: 'DVF (Cerema, DGFiP)', url: 'https://apidf-preprod.cerema.fr/' },
  catnat: { nom: 'Arrêtés de catastrophe naturelle (Géorisques, GASPAR)', url: 'https://www.georisques.gouv.fr/' },
  hal: { nom: 'HAL, archive ouverte des études publiques', url: 'https://hal.science/' },
  sitadel: { nom: "Sitadel, autorisations d'urbanisme (SDES)", url: 'https://data.statistiques.developpement-durable.gouv.fr/' },
};

// ---------- Adresse et parcelle ----------
export async function geocode(q, limit = 5) {
  const e = encodeURIComponent(q);
  try { return (await getJSON(`https://data.geopf.fr/geocodage/search?q=${e}&limit=${limit}&index=address`)).features; }
  catch { return (await getJSON(`https://api-adresse.data.gouv.fr/search/?q=${e}&limit=${limit}`)).features; }
}

// Le premier résultat du géocodeur correspond-il vraiment à ce qui a été tapé ?
const norm = x => (x || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const TYPE_VOIE = { rue: 'rue', r: 'rue', avenue: 'avenue', av: 'avenue', ave: 'avenue', boulevard: 'boulevard', bd: 'boulevard', bld: 'boulevard', place: 'place', pl: 'place', chemin: 'chemin', ch: 'chemin', route: 'route', rte: 'route', impasse: 'impasse', imp: 'impasse', allee: 'allee', cours: 'cours', quai: 'quai', square: 'square', passage: 'passage', faubourg: 'faubourg', fg: 'faubourg', esplanade: 'esplanade', promenade: 'promenade', ruelle: 'ruelle', traverse: 'traverse', montee: 'montee', sentier: 'sentier', voie: 'voie', residence: 'residence', lotissement: 'lotissement', hameau: 'hameau', lieu: 'lieu', cite: 'cite', parvis: 'parvis', rond: 'rond' };
const typeVoie = t => { for (const w of norm(t).split(' ')) if (TYPE_VOIE[w]) return TYPE_VOIE[w]; return null; };
const MOTS_VIDES = new Set(['le', 'la', 'les', 'de', 'du', 'des', 'l', 'd', 'a', 'au', 'aux', 'et', 'en', 'sur', 'sous', 'bis', 'ter', 'lieu', 'dit']);
const ABREV = { st: 'saint', ste: 'sainte', gal: 'general', gen: 'general', mal: 'marechal', pdt: 'president', dr: 'docteur', pr: 'professeur', n: 'notre', d: 'dame' };
function nomEcart(q, p) {
  const trouve = p.street || (p.type !== 'municipality' ? p.name : '') || '';
  if (!trouve) return null;
  let tape = q.replace(/\b\d{5}\b.*$/, ''); // ce qui précède le code postal
  if (tape.includes(',')) tape = tape.split(',')[0];
  const ville = new Set(norm(p.city).split(' '));
  const mots = norm(tape).split(' ').map(w => ABREV[w] || w).filter(w => w.length >= 3 && !/^\d/.test(w) && !MOTS_VIDES.has(w) && !TYPE_VOIE[w] && !ville.has(w));
  if (!mots.length) return null;
  const nt = norm(trouve).split(' ').map(w => ABREV[w] || w);
  const ok = mots.filter(w => nt.some(x => x === w || (w.length >= 5 && x.length >= 5 && (x.startsWith(w.slice(0, 5)) || w.startsWith(x.slice(0, 5))))));
  if (ok.length >= Math.ceil(mots.length / 2)) return null;
  return `« ${trouve} » trouvé au lieu de « ${tape.replace(/^\s*\d+\s*(?:bis|ter)?\s*/i, '').trim()} »`;
}
export function confianceAdresse(q, f) {
  const p = f.properties, nq = norm(q), raisons = [];
  if (p.type === 'municipality') return { commune: true, raisons: ['seulement une commune'] };
  const cp = /\b(\d{5})\b/.exec(q)?.[1];
  if (cp && p.postcode && cp !== p.postcode && cp.slice(0, 2) === p.postcode.slice(0, 2) && !nq.includes(norm(p.city))) raisons.push(`code postal ${p.postcode} au lieu de ${cp}`);
  const villeTapee = nq.replace(/\b\d+\b/g, ' ');
  if (p.city && /[a-z]{3}/.test(villeTapee) && !nq.includes(norm(p.city)) && !norm(p.city).split(' ').filter(w => w.length > 3).every(w => nq.includes(w))) {
    const finTapee = norm(q.split(',').pop().replace(/\d{5}/, ''));
    if (finTapee && finTapee.length > 2 && !norm(p.city).includes(finTapee) && !(p.street && norm(p.street).includes(finTapee))) raisons.push(`commune trouvée : ${p.city}`);
  }
  const tq = typeVoie(q.replace(/\d{5}.*/, '')), tr = typeVoie(p.street || p.name || '');
  if (tq && tr && tq !== tr) raisons.push(`« ${tr} » trouvée au lieu de « ${tq} »`);
  // Nom de voie ou de lieu-dit : « Le Bourg » qui tombe sur « Prat Boulet », « Grande Rue » sur « Rue du Cadran »
  const ecart = nomEcart(q, p);
  if (ecart) raisons.push(ecart);
  const numTape = /^\s*\d+/.test(q);
  if (p.type === 'street' || p.type === 'locality') raisons.push(numTape ? 'numéro introuvable : seulement la voie' : 'adresse sans numéro : point au milieu de la voie');
  return { commune: false, raisons, sur: raisons.length === 0 || (raisons.length === 1 && /sans numéro/.test(raisons[0])) };
}

export async function reverse(lon, lat) {
  try { return (await getJSON(`https://data.geopf.fr/geocodage/reverse?lon=${lon}&lat=${lat}&index=address&limit=1`)).features?.[0]?.properties?.label || null; } catch { return null; }
}

export async function parcelAt(lon, lat, rayon = 0) {
  const fc = await apicarto('cadastre/parcelle', { type: 'Point', coordinates: [lon, lat] });
  if (fc.features?.[0] || !rayon) return fc.features?.[0] || null;
  // Point sur la voirie (adresse sans numéro) : parcelle la plus proche dans le rayon
  const around = await apicarto('cadastre/parcelle', turf.circle([lon, lat], rayon / 1000, { steps: 16 }).geometry);
  const d = f => { try { return turf.pointToLineDistance([lon, lat], turf.polygonToLine(f).type === 'Feature' ? turf.polygonToLine(f) : turf.polygonToLine(f).features[0], { units: 'meters' }); } catch { return 1e9; } };
  return (around.features || []).sort((a, b) => d(a) - d(b))[0] || null;
}

// Plusieurs parcelles contiguës (unité foncière) : une seule géométrie, la liste des numéros dans les propriétés
export function fusion(parcels) {
  if (parcels.length === 1) return parcels[0];
  let g = parcels[0];
  for (const p of parcels.slice(1)) { try { g = turf.union(turf.featureCollection([g, p])) || g; } catch {} }
  const p0 = parcels[0].properties;
  const geometry = g.geometry.type === 'MultiPolygon' && g.geometry.coordinates.length > 1
    ? g.geometry // parcelles non contiguës : on garde le multipolygone
    : g.geometry.type === 'MultiPolygon' ? { type: 'Polygon', coordinates: g.geometry.coordinates[0] } : g.geometry;
  return turf.feature(geometry, { ...p0, numeros: parcels.map(p => p.properties.numero), sections: parcels.map(p => p.properties.section), idus: parcels.map(p => p.properties.idu), contenance: parcels.reduce((t, p) => t + (p.properties.contenance || 0), 0) });
}
// « section I n° 763, 764 » pour l'affichage
export function refTexte(p, court = false) {
  const sec = String(p.section).replace(/^0+/, '');
  const nums = (p.numeros || [p.numero]).map(n => parseInt(n, 10));
  // parcelles de plusieurs sections : « AS 321, AT 12 »
  if (p.sections && new Set(p.sections).size > 1) { const l = p.sections.map((x, i) => `${String(x).replace(/^0+/, '')} ${nums[i]}`).join(', '); return court ? l : `parcelles ${l}`; }
  if (/^\d+$/.test(sec)) return court ? `${sec}-${nums.join(', ')}` : `section ${sec}, parcelle${nums.length > 1 ? 's' : ''} ${nums.join(', ')}`; // Alsace-Moselle : sections numérotées
  return court ? `${sec} ${nums.join(', ')}` : `section ${sec} n° ${nums.join(', ')}`;
}
// Corrige les libellés mal encodés du Géoportail (« ChÃ¢teau » → « Château »)
export const fixEnc = t => { if (!t || !/Ã|Â/.test(t)) return t; try { return decodeURIComponent(escape(t)); } catch { return t; } };

export async function parcelByRef(insee, section, numero) {
  const fc = await getJSON(`https://apicarto.ign.fr/api/cadastre/parcelle?code_insee=${insee}&section=${section}&numero=${numero}`);
  return fc.features?.[0] || null;
}

// Parcelles qui touchent la parcelle (pour savoir quels côtés donnent sur la rue)
export async function neighbours(parcel) {
  const fc = await apicarto('cadastre/parcelle', turf.buffer(parcel, 3, { units: 'meters' }).geometry);
  const ids = parcel.properties.idus || [parcel.properties.idu];
  return (fc.features || []).filter(f => !ids.includes(f.properties.idu));
}

// ---------- Urbanisme ----------
// Standard CNIG des cartes communales : 01 ouvert à la construction, 02 réservé aux activités, 03 non ouvert à la construction
export const ccConstructible = q => !/non ouvert|inconstructible|non constructible/i.test(q.libelong || '') && ['01', '02'].includes(q.typesect);
export async function gpuAll(parcel, pt) {
  const g = parcel.geometry;
  const [doc, zone, psurf, plin, ppct, info, supS, supL, supP, scc, zoneP] = await Promise.allSettled([
    apicarto('gpu/document', pt), apicarto('gpu/zone-urba', pt),
    apicarto('gpu/prescription-surf', g), apicarto('gpu/prescription-lin', g), apicarto('gpu/prescription-pct', g),
    apicarto('gpu/info-surf', g),
    apicarto('gpu/assiette-sup-s', g), apicarto('gpu/assiette-sup-l', g), apicarto('gpu/assiette-sup-p', g),
    apicarto('gpu/secteur-cc', g), apicarto('gpu/zone-urba', g),
  ]);
  const feats = r => r.status === 'fulfilled' ? (r.value.features || []) : [];
  const docs = feats(doc).map(f => f.properties);
  let details = null;
  if (docs[0]) {
    try { details = await getJSON(`https://www.geoportail-urbanisme.gouv.fr/api/document/${docs[0].gpu_doc_id || docs[0].id}/details`); } catch {}
  }
  // Commune : RNU, littorale (loi Littoral)
  let rnu = null, littoral = false;
  try { const m = (await getJSON(`https://apicarto.ign.fr/api/gpu/municipality?insee=${parcel.properties.code_insee}`)).features?.[0]?.properties || {}; rnu = docs.length ? false : m.is_rnu; littoral = !!m.is_coastline; } catch {}
  // Rien au point mais la commune n'est pas au RNU : on cherche son document par code INSEE
  // (document en vigueur dont le zonage ne couvre pas la parcelle, ou pas encore découpé)
  let docCommune = null;
  if (!docs.length && rnu === false) {
    try {
      const l = await getJSON(`https://www.geoportail-urbanisme.gouv.fr/api/document?grid=${parcel.properties.code_insee}`);
      const d = (Array.isArray(l) ? l : []).filter(x => x.effectiveStatus === 'EN_VIGUEUR' && !/deleted/.test(x.status || '')).sort((a, b) => (b.publicationDate || '').split(' ')[0].split('/').reverse().join('').localeCompare((a.publicationDate || '').split(' ')[0].split('/').reverse().join('')))[0];
      if (d) { docCommune = { id: d.id, nom: d.originalName, type: d.type, publication: (d.publicationDate || '').split(' ')[0] }; try { details = await getJSON(`https://www.geoportail-urbanisme.gouv.fr/api/document/${d.id}/details`); } catch {} }
    } catch {}
  }
  // Carte communale : pas de zones mais des secteurs constructibles (01) ou non (02), et le RNU s'applique
  const cc = docs[0]?.du_type === 'CC';
  const secteurs = feats(scc);
  const secteurPt = secteurs.find(f => { try { return turf.booleanPointInPolygon(pt, f); } catch { return false; } }) || secteurs.find(f => ccConstructible(f.properties)) || secteurs[0] || null;
  for (const f of [...feats(supS), ...feats(supL), ...feats(supP)]) f.properties.nomsuplitt = fixEnc(f.properties.nomsuplitt);
  // Une parcelle peut être à cheval sur plusieurs zones : on mesure la part de chacune sur tout le terrain,
  // au lieu de lire la zone en un seul point
  const zonesParcelle = repartitionZones(parcel, feats(zoneP));
  let zonePrincipale = feats(zone)[0] || null;
  if (zonesParcelle.length > 1) {
    const sig = zonesParcelle.filter(z => z.part >= 0.1 || z.aire >= 300);
    const best = [...sig].sort((a, b) => RANG_ZONE(a.typezone) - RANG_ZONE(b.typezone) || b.aire - a.aire)[0];
    if (best) zonePrincipale = { ...best.features[0], properties: { ...best.features[0].properties, partParcelle: best.part, aireParcelle: best.aire } };
  }
  return {
    docs, details, rnu, littoral, cc, secteurs, docCommune, zonesParcelle,
    zone: zonePrincipale || (cc && secteurPt ? { ...secteurPt, properties: { ...secteurPt.properties, typezone: ccConstructible(secteurPt.properties) ? 'U' : 'N', cc: true } } : null),
    prescriptions: [...feats(psurf), ...feats(plin), ...feats(ppct)],
    infos: feats(info),
    sup: [...feats(supS), ...feats(supL), ...feats(supP)],
    errors: [doc, zone].filter(r => r.status === 'rejected').map(r => r.reason.message),
  };
}

// Ordre de constructibilité : zone urbaine, à urbaniser ouverte, à urbaniser fermée, naturelle ou agricole
const RANG_ZONE = t => ({ U: 0, AUc: 1, AUs: 2, N: 3, A: 3 })[t] ?? 4;
export function repartitionZones(parcel, zones) {
  const tot = turf.area(parcel), par = {};
  for (const f of zones) {
    let a = 0; try { const i = turf.intersect(turf.featureCollection([parcel, f])); a = i ? turf.area(i) : 0; } catch {}
    if (a < 1) continue;
    const k = f.properties.libelle || '?';
    (par[k] ||= { libelle: k, typezone: f.properties.typezone, libelong: f.properties.libelong, aire: 0, features: [] });
    par[k].aire += a; par[k].features.push(f);
  }
  return Object.values(par).map(z => ({ ...z, part: z.aire / tot })).filter(z => z.aire >= 20 && z.part >= 0.01).sort((a, b) => b.aire - a.aire);
}

const sansAncre = u => u && u.replace(/(#|%23).*$/i, '');
export function reglementUrl(zone, details) { return sansAncre(reglementUrlBrute(zone, details)); }
// Autres pièces écrites du règlement (règlement découpé en plusieurs livres ou fichiers)
export function reglementFichiers(zone, details) {
  const q = zone?.properties || {};
  const wm = details?.writingMaterials || {};
  const id = q.gpu_doc_id || details?.id, part = q.partition || details?.partition;
  return Object.entries(wm).filter(([n]) => /regl|rglt|livre|dispositions/i.test(n) && /\.pdf$/i.test(n) && !/graphique|zonage|plan_|_plan|annexe|oap|padd|rapport/i.test(n))
    .map(([n, u]) => sansAncre(part && id ? `https://data.geopf.fr/annexes/gpu/documents/${encodeURIComponent(part)}/${encodeURIComponent(id)}/${encodeURIComponent(n)}` : u));
}
function reglementUrlBrute(zone, details) {
  const q = zone?.properties || {};
  // Le site du GPU ne renvoie pas d'en-têtes CORS : on passe par data.geopf.fr/annexes, qui les renvoie.
  const annexe = (part, id, f) => `https://data.geopf.fr/annexes/gpu/documents/${encodeURIComponent(part)}/${encodeURIComponent(id)}/${encodeURIComponent(f)}`;
  const wm = q.nomfic && details?.writingMaterials?.[q.nomfic];
  const id = q.gpu_doc_id || (wm && wm.match(/document\/([0-9a-f]{32})/)?.[1]) || details?.id;
  const part = q.partition || details?.partition;
  if (q.nomfic && part && id) return annexe(part, id, q.nomfic);
  if (q.urlfic && /^https:\/\/data\.geopf\.fr\/.*\.pdf$/i.test(q.urlfic)) return q.urlfic;
  return wm || (/\.pdf$/i.test(q.urlfic || '') ? q.urlfic : null);
}

// ---------- Risques ----------
export async function risques(lon, lat, insee) {
  const ll = `${lon},${lat}`;
  const base = 'https://georisques.gouv.fr/api/v1';
  const [gaspar, rga, sism, azi, cav, radon, rapport, catnat, tri, papi] = await Promise.allSettled([
    getJSON(`${base}/gaspar/risques?latlon=${ll}`),
    getJSON(`${base}/rga?latlon=${ll}`),
    getJSON(`${base}/zonage_sismique?latlon=${ll}`),
    getJSON(`${base}/gaspar/azi?latlon=${ll}&rayon=100`),
    getJSON(`${base}/cavites?latlon=${ll}&rayon=500`),
    getJSON(`${base}/radon?code_insee=${insee}`),
    getJSON(`${base}/resultats_rapport_risque?latlon=${ll}`),
    getJSON(`${base}/gaspar/catnat?code_insee=${insee}&page_size=100`),
    getJSON(`${base}/gaspar/tri?code_insee=${insee}`),
    getJSON(`${base}/gaspar/papi?code_insee=${insee}`),
  ]);
  const rn = v => v?.risquesNaturels || {};
  const rt = v => v?.risquesTechnologiques || {};
  const v = r => r.status === 'fulfilled' ? r.value : null;
  return {
    commune: (v(gaspar)?.data?.[0]?.risques_detail || []).map(x => x.libelle_risque_long),
    rga: v(rga),
    sismicite: v(sism)?.data?.[0]?.zone_sismicite || null,
    azi: (v(azi)?.data || []).map(a => ({ nom: a.libelle_azi, risques: (a.liste_libelle_risque || []).map(x => x.libelle_risque_long) })),
    cavites: v(cav)?.data || [],
    radon: v(radon)?.data?.[0]?.classe_potentiel || null,
    // rapport « mes risques » à l'adresse : inondation, remontée de nappe, mouvements de terrain…
    adresse: Object.values(rn(v(rapport))).filter(x => x.present).map(x => ({ libelle: x.libelle, commune: x.libelleStatutCommune, adresse: x.libelleStatutAdresse })),
    // risques technologiques à l'adresse : pollution des sols, canalisations de matières dangereuses, ICPE, nucléaire…
    techno: Object.entries(rt(v(rapport))).filter(([, x]) => x?.present).map(([k, x]) => ({ cle: k, libelle: x.libelle, commune: x.libelleStatutCommune, adresse: x.libelleStatutAdresse })),
    // arrêtés de catastrophe naturelle de la commune, du plus récent au plus ancien
    catnat: (v(catnat)?.data || []).map(x => ({ risque: x.libelle_risque_jo, debut: x.date_debut_evt, arrete: x.date_publication_arrete, code: x.code_national_catnat }))
      .sort((a, b) => b.debut.split('/').reverse().join('').localeCompare(a.debut.split('/').reverse().join(''))),
    tri: (v(tri)?.data || []).map(x => x.libelle_tri || x.lib_tri || x.code_national_tri).filter(Boolean),
    papi: (v(papi)?.data || []).map(x => x.libelle_papi || x.lib_papi || x.code_national_papi).filter(Boolean),
  };
}

// ---------- Cours d'eau (BD TOPO) ----------
export async function coursDeau(lon, lat, rayonM = 300) {
  const d = rayonM / 111000, dl = d / Math.cos(lat * Math.PI / 180);
  const url = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:troncon_hydrographique&OUTPUTFORMAT=application/json&COUNT=200&SRSNAME=EPSG:4326&BBOX=${lon - dl},${lat - d},${lon + dl},${lat + d},urn:ogc:def:crs:OGC:1.3:CRS84`;
  const fc = await getJSON(url);
  return (fc.features || []).filter(f => f.properties.fictif !== true && f.geometry);
}

// ---------- Bâti existant sur la parcelle (BD TOPO) ----------
export async function batiExistant(parcel) {
  const [w, so, e, n] = turf.bbox(parcel);
  const url = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment&OUTPUTFORMAT=application/json&COUNT=200&SRSNAME=EPSG:4326&BBOX=${w - 0.0008},${so - 0.0006},${e + 0.0008},${n + 0.0006},urn:ogc:def:crs:OGC:1.3:CRS84`;
  const fc = await getJSON(url);
  const out = [], autour = [];
  for (const f of fc.features || []) {
    let a = 0; try { const i = turf.intersect(turf.featureCollection([parcel, f])); a = i ? turf.area(i) : 0; } catch {}
    if (a < 4) { autour.push(f); continue; }
    const q = f.properties, total = turf.area(f);
    const niveaux = q.nombre_d_etages || (q.hauteur ? Math.max(1, Math.round(q.hauteur / 3)) : 1);
    out.push({ f, surParcelle: a, part: a / total, hauteur: q.hauteur, niveaux, logements: q.nombre_de_logements, usage: q.usage_1, annee: q.date_d_apparition });
  }
  if (!out.length) return { batiments: [], autour, emprise: 0, sdp: 0, logements: 0 };
  const emprise = out.reduce((s, b) => s + b.surParcelle, 0);
  return {
    batiments: out, autour, emprise,
    sdp: out.reduce((s, b) => s + b.surParcelle * b.niveaux * 0.85, 0),
    logements: out.reduce((s, b) => s + (b.part > 0.5 ? (b.logements || 0) : 0), 0),
    niveauxMax: Math.max(...out.map(b => b.niveaux)), hauteurMax: Math.max(...out.map(b => b.hauteur || 0)),
    usages: [...new Set(out.map(b => b.usage).filter(Boolean))],
  };
}

// ---------- Densité du bâti autour de la parcelle (BD TOPO) ----------
// Sert au RNU (parties actuellement urbanisées), à la loi Littoral (village ou hameau) et à la loi Montagne (continuité)
export async function densiteBati(parcel) {
  const b = turf.bbox(turf.buffer(parcel, 0.2, { units: 'kilometers' }));
  const fc = await getJSON(`https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment&OUTPUTFORMAT=application/json&COUNT=3000&SRSNAME=EPSG:4326&BBOX=${b.join(',')},urn:ogc:def:crs:OGC:1.3:CRS84`);
  const ring = turf.polygonToLine(parcel); const rings = ring.type === 'FeatureCollection' ? ring.features : [ring];
  const n = { n50: 0, n100: 0, n200: 0, sur: 0, complet: (fc.features || []).length < 3000 };
  for (const f of fc.features || []) {
    let a = 0; try { a = turf.area(f); } catch {}
    if (a < 20) continue; // abris, annexes
    let dedans = false; try { dedans = turf.booleanIntersects(parcel, f); } catch {}
    if (dedans) { n.sur++; continue; }
    const c = turf.centroid(f); const d = Math.min(...rings.map(r => turf.pointToLineDistance(c, r, { units: 'meters' })));
    if (d <= 50) n.n50++; if (d <= 100) n.n100++; if (d <= 200) n.n200++;
  }
  return n;
}

// ---------- Protections naturelles (API Carto nature, INPN) ----------
export async function nature(parcel) {
  const g = parcel.geometry;
  const k = ['pn', 'pnr', 'natura-habitat', 'natura-oiseaux', 'znieff1', 'znieff2', 'rnn', 'rnr'];
  const r = await Promise.allSettled(k.map(x => apicarto(`nature/${x}`, g)));
  const out = {};
  k.forEach((x, i) => { out[x] = r[i].status === 'fulfilled' ? (r[i].value.features || []).map(f => ({ nom: fixEnc(f.properties.nom || f.properties.sitename || f.properties.nom_site || ''), url: f.properties.url || '', code: f.properties.sitecode || f.properties.id_mnhn || '', id: f.properties.id_local || '' })) : null; });
  out.erreurs = k.filter((x, i) => r[i].status === 'rejected');
  return out;
}

// ---------- Voisinage particulier : cimetières (BD TOPO), à 150 m ----------
export async function cimetieres(parcel) {
  const [w, so, e, n] = turf.bbox(parcel);
  const url = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:cimetiere&OUTPUTFORMAT=application/json&COUNT=20&SRSNAME=EPSG:4326&BBOX=${w - 0.002},${so - 0.0014},${e + 0.002},${n + 0.0014},urn:ogc:def:crs:OGC:1.3:CRS84`;
  const fc = await getJSON(url);
  const ring = turf.polygonToLine(parcel); const rings = ring.type === 'FeatureCollection' ? ring.features : [ring];
  return (fc.features || []).map(f => {
    let d = Infinity;
    try { if (turf.booleanIntersects(parcel, f)) d = 0; else for (const c of turf.coordAll(f)) for (const r of rings) d = Math.min(d, turf.pointToLineDistance(c, r, { units: 'meters' })); } catch {}
    return { f, nom: f.properties.toponyme || 'cimetière', dist: Math.round(d) };
  }).filter(c => c.dist <= 150).sort((a, b) => a.dist - b.dist);
}

// ---------- Patrimoine protégé par le PLU autour de la parcelle (150 m), nommé grâce à la BD TOPO ----------
export async function patrimoineProche(parcel) {
  const zoneR = turf.buffer(parcel, 0.15, { units: 'kilometers' });
  const fc = await apicarto('gpu/prescription-surf', zoneR.geometry).catch(() => ({ features: [] }));
  const pat = (fc.features || []).filter(f => f.geometry && (f.properties.typepsc === '07' || /remarquable|patrimoin|L\.?\s?151-19/i.test(f.properties.libelle || '')) && !turf.booleanIntersects(parcel, f));
  if (!pat.length) return [];
  const [w, so, e, n] = turf.bbox(zoneR);
  const zai = await getJSON(`https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:zone_d_activite_ou_d_interet&OUTPUTFORMAT=application/json&COUNT=300&SRSNAME=EPSG:4326&BBOX=${w},${so},${e},${n},urn:ogc:def:crs:OGC:1.3:CRS84`).catch(() => ({ features: [] }));
  const ring = turf.polygonToLine(parcel); const rings = ring.type === 'FeatureCollection' ? ring.features : [ring];
  return pat.map(f => {
    let d = Infinity; for (const c of turf.coordAll(f)) for (const r of rings) d = Math.min(d, turf.pointToLineDistance(c, r, { units: 'meters' }));
    const z = (zai.features || []).find(x => { try { return x.properties.toponyme && turf.booleanIntersects(x, f); } catch { return false; } });
    // la prescription 07 couvre le bâti (L.151-19) comme les jardins, arbres et haies (L.151-23) : on lit le libellé
    const lib = `${f.properties.libelle || ''} ${f.properties.txt || ''}`;
    const genre = /jardin|parc\b|arbre|haie|paysag|espace vert|boisement|v[ée]g[ée]tal|[ée]colog|mare|L\.?\s?151-23/i.test(lib) ? 'paysager' : /b[âa]ti|b[âa]timent|maison|[ée]difice|fa[çc]ade|mur\b|L\.?\s?151-19/i.test(lib) ? 'bâti' : 'indéterminé';
    return { f, libelle: f.properties.libelle, nom: z?.properties.toponyme || null, nature: z?.properties.nature || null, genre, dist: Math.round(d) };
  }).sort((a, b) => a.dist - b.dist);
}

// ---------- Autorisations d'urbanisme déposées (Sitadel, SDES, open data via l'API DiDo) ----------
const DIDO = 'https://data.statistiques.developpement-durable.gouv.fr/dido/api/v1';
const SITADEL = [
  { rid: '8b35affb-55fc-4c1f-915b-7750f974446a', nature: 'Logements', num: 'NUM_DAU', type: 'TYPE_DAU', etat: 'ETAT_DAU' },
  { rid: 'f8f0700f-806c-40a7-83b1-f21cf507e7c4', nature: 'Locaux', num: 'NUM_DAU', type: 'TYPE_DAU', etat: 'ETAT_DAU' },
  { rid: '1a9a2f0c-56fe-4e69-84a7-fbbda2121f02', nature: 'Démolition', num: 'NUM_PD', type: null, etat: 'ETAT_PD', defType: 'PD' },
  { rid: '96883f50-538b-41f9-a059-c6eb97e6a23a', nature: 'Aménagement', num: 'NUM_PA', type: null, etat: 'ETAT_PA', defType: 'PA' },
];
export const ETATS = { 2: 'autorisé', 4: 'annulé', 5: 'travaux commencés', 6: 'travaux terminés' };
let millesimes = null; // dernière version publiée de chaque fichier
async function lastMillesimes() {
  if (millesimes) return millesimes;
  millesimes = {};
  try { const j = await getJSON(`${DIDO}/datasets/6513f0189d7d312c80ec5b5b`); for (const f of j.datafiles) millesimes[f.rid] = f.millesimes.map(m => m.millesime).sort().pop(); } catch {}
  return millesimes;
}
export async function permis(parcel, adresse) {
  const q = parcel.properties, mils = await lastMillesimes();
  const sec = q.section.replace(/^0+/, ''), nums = (q.numeros || [q.numero]).map(n => parseInt(n, 10));
  const norm = x => (x || '').toUpperCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /^(\d+)\s*(?:bis|ter|[a-z])?\s+(.+?)(?:\s+\d{5}.*)?$/i.exec(adresse || '');
  const voie = m ? norm(m[2]) : null, numVoie = m ? m[1] : null;
  const ici = [], rue = [], echecs = [];
  // Paris, Lyon, Marseille : le cadastre donne la ville entière, l'identifiant de parcelle donne l'arrondissement
  const arr = String(q.idu || '').slice(0, 5);
  const cpArr = /^751\d\d$/.test(arr) ? '750' + arr.slice(3) : /^6938\d$/.test(arr) ? '6900' + arr[4] : /^132\d\d$/.test(arr) ? '130' + arr.slice(3) : null;
  for (const f of SITADEL) { // l'un après l'autre : l'API limite les appels simultanés
    for (let page = 1; page <= 4; page++) {
      const url = `${DIDO}/datafiles/${f.rid}/rows?millesime=${mils[f.rid] || '2026-10'}&pageSize=100&page=${page}&COMM=eq:${q.code_insee}&SEC_CADASTRE1=eq:${encodeURIComponent(sec)}`;
      let j; try { j = await getJSON(url); } catch { try { await new Promise(r => setTimeout(r, 1200)); j = await getJSON(url); } catch { echecs.push(f.nature); break; } }
      for (const r of j.data || []) {
        if (cpArr && r.ADR_CODPOST_TER && String(r.ADR_CODPOST_TER).padStart(5, '0') !== cpArr && !(cpArr === '75016' && String(r.ADR_CODPOST_TER) === '75116')) continue; // autre arrondissement
        let surParcelle = false; const couvre = [];
        for (let i = 1; i <= 25 && r['SEC_CADASTRE' + i]; i++) if (r['SEC_CADASTRE' + i].replace(/^0+/, '') === sec && nums.includes(parseInt(r['NUM_CADASTRE' + i], 10))) { surParcelle = true; couvre.push(parseInt(r['NUM_CADASTRE' + i], 10)); }
        const memeAdresse = voie && norm(r.ADR_LIBVOIE_TER).includes(voie) && norm(r.ADR_NUM_TER).split(' ')[0] === numVoie;
        const item = {
          nature: f.nature, type: (f.type && r[f.type]) || f.defType, numero: r[f.num], etat: ETATS[r[f.etat]] || '', date: r.DPC_AUT,
          adresse: `${r.ADR_NUM_TER || ''} ${r.ADR_LIBVOIE_TER || ''}`.trim(), parcelle: `${r.SEC_CADASTRE1 || ''} ${r.NUM_CADASTRE1 || ''}`,
          logements: r.NB_LGT_TOT_CREES, surfHab: r.SURF_HAB_CREEE, surfLoc: r.SURF_LOC_CREEE, niveaux: r.NB_NIV_MAX, demandeur: r.DENOM_DEM, surfaceTerrain: r.SUPERFICIE_TERRAIN,
          ext: r.I_EXTENSION, surel: r.I_SURELEVATION, lgtDemolis: r.NB_LGT_DEMOLIS, couvre: [...new Set(couvre)],
        };
        if (surParcelle || memeAdresse) ici.push(item);
        else if (voie && norm(r.ADR_LIBVOIE_TER).includes(voie)) rue.push(item);
      }
      if (!j.data || j.data.length < 100) break;
    }
  }
  const tri = (a, b) => (b.date || '').localeCompare(a.date || '');
  if (echecs.length === SITADEL.length) throw new Error('service Sitadel injoignable');
  return { ici: ici.sort(tri), rue: rue.sort(tri).slice(0, 8), millesime: Object.values(mils).sort().pop() || '', echecs, arrondissement: cpArr };
}

// Études publiées (HAL, archive ouverte) qui parlent de ruissellement ou d'inondation sur la commune
export async function etudes(commune) {
  const q = `"${commune}" AND (ruissellement OR inondation OR "coulée de boue" OR coulées OR érosion)`;
  const j = await getJSON(`https://api.archives-ouvertes.fr/search/?q=${encodeURIComponent(q)}&fl=title_s,uri_s,producedDateY_i,authFullName_s&rows=6`);
  return (j.response?.docs || []).filter(d => new RegExp(commune.split(/[-\s]/)[0], 'i').test(d.title_s?.[0] || ''))
    .map(d => ({ titre: d.title_s[0], url: d.uri_s, annee: d.producedDateY_i, auteurs: (d.authFullName_s || []).slice(0, 2).join(', ') }));
}

// Grille d'altitudes large (≈ 700 m de côté) pour suivre les écoulements autour du terrain
export async function reliefLarge(lon, lat, rayonM = 350, n = 21) {
  const dLat = rayonM / 110540, dLon = rayonM / (111320 * Math.cos(lat * Math.PI / 180));
  const pts = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) pts.push([lon - dLon + 2 * dLon * i / (n - 1), lat - dLat + 2 * dLat * j / (n - 1)]);
  const z = [];
  for (let k = 0; k < pts.length; k += 150) { // par lots, pour garder des adresses courtes
    const lot = pts.slice(k, k + 150);
    const j = await getJSON(`https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?lon=${lot.map(p => p[0].toFixed(6)).join('|')}&lat=${lot.map(p => p[1].toFixed(6)).join('|')}&resource=ign_rge_alti_wld&zonly=true`);
    z.push(...j.elevations);
  }
  return { n, pts, z, pas: 2 * rayonM / (n - 1) };
}

// ---------- Relief : grille d'altitudes sur l'emprise de la parcelle ----------
export async function reliefGrid(parcel, n = 12) {
  const [w, s, e, nn] = turf.bbox(parcel);
  const padX = (e - w) * 0.15, padY = (nn - s) * 0.15;
  const xs = [], ys = [], pts = [];
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const x = w - padX + (e - w + 2 * padX) * i / (n - 1), y = s - padY + (nn - s + 2 * padY) * j / (n - 1);
    pts.push([x, y]); xs.push(x.toFixed(7)); ys.push(y.toFixed(7));
  }
  const j = await getJSON(`https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?lon=${xs.join('|')}&lat=${ys.join('|')}&resource=ign_rge_alti_wld&zonly=true`);
  return pts.map((p, k) => ({ lon: p[0], lat: p[1], z: j.elevations[k] })).filter(p => p.z > -1000);
}

// ---------- Hauteur du terrain au-dessus de la rivière la plus proche ----------
// Un atlas des zones inondables est donné par commune : on vérifie à la parcelle en comparant
// le point le plus bas du terrain à l'altitude du cours d'eau permanent le plus proche (2 km).
export async function hauteurSurEau(parcel, zMinTerrain) {
  if (!(zMinTerrain > -1000)) return null;
  const c = turf.centroid(parcel).geometry.coordinates, d = 2000 / 111000, dl = d / Math.cos(c[1] * Math.PI / 180);
  const fc = await getJSON(`https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:troncon_hydrographique&OUTPUTFORMAT=application/json&COUNT=1000&SRSNAME=EPSG:4326&BBOX=${c[0] - dl},${c[1] - d},${c[0] + dl},${c[1] + d},urn:ogc:def:crs:OGC:1.3:CRS84`);
  const fs = (fc.features || []).filter(f => f.geometry && f.properties.fictif !== true && f.properties.persistance === 'Permanent');
  let best = null;
  for (const f of fs) {
    const lignes = f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates];
    for (const l of lignes) {
      if (l.length < 2) continue;
      const np = turf.nearestPointOnLine(turf.lineString(l.map(x => x.slice(0, 2))), c, { units: 'meters' });
      if (!best || np.properties.dist < best.dist) best = { dist: np.properties.dist, pt: np.geometry.coordinates, nom: f.properties.cpx_toponyme_de_cours_d_eau || 'cours d\'eau sans nom' };
    }
  }
  if (!best) return { aucun: true, rayon: 2000 };
  const j = await getJSON(`https://data.geopf.fr/altimetrie/1.0/calcul/alti/rest/elevation.json?lon=${best.pt[0].toFixed(7)}&lat=${best.pt[1].toFixed(7)}&resource=ign_rge_alti_wld&zonly=true`);
  const zEau = j.elevations?.[0];
  if (!(zEau > -1000)) return null;
  return { nom: best.nom, dist: Math.round(best.dist), zEau, zMin: zMinTerrain, ecart: zMinTerrain - zEau, source: 'BD TOPO et RGE ALTI (IGN)' };
}

// ---------- Prix (DVF) ----------
// DVF ne couvre ni l'Alsace-Moselle (livre foncier) ni Mayotte
export const horsDVF = dep => ['57', '67', '68', '976'].includes(String(dep));
// Statistiques de prix à partir des mutations DVF (ventes d'un seul bien)
function statsDVF(all) {
  const rows = all.filter(p => p.libnatmut === 'Vente' && p.nblocmut === 1 && +p.sbati >= 15 && +p.valeurfonc > 10000);
  const peu = [];
  const med = v => { v.sort((a, b) => a - b); const q = f => v[Math.min(v.length - 1, Math.floor(f * v.length))]; return { n: v.length, median: Math.round(q(0.5)), p25: Math.round(q(0.25)), p75: Math.round(q(0.75)) }; };
  const stat = (filter) => {
    const v = rows.filter(filter).map(p => +p.valeurfonc / +p.sbati).filter(x => x > 300 && x < 30000);
    if (v.length < 10) { if (v.length) peu.push(v.length); return null; } // moins de 10 ventes : médiane pas fiable
    return med(v);
  };
  // terrains à bâtir (lots) : prix au m² de terrain et prix d'un lot
  const tab = all.filter(p => p.libnatmut === 'Vente' && /TYPE TAB/.test(p.libtypbien) && +p.sterr >= 150 && +p.sterr <= 3000 && +p.valeurfonc > 3000);
  const terrains = tab.length >= 5 ? { ...med(tab.map(p => +p.valeurfonc / +p.sterr)), lot: med(tab.map(p => +p.valeurfonc)).median, surface: med(tab.map(p => +p.sterr)).median } : null;
  return {
    appartements: stat(p => /APPARTEMENT/.test(p.libtypbien)),
    appartementsNeufs: stat(p => /APPARTEMENT/.test(p.libtypbien) && p.vefa),
    maisons: stat(p => /MAISON/.test(p.libtypbien)),
    terrains, peuDeVentes: peu.length ? Math.max(...peu) : 0,
  };
}

export async function dvf(lon, lat, rayonM = 600) {
  const d = rayonM / 111000, dl = d / Math.cos(lat * Math.PI / 180);
  const an = new Date().getFullYear() - 3;
  const url = `https://apidf-preprod.cerema.fr/dvf_opendata/geomutations/?in_bbox=${lon - dl},${lat - d},${lon + dl},${lat + d}&anneemut_min=${an}&page_size=500`;
  let j; try { j = await getJSON(url); } catch { await new Promise(r => setTimeout(r, 1500)); j = await getJSON(url); } // service parfois lent : un second essai
  return { ...statsDVF((j.features || []).map(f => f.properties)), depuis: an, total: j.count, rayon: rayonM };
}

// En village, 600 m ne suffisent pas. L'API refuse les grandes emprises : on prend alors les ventes
// de la commune, puis des communes voisines par distance croissante (jusqu'à 10 km), jusqu'à 10 ventes.
export async function dvfElargi(lon, lat, insee, dep) {
  const r = await dvf(lon, lat, 600);
  if (r.appartements || r.maisons || !insee || !dep) return r;
  const an = r.depuis;
  let communes = [];
  try {
    const l = await getJSON(`https://geo.api.gouv.fr/departements/${dep}/communes?fields=code,nom,centre`);
    communes = l.filter(c => c.centre).map(c => ({ ...c, km: turf.distance([lon, lat], c.centre.coordinates) })).filter(c => c.km <= 10 || c.code === insee).sort((a, b) => (a.code === insee ? -1 : b.code === insee ? 1 : a.km - b.km)).slice(0, 12);
  } catch { communes = [{ code: insee, nom: '', km: 0 }]; }
  const rows = [], vues = [];
  let st = null;
  for (let i = 0; i < communes.length; i += 3) {
    const lot = communes.slice(i, i + 3);
    const res = await Promise.allSettled(lot.map(c => getJSON(`https://apidf-preprod.cerema.fr/dvf_opendata/mutations/?code_insee=${c.code}&anneemut_min=${an}&page_size=500`)));
    res.forEach((x, k) => { if (x.status === 'fulfilled') { rows.push(...(x.value.results || [])); vues.push(lot[k]); } });
    st = statsDVF(rows);
    if ((st.maisons || st.appartements) && st.terrains) break;
  }
  if (!st) return r;
  // on garde les prix à 600 m s'ils existaient, et on complète avec le secteur
  const km = Math.max(1, ...vues.map(c => c.km));
  return {
    appartements: r.appartements || st.appartements, appartementsNeufs: r.appartementsNeufs || st.appartementsNeufs,
    maisons: r.maisons || st.maisons, terrains: r.terrains || st.terrains,
    depuis: an, total: rows.length, peuDeVentes: st.peuDeVentes, rayon: r.appartements || r.maisons ? 600 : Math.round(km * 1000),
    communes: vues.map(c => c.nom).filter(Boolean),
  };
}

// ---------- Réseaux : assainissement collectif (Sandre, référentiel national des stations d'épuration) ----------
// La commune est rattachée à une ou plusieurs agglomérations d'assainissement (périmètre raccordable),
// chacune traitée par une station dont on connaît la capacité nominale et la charge maximale reçue.
const SANDRE = 'https://services.sandre.eaufrance.fr/geo/odp?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&OUTPUTFORMAT=geojson';
const egal = (champ, val) => encodeURIComponent(`<Filter xmlns="http://www.opengis.net/fes/2.0"><PropertyIsEqualTo><ValueReference>${champ}</ValueReference><Literal>${val}</Literal></PropertyIsEqualTo></Filter>`);
// Attention : la géométrie de ce référentiel est celle de la commune, pas du périmètre raccordable. On sait donc quelles
// stations desservent la commune, pas si ce terrain est raccordable (zonage d'assainissement, recherche ciblée).
export async function assainissement(parcel, insee) {
  const a = await getJSON(`${SANDRE}&TYPENAMES=sa:CommuneAgglomerationAssainissement&FILTER=${egal('CdCommuneRaccordee', insee)}`);
  const ag = a.features || [];
  if (!ag.length) return { aucune: true, source: "https://services.sandre.eaufrance.fr (agglomérations d'assainissement)" };
  const vus = new Set(), stations = [];
  for (const f of ag) {
    const p = f.properties;
    if (vus.has(p.CdOuvrageDepollution) || stations.length >= 4) continue; vus.add(p.CdOuvrageDepollution);
    let st = null;
    try { st = (await getJSON(`${SANDRE}&TYPENAMES=sa:SysTraitementEauxUsees&FILTER=${egal('CdOuvrageDepollution', p.CdOuvrageDepollution)}`)).features?.[0]?.properties || null; } catch {}
    const cap = st?.CapaciteNom || st?.SomCapaNom || null, charge = st?.SomChrgMaxEntree || null;
    stations.push({ code: p.CdOuvrageDepollution, station: p.NomOuvrageDepollution, agglomeration: p.NomAgglomerationAssainissement, commune: st?.LbCommuneLocalisation || null,
      capaciteEH: cap, chargeMaxEH: charge, taux: cap && charge ? Math.round(100 * charge / cap) : null, miseAJour: st?.DateMAJSTEU || null });
  }
  stations.sort((x, y) => (y.taux ?? -1) - (x.taux ?? -1));
  return { stations, source: `https://services.sandre.eaufrance.fr (stations ${stations.map(s => s.code).join(', ')})` };
}

// ---------- Réseau de chaleur (France Chaleur Urbaine) : réseau proche, réseau en projet, périmètre de raccordement obligatoire ----------
export async function chaleurUrbaine(lon, lat) {
  const u = `https://france-chaleur-urbaine.beta.gouv.fr/api/v1/eligibility?lat=${lat}&lon=${lon}`;
  const j = await getJSON(u);
  return { ...j, source: u };
}

// ---------- Archéologie : découvertes de l'Inrap publiées autour du terrain (indice, pas un zonage) ----------
export async function archeoInrap(lon, lat) {
  const d = 0.01, L = 'INRAP-ARCHEOPREV_BDD-POI_WLD_WM';
  const j = await getJSON(`https://data.geopf.fr/wms-v/ows?SERVICE=WMS&VERSION=1.3.0&REQUEST=GetFeatureInfo&LAYERS=${L}&QUERY_LAYERS=${L}&STYLES=&CRS=EPSG:4326&BBOX=${lat - d},${lon - d},${lat + d},${lon + d}&WIDTH=101&HEIGHT=101&I=50&J=50&INFO_FORMAT=application/json&FEATURE_COUNT=10&BUFFER=50`);
  return (j.features || []).map(f => { const q = f.properties || {}; const la = +q.latitude, lo = +q.longitude; return { lien: q.link, dist: isFinite(la) && isFinite(lo) ? Math.round(1000 * turf.distance([lon, lat], [lo, la])) : null }; })
    .filter(x => x.dist != null && x.dist <= 1200).sort((a, b) => a.dist - b.dist).slice(0, 5);
}
