// Moteur géométrique : terrain, gabarit constructible et implantations testées.
// Les calculs se font dans un repère local en mètres (projection équirectangulaire autour de la parcelle).

export function localFrame(feature) {
  const [lon0, lat0] = turf.centroid(feature).geometry.coordinates;
  const kx = 111320 * Math.cos(lat0 * Math.PI / 180), ky = 110540;
  return {
    toXY: ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky],
    toLL: ([x, y]) => [lon0 + x / kx, lat0 + y / ky],
  };
}

const mapCoords = (geom, f) => {
  const walk = c => typeof c[0] === 'number' ? f(c) : c.map(walk);
  return { type: geom.type, coordinates: walk(geom.coordinates) };
};
const toPolyFeature = g => turf.feature(g);
const rot = ([x, y], a) => [x * Math.cos(a) - y * Math.sin(a), x * Math.sin(a) + y * Math.cos(a)];

// ---------- Terrain ----------
// Ajuste un plan z = a x + b y + c sur la grille d'altitudes : pente, sens de l'eau, dénivelé.
export function terrain(grid, parcel) {
  if (!grid?.length) return null;
  const F = localFrame(parcel);
  const inside = grid.filter(p => turf.booleanPointInPolygon([p.lon, p.lat], parcel));
  const pts = (inside.length >= 6 ? inside : grid).map(p => { const [x, y] = F.toXY([p.lon, p.lat]); return { x, y, z: p.z }; });
  let sx = 0, sy = 0, sz = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0; const n = pts.length;
  for (const p of pts) { sx += p.x; sy += p.y; sz += p.z; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; sxz += p.x * p.z; syz += p.y * p.z; }
  const mx = sx / n, my = sy / n, mz = sz / n;
  const cxx = sxx / n - mx * mx, cyy = syy / n - my * my, cxy = sxy / n - mx * my, cxz = sxz / n - mx * mz, cyz = syz / n - my * mz;
  const det = cxx * cyy - cxy * cxy || 1e-9;
  const a = (cxz * cyy - cyz * cxy) / det, b = (cyz * cxx - cxz * cxy) / det;
  const slope = Math.hypot(a, b) * 100; // %
  // L'eau descend dans la direction -grad ; azimut en degrés depuis le nord, sens horaire
  const flowAz = (Math.atan2(-a, -b) * 180 / Math.PI + 360) % 360;
  const zs = pts.map(p => p.z);
  return {
    pente: Math.round(slope * 10) / 10,
    denivele: Math.round((Math.max(...zs) - Math.min(...zs)) * 10) / 10,
    zmin: Math.min(...zs), zmax: Math.max(...zs),
    sensEau: Math.round(flowAz), sensEauTexte: azText(flowAz),
    plane: { a, b, c: mz - a * mx - b * my },
    points: pts,
  };
}
export const azText = az => ['le nord', 'le nord-est', "l'est", 'le sud-est', 'le sud', 'le sud-ouest', "l'ouest", 'le nord-ouest'][Math.round(az / 45) % 8];

// ---------- Côtés de la parcelle : rue ou voisin ----------
export function classifyEdges(parcel, neigh) {
  const F = localFrame(parcel);
  const ring = (parcel.geometry.type === 'MultiPolygon' ? parcel.geometry.coordinates[0][0] : parcel.geometry.coordinates[0]);
  const edges = [];
  for (let i = 0; i < ring.length - 1; i++) {
    const A = ring[i], B = ring[i + 1];
    const [ax, ay] = F.toXY(A), [bx, by] = F.toXY(B);
    const L = Math.hypot(bx - ax, by - ay); if (L < 0.5) continue;
    // Point au milieu, décalé de 2 m vers l'extérieur (on teste les deux côtés)
    const mx = (ax + bx) / 2, my = (ay + by) / 2, nx = -(by - ay) / L, ny = (bx - ax) / L;
    let out = F.toLL([mx + 2 * nx, my + 2 * ny]);
    if (turf.booleanPointInPolygon(out, parcel)) out = F.toLL([mx - 2 * nx, my - 2 * ny]);
    const voisin = neigh.some(n => turf.booleanPointInPolygon(out, n));
    edges.push({ A, B, longueur: L, type: voisin ? 'limite' : 'voie' });
  }
  // Si aucun côté n'est détecté côté rue (parcelle enclavée ou voisins incomplets), on prend le plus long côté libre
  if (!edges.some(e => e.type === 'voie') && edges.length) edges.reduce((m, e) => e.longueur > m.longueur ? e : m).type = 'voie';
  return edges;
}

