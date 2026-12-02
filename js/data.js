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
};

// ---------- Adresse et parcelle ----------
export async function geocode(q, limit = 5) {
  const e = encodeURIComponent(q);
  try { return (await getJSON(`https://data.geopf.fr/geocodage/search?q=${e}&limit=${limit}&index=address`)).features; }
  catch { return (await getJSON(`https://api-adresse.data.gouv.fr/search/?q=${e}&limit=${limit}`)).features; }
}

export async function parcelAt(lon, lat) {
  const fc = await apicarto('cadastre/parcelle', { type: 'Point', coordinates: [lon, lat] });
  return fc.features?.[0] || null;
}

export async function parcelByRef(insee, section, numero) {
  const fc = await getJSON(`https://apicarto.ign.fr/api/cadastre/parcelle?code_insee=${insee}&section=${section}&numero=${numero}`);
  return fc.features?.[0] || null;
}

// Parcelles qui touchent la parcelle (pour savoir quels côtés donnent sur la rue)
export async function neighbours(parcel) {
  const fc = await apicarto('cadastre/parcelle', turf.buffer(parcel, 3, { units: 'meters' }).geometry);
  const id = parcel.properties.idu;
  return (fc.features || []).filter(f => f.properties.idu !== id);
}

// ---------- Urbanisme ----------
export async function gpuAll(parcel, pt) {
  const g = parcel.geometry;
  const [doc, zone, psurf, plin, ppct, info, supS, supL, supP] = await Promise.allSettled([
    apicarto('gpu/document', pt), apicarto('gpu/zone-urba', pt),
    apicarto('gpu/prescription-surf', g), apicarto('gpu/prescription-lin', g), apicarto('gpu/prescription-pct', g),
    apicarto('gpu/info-surf', g),
    apicarto('gpu/assiette-sup-s', g), apicarto('gpu/assiette-sup-l', g), apicarto('gpu/assiette-sup-p', g),
  ]);
  const feats = r => r.status === 'fulfilled' ? (r.value.features || []) : [];
  const docs = feats(doc).map(f => f.properties);
  let details = null;
  if (docs[0]) {
    try { details = await getJSON(`https://www.geoportail-urbanisme.gouv.fr/api/document/${docs[0].gpu_doc_id || docs[0].id}/details`); } catch {}
  }
  let rnu = null;
  if (!docs.length) {
    try { rnu = (await getJSON(`https://apicarto.ign.fr/api/gpu/municipality?insee=${parcel.properties.code_insee}`)).features?.[0]?.properties?.is_rnu; } catch {}
  }
  return {
    docs, details, rnu,
    zone: feats(zone)[0] || null,
    prescriptions: [...feats(psurf), ...feats(plin), ...feats(ppct)],
    infos: feats(info),
    sup: [...feats(supS), ...feats(supL), ...feats(supP)],
    errors: [doc, zone].filter(r => r.status === 'rejected').map(r => r.reason.message),
  };
}

export function reglementUrl(zone, details) {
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
  const [gaspar, rga, sism, azi, cav, radon] = await Promise.allSettled([
    getJSON(`${base}/gaspar/risques?latlon=${ll}`),
    getJSON(`${base}/rga?latlon=${ll}`),
    getJSON(`${base}/zonage_sismique?latlon=${ll}`),
    getJSON(`${base}/gaspar/azi?latlon=${ll}&rayon=100`),
    getJSON(`${base}/cavites?latlon=${ll}&rayon=500`),
    getJSON(`${base}/radon?code_insee=${insee}`),
  ]);
  const v = r => r.status === 'fulfilled' ? r.value : null;
  return {
    commune: (v(gaspar)?.data?.[0]?.risques_detail || []).map(x => x.libelle_risque_long),
    rga: v(rga),
    sismicite: v(sism)?.data?.[0]?.zone_sismicite || null,
    azi: (v(azi)?.data || []).map(a => ({ nom: a.libelle_azi, risques: (a.liste_libelle_risque || []).map(x => x.libelle_risque_long) })),
    cavites: v(cav)?.data || [],
    radon: v(radon)?.data?.[0]?.classe_potentiel || null,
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
  const url = `https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=BDTOPO_V3:batiment&OUTPUTFORMAT=application/json&COUNT=200&SRSNAME=EPSG:4326&BBOX=${w - 0.0003},${so - 0.0003},${e + 0.0003},${n + 0.0003},urn:ogc:def:crs:OGC:1.3:CRS84`;
  const fc = await getJSON(url);
  const out = [];
  for (const f of fc.features || []) {
    let a = 0; try { const i = turf.intersect(turf.featureCollection([parcel, f])); a = i ? turf.area(i) : 0; } catch {}
    if (a < 4) continue;
    const q = f.properties, total = turf.area(f);
    const niveaux = q.nombre_d_etages || (q.hauteur ? Math.max(1, Math.round(q.hauteur / 3)) : 1);
    out.push({ f, surParcelle: a, part: a / total, hauteur: q.hauteur, niveaux, logements: q.nombre_de_logements, usage: q.usage_1, annee: q.date_d_apparition });
  }
  if (!out.length) return { batiments: [], emprise: 0, sdp: 0, logements: 0 };
  const emprise = out.reduce((s, b) => s + b.surParcelle, 0);
  return {
    batiments: out, emprise,
    sdp: out.reduce((s, b) => s + b.surParcelle * b.niveaux * 0.85, 0),
    logements: out.reduce((s, b) => s + (b.part > 0.5 ? (b.logements || 0) : 0), 0),
    niveauxMax: Math.max(...out.map(b => b.niveaux)), hauteurMax: Math.max(...out.map(b => b.hauteur || 0)),
    usages: [...new Set(out.map(b => b.usage).filter(Boolean))],
  };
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

// ---------- Prix (DVF) ----------
export async function dvf(lon, lat, rayonM = 600) {
  const d = rayonM / 111000, dl = d / Math.cos(lat * Math.PI / 180);
  const an = new Date().getFullYear() - 3;
  const url = `https://apidf-preprod.cerema.fr/dvf_opendata/geomutations/?in_bbox=${lon - dl},${lat - d},${lon + dl},${lat + d}&anneemut_min=${an}&page_size=500`;
  const j = await getJSON(url);
  const rows = (j.features || []).map(f => f.properties).filter(p => p.libnatmut === 'Vente' && p.nblocmut === 1 && +p.sbati >= 15 && +p.valeurfonc > 10000);
  const stat = (filter) => {
    const v = rows.filter(filter).map(p => +p.valeurfonc / +p.sbati).filter(x => x > 300 && x < 30000).sort((a, b) => a - b);
    if (!v.length) return null;
    const q = f => v[Math.min(v.length - 1, Math.floor(f * v.length))];
    return { n: v.length, median: Math.round(q(0.5)), p25: Math.round(q(0.25)), p75: Math.round(q(0.75)) };
  };
  return {
    appartements: stat(p => /APPARTEMENT/.test(p.libtypbien)),
    appartementsNeufs: stat(p => /APPARTEMENT/.test(p.libtypbien) && p.vefa),
    maisons: stat(p => /MAISON/.test(p.libtypbien)),
    depuis: an, total: j.count,
  };
}