// ---------- Zone constructible au sol (après reculs et exclusions) ----------
// Bande de constructibilité : partie de la parcelle à moins de d mètres des côtés sur rue
export function bandePoly(parcel, edges, d) {
  const v = (edges || []).filter(e => e.type === 'voie');
  if (!d || !v.length) return null;
  let u = null;
  for (const e of v) { try { const b = turf.buffer(turf.lineString([e.A, e.B]), d, { units: 'meters', steps: 4 }); u = u ? (turf.union(turf.featureCollection([u, b])) || u) : b; } catch {} }
  try { return u ? turf.intersect(turf.featureCollection([turf.feature(parcel.geometry), u])) : null; } catch { return null; }
}
export function footprintZone(parcel, edges, rules, exclusions = []) {
  if (rules.bandePoly && !rules._dansBande) {
    // Dans la bande : ordre continu (sur les limites latérales) ; au-delà : reculs normaux
    const dedans = footprintZone(parcel, edges, { ...rules, reculLimites: rules.reculLimitesBande ?? 0, reculLimitesEgaleH: false, _dansBande: true }, exclusions);
    const dehors = footprintZone(parcel, edges, { ...rules, _dansBande: true }, exclusions);
    let a = null, b = null;
    try { a = dedans ? turf.intersect(turf.featureCollection([dedans, rules.bandePoly])) : null; } catch {}
    try { b = dehors ? turf.difference(turf.featureCollection([dehors, rules.bandePoly])) : null; } catch {}
    if (a && b) { try { return turf.union(turf.featureCollection([a, b])) || a; } catch { return a; } }
    return a || b;
  }
  let zone = turf.feature(parcel.geometry);
  const cuts = [];
  // Construction admise sur les limites latérales (« sur au moins une limite », mitoyenneté) : le recul ne vaut que pour le fond de parcelle
  const lat = rules.limitesLaterales0 ? lateraux(edges) : null;
  for (const e of edges) {
    // « égale à la hauteur » : le recul en retrait suit la hauteur du bâtiment, avec le minimum lu
    const rl = rules.reculLimitesEgaleH ? Math.max(rules.reculLimites || 0, (rules.hauteurFaitage || rules.hauteur || 0) * (rules.reculLimitesRatio || 1)) : rules.reculLimites;
    const d = e.type === 'voie' ? rules.reculVoie : lat?.has(e) ? 0 : rl;
    if (d > 0) cuts.push(turf.buffer(turf.lineString([e.A, e.B]), d, { units: 'meters', steps: 4 }));
  }
  for (const x of exclusions) if (x?.geometry) cuts.push(x);
  for (const c of cuts) {
    try { const d = turf.difference(turf.featureCollection([zone, c])); if (!d) return null; zone = d; } catch {}
  }
  return zone;
}

// Limites latérales : côtés voisins à peu près perpendiculaires à la rue (plus de 45° d'écart avec le plus long côté sur rue)
export function lateraux(edges) {
  const v = (edges || []).filter(e => e.type === 'voie');
  if (!v.length) return new Set();
  const rue = v.reduce((m, e) => e.longueur > m.longueur ? e : m);
  const az = e => { const dx = (e.B[0] - e.A[0]) * Math.cos(e.A[1] * Math.PI / 180), dy = e.B[1] - e.A[1]; return Math.atan2(dy, dx) * 180 / Math.PI; };
  const a0 = az(rue);
  return new Set(edges.filter(e => e.type === 'limite' && (() => { let d = Math.abs(az(e) - a0) % 180; if (d > 90) d = 180 - d; return d > 45; })()));
}

// ---------- Implantations : barres de profondeur fixe, testées à plusieurs orientations ----------
// rules : hauteur, ces (%), entreBatiments (m, peut valoir 'H/2'), epaisseur (m)
export function scenarios(parcel, zone, rules, ter, voies = []) {
  if (!zone) return [];
  const F = localFrame(parcel);
  const parcelArea = turf.area(parcel);
  const capEmprise = rules.ces > 0 ? parcelArea * rules.ces / 100 : Infinity;
  const H = rules.hauteur, D = rules.epaisseur;
  const gap = Math.max(rules.entreBatimentsMin || 0, rules.prospectRatio ? H * rules.prospectRatio : 0, 4);
  const zoneXY = mapCoords(zone.geometry, c => F.toXY(c));
  const niveaux = Math.max(1, Math.floor((H - 0.5) / 3));
  const out = [];
  for (let deg = 0; deg < 180; deg += 10) {
    const a = deg * Math.PI / 180;
    const zr = turf.feature(mapCoords(zoneXY, c => rot(c, -a)));
    const [x0, y0, x1, y1] = turf.bbox(zr);
    let best = null;
    for (const phase of [0, 0.25, 0.5, 0.75]) {
      const pieces = [];
      for (let y = y0 + phase * (D + gap); y < y1; y += D + gap) {
        const bar = turf.polygon([[[x0 - 1, y], [x1 + 1, y], [x1 + 1, y + D], [x0 - 1, y + D], [x0 - 1, y]]]);
        let inter = null;
        try { inter = turf.intersect(turf.featureCollection([zr, bar])); } catch {}
        if (!inter) continue;
        for (const poly of splitPolys(inter)) {
          const ar = turf.area(toLLfeat(poly, F, a)); // aire réelle
          const [bx0, by0, bx1, by1] = turf.bbox(poly);
          if (ar >= 60 && (bx1 - bx0) >= 8 && (by1 - by0) >= Math.min(D, 6)) pieces.push({ poly, ar, len: bx1 - bx0 });
        }
      }
      let total = pieces.reduce((s, p) => s + p.ar, 0);
      if (total > capEmprise) { // on raccourcit les barres pour respecter l'emprise maximale
        const k = capEmprise / total;
        pieces.forEach(p => { p.poly = shorten(p.poly, k); p.ar *= k; });
        total = capEmprise;
      }
      if (!best || total > best.total) best = { pieces, total, phase };
    }
    if (!best || !best.pieces.length) continue;
    const blocs = best.pieces.map(p => toLLfeat(p.poly, F, a));
    // Terrassement estimé : écart d'altitude du terrain sous chaque bloc (plan ajusté)
    let terr = 0;
    if (ter) for (const b of blocs) {
      const zs = turf.coordAll(b).map(c => { const [x, y] = F.toXY(c); return ter.plane.a * x + ter.plane.b * y + ter.plane.c; });
      terr += turf.area(b) * (Math.max(...zs) - Math.min(...zs)) / 2;
    }
    // Angle entre l'axe long des blocs et le sens d'écoulement de l'eau (0 = parallèle, l'eau passe entre les blocs)
    const axeAz = (90 - deg + 360) % 180;
    const angleEau = ter ? Math.abs(((axeAz - ter.sensEau) % 180 + 180) % 180) : null;
    const barrage = ter ? Math.min(angleEau, 180 - angleEau) : null;
    const emprise = best.total;
    const { etages, sdpBrute, niveauxMax } = gabaritEtages(blocs, niveaux, rules, voies);
    out.push({
      orientation: deg, axeAz, blocs, etages, emprise, niveaux: niveauxMax, hauteur: Math.min(H, niveauxMax * 3 + 0.5), gap,
      gradins: niveauxMax > 0 && etages.some(e => e.recul),
      sdp: sdpBrute * 0.9, // 10 % pour les murs et circulations communes
      terrassement: Math.round(terr), barrageEau: barrage,
      nbBlocs: blocs.length,
    });
  }
  return out;
}

// Prospect sur rue : à chaque niveau, la façade doit rester sous un plan incliné partant
// de la façade d'en face (H ≤ ratio × L + ajout, puis 45° si ratio = 1). Les étages hauts reculent en gradins.
function gabaritEtages(blocs, niveaux, rules, voies) {
  const ratio = rules.prospectVoie || 0, ajout = rules.prospectVoieAjout || 0;
  const etages = []; let sdpBrute = 0, niveauxMax = 0;
  for (const b of blocs) {
    for (let k = 0; k < niveaux; k++) {
      const zTop = 3 * (k + 1);
      let poly = b, recul = false;
      // Au-delà de la bande principale, la hauteur est plus basse : les étages hauts restent dans la bande
      if (rules.bandePoly && rules.hauteurHorsBande && zTop > rules.hauteurHorsBande + 0.5) {
        try { poly = turf.intersect(turf.featureCollection([poly, rules.bandePoly])); } catch {}
        if (!poly) break;
      }
      if (ratio > 0) for (const v of voies) {
        if (v.L == null) continue;
        const d = (zTop - ajout) / ratio - v.L; // distance à la rue qu'il faut laisser à ce niveau
        if (d <= 0) continue;
        try {
          const cut = turf.buffer(turf.lineString([v.A, v.B]), d, { units: 'meters', steps: 2 });
          const r = turf.difference(turf.featureCollection([poly, cut]));
          if (!r) { poly = null; break; }
          if (turf.area(r) < turf.area(poly) - 0.5) recul = true;
          poly = r;
        } catch {}
      }
      const a = poly ? turf.area(poly) : 0;
      if (a < 20) break;
      etages.push({ poly, base: 3 * k, top: zTop, recul });
      sdpBrute += a; niveauxMax = Math.max(niveauxMax, k + 1);
    }
  }
  return { etages, sdpBrute, niveauxMax };
}

// Façade d'en face : pour chaque côté sur rue, distance jusqu'au premier bâtiment de l'autre côté (50 m au plus)
export function voiesEnFace(parcel, edges, autour) {
  const F = localFrame(parcel);
  return edges.filter(e => e.type === 'voie').map(e => {
    const [ax, ay] = F.toXY(e.A), [bx, by] = F.toXY(e.B);
    const L = Math.hypot(bx - ax, by - ay); let nx = -(by - ay) / L, ny = (bx - ax) / L;
    const mx = (ax + bx) / 2, my = (ay + by) / 2;
    if (turf.booleanPointInPolygon(F.toLL([mx + 2 * nx, my + 2 * ny]), parcel)) { nx = -nx; ny = -ny; }
    let best = null;
    for (const t of [-0.3, 0, 0.3]) { // trois rayons le long du côté
      const ox = mx + t * (bx - ax), oy = my + t * (by - ay);
      const ray = turf.lineString([F.toLL([ox + 0.5 * nx, oy + 0.5 * ny]), F.toLL([ox + 50 * nx, oy + 50 * ny])]);
      for (const b of autour) {
        let pts; try { pts = turf.lineIntersect(ray, b).features; } catch { continue; }
        for (const p of pts) { const [px, py] = F.toXY(p.geometry.coordinates); const d = Math.hypot(px - ox, py - oy); if (d > 3 && (best == null || d < best)) best = d; }
      }
    }
    return { A: e.A, B: e.B, longueur: e.longueur, L: best == null ? null : Math.round(best * 10) / 10 };
  });
}

function splitPolys(f) {
  return f.geometry.type === 'Polygon' ? [f] : f.geometry.coordinates.map(c => turf.polygon(c));
}
function toLLfeat(poly, F, a) {
  return turf.feature(mapCoords(poly.geometry, c => F.toLL(rot(c, a))));
}
function shorten(poly, k) {
  const [x0, y0, x1, y1] = turf.bbox(poly);
  const cut = turf.polygon([[[x0 - 1, y0 - 1], [x0 + (x1 - x0) * k, y0 - 1], [x0 + (x1 - x0) * k, y1 + 1], [x0 - 1, y1 + 1], [x0 - 1, y0 - 1]]]);
  try { return turf.intersect(turf.featureCollection([poly, cut])) || poly; } catch { return poly; }
}

// ---------- Maisons individuelles (individuel groupé) ----------
// Maisons de 10 × 8 m espacées de jardins, une par tranche de 450 m² de terrain au plus.
export function maisons(parcel, zone, rules, ter, voies = []) {
  if (!zone) return null;
  const F = localFrame(parcel);
  const zoneXY = mapCoords(zone.geometry, c => F.toXY(c));
  const W = 10, P = 8, gx = 7, gy = 9;
  let cap = Math.max(1, Math.floor(turf.area(parcel) / 450));
  if (rules.ces > 0) cap = Math.min(cap, Math.floor(turf.area(parcel) * rules.ces / 100 / (W * P)));
  if (cap < 1) return null;
  let best = null;
  for (let deg = 0; deg < 180; deg += 10) {
    const a = deg * Math.PI / 180;
    const zr = turf.feature(mapCoords(zoneXY, c => rot(c, -a)));
    const [x0, y0, x1, y1] = turf.bbox(zr);
    for (const fx of [0, 0.5]) for (const fy of [0, 0.5]) {
      const h = [];
      for (let y = y0 + fy * (P + gy); y + P <= y1 && h.length < cap; y += P + gy)
        for (let x = x0 + fx * (W + gx); x + W <= x1 && h.length < cap; x += W + gx) {
          const r = turf.polygon([[[x, y], [x + W, y], [x + W, y + P], [x, y + P], [x, y]]]);
          let i = null; try { i = turf.intersect(turf.featureCollection([zr, r])); } catch {}
          if (i && turf.area(i) >= 0.985 * turf.area(r)) h.push(r);
        }
      if (!best || h.length > best.h.length) best = { h, deg };
    }
  }
  if (!best?.h.length) return null;
  const a = best.deg * Math.PI / 180;
  const blocs = best.h.map(p => toLLfeat(p, F, a));
  const niveaux = Math.max(1, Math.min(2, Math.floor((rules.hauteur - 0.5) / 3)));
  const { etages, sdpBrute, niveauxMax } = gabaritEtages(blocs, niveaux, rules, voies);
  const axeAz = (90 - best.deg + 360) % 180;
  const ang = ter ? Math.abs(((axeAz - ter.sensEau) % 180 + 180) % 180) : null;
  return {
    orientation: best.deg, axeAz, blocs, etages, emprise: blocs.reduce((t, b) => t + turf.area(b), 0), niveaux: niveauxMax, hauteur: niveauxMax * 3 + 0.5, gap: gx,
    gradins: false, sdp: sdpBrute * 0.9, terrassement: 0, barrageEau: ang == null ? null : Math.min(ang, 180 - ang), nbBlocs: blocs.length,
    label: 'Maisons individuelles', cle: 'maisons',
  };
}

// Choix : meilleure surface, moins de terrassement, laisse passer l'eau
export function pickScenarios(list, ter) {
  if (!list.length) return [];
  const maxSdp = Math.max(...list.map(s => s.sdp));
  const byS = [...list].sort((a, b) => b.sdp - a.sdp)[0];
  const picks = [{ ...byS, label: 'Surface maximale', cle: 'surface' }];
  if (ter && ter.pente >= 3) {
    const ok = list.filter(s => s.sdp >= 0.85 * maxSdp);
    const terr = [...ok].sort((a, b) => a.terrassement - b.terrassement)[0];
    if (terr && terr.orientation !== byS.orientation) picks.push({ ...terr, label: 'Moins de terrassement', cle: 'terrassement' });
    const eau = [...ok].sort((a, b) => a.barrageEau - b.barrageEau)[0];
    if (eau && !picks.some(p => p.orientation === eau.orientation)) picks.push({ ...eau, label: "Laisse passer l'eau", cle: 'eau' });
  }
  return picks;
}

// Distance (m) entre la parcelle et une ligne
export function distanceTo(parcel, line) {
  try {
    if (turf.booleanIntersects(parcel, line)) return 0;
    const ring = turf.polygonToLine(parcel);
    const rings = ring.type === 'FeatureCollection' ? ring.features : [ring];
    let best = Infinity;
    for (const c of turf.coordAll(line)) for (const r of rings) best = Math.min(best, turf.pointToLineDistance(c, r, { units: 'meters' }));
    return Math.round(best);
  } catch { return null; }
}

// ---------- Ruissellement calculé sur le relief (D8) ----------
// Chaque maille envoie son eau vers la voisine la plus basse ; on cumule les surfaces drainées.
// Axes de ruissellement = mailles qui drainent beaucoup ; cuvettes = mailles sans voisine plus basse.
export function ruissellement(g, parcel) {
  if (!g?.z?.length) return null;
  const { n, pts, z, pas } = g;
  const ok = k => z[k] > -1000;
  const down = new Array(n * n).fill(-1), cuv = [];
  for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
    const k = j * n + i; if (!ok(k)) continue;
    let best = -1, pente = 0;
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue; const ii = i + di, jj = j + dj; if (ii < 0 || jj < 0 || ii >= n || jj >= n) continue;
      const kk = jj * n + ii; if (!ok(kk)) continue;
      const p = (z[k] - z[kk]) / Math.hypot(di, dj);
      if (p > pente) { pente = p; best = kk; }
    }
    down[k] = best;
    if (best < 0 && i > 0 && j > 0 && i < n - 1 && j < n - 1) cuv.push(k);
  }
  // cumul : on traite les mailles de la plus haute à la plus basse
  const acc = new Array(n * n).fill(1);
  [...Array(n * n).keys()].filter(ok).sort((a, b) => z[b] - z[a]).forEach(k => { if (down[k] >= 0) acc[down[k]] += acc[k]; });
  const seuil = Math.max(12, Math.round(n * n * 0.03));
  const axes = [];
  for (let k = 0; k < n * n; k++) if (acc[k] >= seuil && down[k] >= 0) axes.push(turf.lineString([pts[k], pts[down[k]]], { acc: acc[k], ha: Math.round(acc[k] * pas * pas / 1000) / 10 }));
  const near = f => { try { return turf.booleanIntersects(f, parcel) ? 0 : turf.pointToLineDistance(turf.centroid(parcel), f, { units: 'meters' }) - Math.sqrt(turf.area(parcel)) / 2; } catch { return 1e9; } };
  const proches = axes.map(f => ({ f, d: Math.max(0, near(f)) })).filter(x => x.d <= 40).sort((a, b) => b.f.properties.acc - a.f.properties.acc);
  const cuvettes = cuv.map(k => turf.point(pts[k], { z: z[k] }));
  const cuvProche = cuvettes.filter(c => turf.booleanPointInPolygon(c, turf.buffer(parcel, 30, { units: 'meters' })));
  return {
    axes, cuvettes, pas,
    traverse: proches.some(x => x.d === 0),
    axeProche: proches[0] ? { distance: Math.round(proches[0].d), bassin_ha: proches[0].f.properties.ha } : null,
    cuvetteProche: cuvProche.length > 0,
  };
}
