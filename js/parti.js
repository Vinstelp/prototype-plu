// Parti d'aménagement : à partir des contraintes croisées (eau, pente, soleil, rue, voisins, patrimoine),
// on déduit comment implanter et orienter les logements, et pourquoi. Version par règles (sans clé),
// puis version Claude (avec clé) qui reprend le même format.
import { localFrame, azText } from './geo.js?v=1796415267';
import { askClaude } from './rules.js?v=1796415267';
import { permisRecent, eauCatnat } from './planche.js?v=1796415267';

const cote = az => azText(az).replace(/^l'|^le /, '');
const fmt = (n, d = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d });
const angle180 = (a, b) => { const d = Math.abs(((a - b) % 180 + 180) % 180); return Math.min(d, 180 - d); };
export const axeTexte = az => { const a = ((az % 180) + 180) % 180; return a < 22.5 || a >= 157.5 ? 'nord-sud' : a < 67.5 ? 'nord-est / sud-ouest' : a < 112.5 ? 'est-ouest' : 'nord-ouest / sud-est'; };
// Les façades longues regardent perpendiculairement à l'axe du bâtiment
const facadesTexte = az => { const f = (az + 90) % 180; return { 0: 'nord et sud', 1: 'nord-est et sud-ouest', 2: 'est et ouest', 3: 'nord-ouest et sud-est' }[Math.round(((f + 90) % 180) / 45) % 4]; };

// Contexte géométrique : rue principale, voisins collés aux limites, côté haut et côté bas
function lecture(S) {
  const F = localFrame(S.parcel);
  const az = (A, B) => { const [ax, ay] = F.toXY(A), [bx, by] = F.toXY(B); return (Math.atan2(bx - ax, by - ay) * 180 / Math.PI + 360) % 180; };
  const out = (e) => { // azimut de la normale sortante d'un côté
    const [ax, ay] = F.toXY(e.A), [bx, by] = F.toXY(e.B); let nx = by - ay, ny = -(bx - ax);
    const [cx, cy] = F.toXY(turf.centroid(S.parcel).geometry.coordinates);
    if (Math.hypot((ax + bx) / 2 + nx - cx, (ay + by) / 2 + ny - cy) < Math.hypot((ax + bx) / 2 - nx - cx, (ay + by) / 2 - ny - cy)) { nx = -nx; ny = -ny; }
    return (Math.atan2(nx, ny) * 180 / Math.PI + 360) % 360;
  };
  const voies = (S.edges || []).filter(e => e.type === 'voie').sort((a, b) => b.longueur - a.longueur);
  const z = (c) => { if (!S.ter) return 0; const [x, y] = F.toXY(c); return S.ter.plane.a * x + S.ter.plane.b * y + S.ter.plane.c; };
  const rue = voies[0] ? { ...voies[0], az: az(voies[0].A, voies[0].B), dir: out(voies[0]) } : null;
  // côté rue le plus haut : entrée conseillée quand le terrain penche
  const h = voies.length > 1 && S.ter ? [...voies].sort((a, b) => z(turf.midpoint(b.A, b.B).geometry.coordinates) - z(turf.midpoint(a.A, a.B).geometry.coordinates))[0] : null;
  const rueHaute = h && h !== voies[0] ? { ...h, az: az(h.A, h.B), dir: out(h) } : rue;
  // voisins accolés à une limite séparative
  const mitoyens = [];
  for (const e of (S.edges || []).filter(e => e.type === 'limite' && e.longueur > 4)) {
    const line = turf.lineString([e.A, e.B]);
    const b = (S.existant?.autour || []).filter(f => turf.coordAll(f).some(c => turf.pointToLineDistance(c, line, { units: 'meters' }) < 1.2));
    if (b.length) mitoyens.push({ dir: out(e), hauteur: Math.max(...b.map(f => f.properties.hauteur || 0)), longueur: e.longueur });
  }
  // voisin haut au sud : ombre portée sur la parcelle
  const sud = (S.existant?.autour || []).filter(f => {
    const [x, y] = F.toXY(turf.centroid(f).geometry.coordinates); return y < -2 && Math.abs(x) < Math.abs(y) * 1.2 && Math.hypot(x, y) < 25 && (f.properties.hauteur || 0) >= 9;
  });
  return { rue, rueHaute, mitoyens, ombreSud: sud.length ? Math.max(...sud.map(f => f.properties.hauteur)) : 0 };
}

// Note chaque implantation testée selon le parti : surface, eau, soleil, terrassement, rue
function noter(S, L) {
  const list = (S.allScen || []).filter(s => s.sdp > 0);
  if (!list.length) return null;
  const max = Math.max(...list.map(s => s.sdp)), maxT = Math.max(1, ...list.map(s => s.terrassement || 0));
  const p = S.ter?.pente || 0;
  const wEau = p >= 2 ? Math.min(0.45, 0.1 + p * 0.04) : 0, wTerr = p >= 3 ? 0.15 : 0;
  const urbain = L.rue && (S.rules.reculVoie <= 5 || L.mitoyens.length);
  const note = s => {
    const eau = wEau ? (s.barrageEau ?? 0) / 90 : 0;
    const soleil = angle180(s.axeAz, 90) / 90; // 0 = bâtiment est-ouest, façades nord et sud
    const rue = urbain ? angle180(s.axeAz, L.rue.az) / 90 : 0;
    return s.sdp / max - wEau * eau - 0.12 * soleil - wTerr * (s.terrassement || 0) / maxT - 0.1 * rue;
  };
  const ok = list.filter(s => s.sdp >= 0.8 * max);
  const best = ok.reduce((m, s) => note(s) > note(m) ? s : m, ok[0]);
  return { best, max, wEau, urbain };
}

// ---------- Version par règles ----------
export function partiLocal(S) {
  const r = S.rules, ter = S.ter, ex = S.existant, L = lecture(S);
  const N = noter(S, L);
  // En RNU ou carte communale, dans un tissu de maisons, on part sur de l'individuel plutôt qu'un collectif
  const mais = S.picks?.find(p => p.cle === 'maisons');
  const rural = (S.gpu?.cc || S.gpu?.rnu) && mais;
  const reco = rural ? mais : N?.best;
  const pa = permisRecent(S);
  const D = []; const lec = []; const arb = []; const eviter = [];
  const add = (theme, decision, parce_que, source) => D.push({ theme, decision, parce_que, source });
  const obs = (observation, consequence, source) => lec.push({ observation, consequence, source });

  // 1. Lecture du site
  if (ter) {
    if (ter.pente >= 2) obs(`Le terrain descend vers ${ter.sensEauTexte} : pente de ${fmt(ter.pente, 1)} %, ${fmt(ter.denivele, 1)} m de dénivelé.`, ter.pente >= 5 ? "L'eau de pluie traverse la parcelle avec force : un bâtiment posé en travers fait barrage et la renvoie sur les fondations et chez le voisin du bas." : "L'eau ruisselle doucement : il faut lui laisser un passage et un sol perméable en bas du terrain.", 'RGE ALTI (IGN), plan ajusté sur la grille d\'altitudes');
    else obs(`Terrain presque plat (${fmt(ter.pente, 1)} %).`, "Le relief ne commande pas l'implantation : on peut privilégier le soleil et la rue.", 'RGE ALTI (IGN)');
  }
  if (L.rue) obs(`Façade sur rue de ${fmt(L.rue.longueur)} m, tournée vers ${azText(L.rue.dir)}.`, r.reculVoie <= 1 ? 'Le règlement demande de construire à l\'alignement : la rue fixe la position de la façade principale.' : `Le règlement impose ${fmt(r.reculVoie, 1)} m de recul : une bande avant reste libre (jardin de devant, accès, stationnement).`, r.reculVoieSource || 'Règlement');
  if (S.voies?.some(v => v.L) && r.prospectVoie) { const v = S.voies.find(v => v.L); obs(`La façade d'en face est à ${fmt(v.L, 1)} m.`, `Avec la règle H ≤ ${r.prospectVoie}×L + ${fmt(r.prospectVoieAjout, 1)} m, la façade sur rue ne peut pas dépasser environ ${fmt(r.prospectVoie * v.L + r.prospectVoieAjout, 1)} m : au-delà, les étages reculent en gradins.`, r.prospectVoieSource || 'Règlement'); }
  for (const m of L.mitoyens.slice(0, 2)) obs(`Un bâtiment voisin de ${fmt(m.hauteur)} m est collé à la limite côté ${cote(m.dir)}.`, r.reculLimites <= 0.5 ? 'On peut s\'adosser à son pignon : pas de vue perdue, pas de mur aveugle nouveau.' : `Le recul de ${fmt(r.reculLimites, 1)} m s'applique quand même : on garde un espace entre les deux.`, 'BD TOPO (IGN)');
  if (L.ombreSud) obs(`Un immeuble de ${fmt(L.ombreSud)} m se trouve au sud, à moins de 25 m.`, 'Le bas du terrain côté sud sera à l\'ombre l\'hiver : les pièces de vie gagnent à être en étage ou décalées vers le nord de la parcelle.', 'BD TOPO (IGN)');
  const pat = S.patrimoine?.find(q => q.genre !== 'paysager'), ac1 = S.gpu?.sup?.some(s => /^ac1/i.test(s.properties.suptype || ''));
  if (ac1) obs('La parcelle est dans les abords d\'un monument historique.', "L'Architecte des Bâtiments de France donnera son avis : volumes, toitures et matériaux doivent prolonger la rue existante.", 'Servitude AC1');
  for (const q of (S.patrimoine || []).filter(q => q.genre !== 'paysager').filter((q, i) => i === 0 || q.dist <= 60).slice(0, 3)) obs(`${q.nom || q.libelle} est à ${q.dist} m (élément bâti protégé par le PLU).`, q.dist <= 30 ? 'Le projet sera vu avec lui depuis la rue : hauteur et gabarit doivent rester en retrait.' : 'Pas d\'effet direct sur les règles, mais la mairie y sera attentive.', 'PLU, prescription L151-19');
  if (S.cimetieres?.[0]) obs(`Un cimetière est à ${S.cimetieres[0].dist} m.`, r.reculCimetiere ? `Recul de ${fmt(r.reculCimetiere)} m à respecter de ce côté.` : 'Vues et ouvertures à soigner de ce côté.', r.reculCimetiereSource || 'BD TOPO (IGN)');
  if (ex?.sdp >= 40) obs(`Il y a déjà ${fmt(ex.sdp)} m² de plancher environ (${ex.niveauxMax} niveaux${ex.logements ? `, ${ex.logements} logements` : ''}).`, reco && ex.sdp > reco.sdp ? 'Les règles actuelles permettraient de reconstruire moins que l\'existant : démolir ferait perdre de la surface.' : 'Le neuf permet plus que l\'existant, mais il faudra libérer le terrain.', 'BD TOPO (IGN)');
  if (S.eau?.[0]?.dist <= 100) obs(`${S.eau[0].nom || 'Un cours d\'eau'} passe à ${S.eau[0].dist} m.`, 'Sol potentiellement humide, risque de remontée : éviter les sous-sols, garder le bas du terrain en pleine terre.', 'BD TOPO, hydrographie');

  if (pa) obs(`Un permis de construire a été accordé (n° ${pa.numero}, ${pa.date}) : ${pa.logements || 1} logement(s), ${fmt(pa.surfHab)} m² créés${pa.surfaceTerrain ? ` sur ${fmt(pa.surfaceTerrain)} m² de terrain déclaré` : ''}.`, "C'est la référence la plus sûre : la mairie a déjà accepté ce projet. Tout autre projet devra faire au moins aussi bien sur l'insertion et l'accès.", 'Sitadel (SDES)');
  const risqueEau = eauCatnat(S);
  if (risqueEau.length) obs(`${risqueEau.length} arrêté(s) de catastrophe naturelle « ${risqueEau[0].risque.toLowerCase()} » sur la commune (dernier événement : ${risqueEau[0].debut})${S.etudes?.length ? `, et une étude publique : « ${S.etudes[0].titre} » (${S.etudes[0].annee})` : ''}.`, "Le ruissellement est à localiser sur le terrain (étude communale, zonage pluvial) : il peut fixer où l'on ne construit pas.", 'Géorisques, GASPAR');
  if (S.ruiss?.axeProche) obs(S.ruiss.traverse ? `Le relief fait converger l'eau sur le terrain (axe drainant environ ${String(S.ruiss.axeProche.bassin_ha).replace('.', ',')} ha).` : `Un axe d'écoulement passe à ${S.ruiss.axeProche.distance} m du terrain.`, S.ruiss.traverse ? "Ce couloir doit rester libre : on construit de part et d'autre, pas dessus." : "Le côté exposé doit être protégé (seuils surélevés, noue).", 'RGE ALTI (IGN), calcul des écoulements');
  if (S.gpu?.cc || S.gpu?.rnu) obs(S.gpu.cc ? `Carte communale : le terrain est en secteur ${S.zone?.properties?.libelle || '?'}${S.zone?.properties?.typesect === '01' ? ' (constructible)' : ''}.` : 'Commune au RNU.', `Pas de règlement local : hauteur à justifier par les voisins (R111-28, ${fmt(r.hauteur, 1)} m retenus), ${fmt(r.reculLimites, 1)} m des limites sauf sur limite (R111-17).`, S.gpu.cc ? "Géoportail de l'Urbanisme et RNU" : 'RNU');

  // 2. Décisions
  if (rural) add('Programme', `Des maisons individuelles (individuel groupé) plutôt qu'un petit collectif : ${mais.nbBlocs} maison(s) de ${mais.niveaux > 1 ? 'R+1' : 'plain-pied'} tiennent dans l'espace constructible.`, `Parce que le RNU aligne la hauteur sur les constructions voisines (R111-28)${S.dvf?.maisons ? ` et que le marché local est fait de maisons (${S.dvf.maisons.n} ventes autour)` : ''}.`, 'RNU et BD TOPO');
  if (pa) add('Permis', `Partir du permis accordé (${fmt(pa.surfHab)} m²) : le mettre en œuvre, le transférer ou le modifier plutôt que tout recommencer.`, 'Parce qu\'un permis de construire reste valable 3 ans (prorogeable deux fois un an) et que la mairie a déjà validé ce gabarit.', 'Sitadel, code de l\'urbanisme R424-17 et R424-21');
  if (reco) {
    const pq = [];
    if (N.wEau && reco.barrageEau != null) pq.push(reco.barrageEau <= 25 ? `il est presque parallèle à la pente (${fmt(reco.barrageEau)}° d'écart avec l'écoulement), donc l'eau passe entre les bâtiments au lieu de buter contre une façade` : `il reste à ${fmt(reco.barrageEau)}° de l'écoulement : un caniveau ou une noue en amont sera nécessaire`);
    const sol = angle180(reco.axeAz, 90);
    pq.push(sol <= 25 ? 'les grandes façades regardent le nord et le sud : séjours au sud, chambres au nord, soleil l\'hiver et protection facile l\'été' : sol >= 65 ? 'les façades regardent l\'est et l\'ouest : logements traversants, soleil du matin et du soir' : `les façades regardent le ${facadesTexte(reco.axeAz)}, un bon compromis d'ensoleillement`);
    if (N.urbain && angle180(reco.axeAz, L.rue.az) <= 20) pq.push('il suit la rue et tient le front bâti');
    add('Orientation', reco.cle === 'maisons' ? `${reco.nbBlocs > 1 ? `${reco.nbBlocs} maisons` : 'Une maison'} de 10 × 8 m, faîtage selon un axe ${axeTexte(reco.axeAz)}, séparées par des jardins.` : `${reco.nbBlocs > 1 ? `${reco.nbBlocs} bâtiments allongés` : 'Un bâtiment allongé'} selon un axe ${axeTexte(reco.axeAz)}, de ${fmt(r.epaisseur)} m d'épaisseur.`, `Parce ${/^[aeiouéh]/i.test(pq[0]) ? "qu'" : 'que '}${pq.join(', et ')}.`, 'Calcul sur 18 orientations testées');
    if (N.wEau) {
      const surf = S.allScen.filter(s => s.sdp >= 0.8 * N.max).reduce((m, s) => s.sdp > m.sdp ? s : m, reco);
      if (surf !== reco && surf.barrageEau > reco.barrageEau + 20) arb.push(`L'orientation qui donne le plus de surface (${fmt(surf.sdp)} m², axe ${axeTexte(surf.axeAz)}) se met en travers de l'eau (${fmt(surf.barrageEau)}°). On préfère perdre ${fmt(surf.sdp - reco.sdp)} m² pour laisser passer le ruissellement.`);
      if (angle180(reco.axeAz, 90) >= 45 && ter.pente >= 4) arb.push('Suivre la pente oriente les façades vers l\'est et l\'ouest plutôt que vers le sud : on compense par des logements traversants.');
    }
  }
  if (L.rue) {
    if (r.prospectVoie && S.voies?.some(v => v.L)) { const v = S.voies.find(v => v.L); const hF = r.prospectVoie * v.L + r.prospectVoieAjout; add('Rue', `Monter la façade sur rue à environ ${fmt(Math.min(hF, r.hauteur), 1)} m, puis reculer les étages supérieurs.`, `Parce que la façade d'en face est à ${fmt(v.L, 1)} m et que la règle de prospect limite la hauteur en fonction de cette distance.`, r.prospectVoieSource || 'Règlement'); }
    else if (r.reculVoie <= 1) add('Rue', 'Construire la façade principale à l\'alignement de la rue, jardins à l\'arrière.', 'Parce que le règlement le demande et que cela protège le cœur de parcelle du bruit et des vues.', r.reculVoieSource || 'Règlement');
    else add('Rue', `Garder les ${fmt(r.reculVoie, 1)} m de recul en jardin de devant planté, accès et stationnement visiteurs.`, 'Parce que cette bande est inconstructible de toute façon : autant qu\'elle serve.', r.reculVoieSource || 'Règlement');
    const acc = L.rueHaute || L.rue;
    add('Accès', `Entrée et accès voitures depuis la rue côté ${cote(acc.dir)}${ter?.pente >= 3 && acc !== L.rue ? ' (côté haut du terrain)' : ''}.`, ter?.pente >= 3 && acc !== L.rue ? 'Parce qu\'une rampe qui descend depuis le haut évite que l\'eau de la rue s\'engouffre dans le bâtiment, et que le terrain du bas reste libre pour les jardins.' : 'Parce que c\'est le plus long côté sur rue : un seul accès, le reste de la façade reste disponible.', 'Cadastre et BD TOPO');
  }
  if (ter?.pente >= 2) add('Jardins et eau', `Placer les jardins et la pleine terre (${r.pleineTerre || 0} % minimum) en bas du terrain, côté ${ter.sensEauTexte.replace(/^l'|^le /, '')}.`, 'Parce que c\'est là que l\'eau arrive : un sol perméable l\'absorbe au lieu de la renvoyer sur la voirie ou chez le voisin.', 'RGE ALTI et règlement');
  if (risqueEau.length || S.ruiss?.traverse) add('Eau', `Rez-de-chaussée surélevé de 30 à 50 cm au-dessus du terrain, sans sous-sol ni garage enterré${S.ruiss?.traverse ? ", et le couloir d'écoulement laissé en jardin" : ''}.`, `Parce que ${risqueEau.length ? `la commune a déjà connu ${risqueEau.length} inondation(s) ou coulée(s) de boue reconnue(s) en catastrophe naturelle` : "le relief amène l'eau sur le terrain"} : les dégâts viennent surtout de l'eau et de la boue qui entrent par les seuils et les rampes.`, risqueEau.length ? 'Géorisques, arrêtés CatNat' : 'RGE ALTI (IGN)');
  if (ter?.pente >= 5) { add('Niveaux', 'Suivre la pente avec des demi-niveaux, sans sous-sol côté bas.', `Parce qu'avec ${fmt(ter.denivele, 1)} m de dénivelé, un plateau unique demanderait beaucoup de terrassement et un mur de soutènement.`, 'RGE ALTI'); eviter.push({ erreur: 'Un parking enterré sur toute l\'emprise', pourquoi: 'Il coupe l\'écoulement de l\'eau et coûte cher en soutènement sur un terrain en pente.' }); }
  if (L.mitoyens.length && r.reculLimites <= 0.5) add('Voisins', `S'adosser au pignon voisin côté ${cote(L.mitoyens[0].dir)}.`, 'Parce que le règlement autorise l\'implantation sur limite et que cela libère de l\'espace de l\'autre côté.', r.reculLimitesSource || 'Règlement');
  else if (r.reculLimites > 0) add('Voisins', `Garder ${fmt(r.reculLimites, 1)} m vers les voisins et tourner les pièces de vie vers ${L.rue ? 'la rue ou' : ''} le jardin.`, 'Parce que les vues directes sur les limites provoquent des recours de voisinage.', r.reculLimitesSource || 'Règlement');
  if (ac1 || (pat && pat.dist <= 60)) add('Patrimoine', 'Volumes simples, toiture et hauteur de corniche calées sur les maisons voisines, matériaux de la rue.', `Parce que ${ac1 ? "l'ABF donnera un avis conforme" : `${pat.nom || 'l\'élément remarquable'} est visible depuis la rue`} : un projet qui s'inscrit dans la rue passe plus facilement.`, ac1 ? 'Servitude AC1' : 'PLU, L151-19');
  if (S.cimetieres?.[0] && r.reculCimetiere) add('Cimetière', `Mettre jardins et stationnement côté cimetière, dans la bande de ${fmt(r.reculCimetiere)} m.`, 'Parce que cette bande est inconstructible et qu\'elle éloigne naturellement les fenêtres.', r.reculCimetiereSource || 'Règlement');
  if (ex?.sdp >= 40 && reco && S.aCote && S.aCote.sdp < 60 && ex.sdp <= reco.sdp) add('Existant', `Choisir : démolir pour construire environ ${fmt(reco.sdp)} m² neufs, ou garder le bâtiment existant (${fmt(ex.sdp)} m²) et l'agrandir.`, `Parce qu'on ne peut pas faire les deux : le PLU impose environ ${fmt(S.aCote.gap, 1)} m entre deux bâtiments, et il ne reste pas cette place à côté de l'existant.`, 'Règlement et calcul');
  else if (ex?.sdp >= 40 && reco) add('Existant', ex.sdp > reco.sdp ? 'Conserver le bâtiment, le réhabiliter, et étudier une surélévation ou une extension.' : `Démolir et reconstruire : environ ${fmt(reco.sdp - ex.sdp)} m² de plus.`, ex.sdp > reco.sdp ? `Parce que l'existant (${fmt(ex.sdp)} m²) dépasse ce que les règles actuelles permettent de reconstruire (${fmt(reco.sdp)} m²).` : 'Parce que la surface gagnée justifie le coût de démolition, sous réserve des locataires en place.', 'BD TOPO et calcul');
  const b = S.bilan;
  if (b && reco) add('Programme', `Environ ${b.nbLog} logements de ${fmt(b.P.tailleLogement)} m² en moyenne, ${b.places} places de stationnement${ter?.pente >= 5 || S.risques?.rga?.codeExposition === '3' ? ' en surface ou semi-enterrées' : ''}${r.logementSocial ? `, dont ${r.logementSocial} % de logements sociaux` : ''}.`, `Parce que ${fmt(reco.sdp)} m² de plancher donnent environ ${fmt(b.shab)} m² habitables.`, 'Calcul et règlement');
  if (S.risques?.rga?.codeExposition === '3') eviter.push({ erreur: 'Des fondations superficielles classiques', pourquoi: 'Les argiles sont fortement exposées au retrait-gonflement : étude G1 puis fondations adaptées.' });
  if (N?.wEau && N.wEau >= 0.2) eviter.push({ erreur: 'Une barre en travers de la pente', pourquoi: 'Elle fait barrage à l\'eau : inondation des rez-de-chaussée et litiges avec le voisin du bas.' });

  const idx = reco ? S.picks.findIndex(p => p === reco || ((reco.cle ? p.cle === reco.cle : p.cle !== 'maisons') && p.orientation === reco.orientation)) : -1;
  const phrase = reco ? `${pa ? `Sur la base du permis accordé (${fmt(pa.surfHab)} m²) : ` : ''}${reco.cle === 'maisons' ? (reco.nbBlocs > 1 ? `${reco.nbBlocs} maisons` : 'Une maison') : reco.nbBlocs > 1 ? `${reco.nbBlocs} bâtiments` : 'Un bâtiment'} d'axe ${axeTexte(reco.axeAz)}${ter?.pente >= 2 ? ', dans le sens de la pente' : ''}, ${L.rue ? (['cc', 'rnu'].includes(r.origine) ? 'implantation libre par rapport à la rue (RNU)' : r.reculVoie <= 1 ? 'à l\'alignement sur rue' : `en retrait de ${fmt(r.reculVoie, 1)} m de la rue`) : ''}${ter?.pente >= 2 ? `, jardins en bas vers ${ter.sensEauTexte}` : ''} : environ ${fmt(reco.sdp)} m² de plancher sur ${reco.niveaux} niveau${reco.niveaux > 1 ? 'x' : ''}.` : 'Aucune implantation neuve ne tient avec les règles retenues : voir l\'existant et les points bloquants.';
  return { source: 'regles', phrase_cle: phrase, lecture: lec, decisions: D, arbitrages: arb, a_eviter: eviter, reco, recoIdx: idx, pourquoi_scenario: rural ? `Des maisons s'insèrent dans le tissu voisin, ce que demande le RNU (R111-27 et R111-28). Un volume compact donnerait plus de surface (${fmt(N?.max || 0)} m²) mais risquerait un refus pour défaut d'insertion.` : reco ? `Meilleur compromis entre surface (${fmt(reco.sdp)} m², soit ${fmt(100 * reco.sdp / N.max)} % du maximum)${N.wEau ? ', écoulement de l\'eau' : ''}, soleil${N.urbain ? ' et alignement sur la rue' : ''}.` : '' };
}

// ---------- Version Claude ----------
const SCHEMA = {
  type: 'object', additionalProperties: false,
  required: ['phrase_cle', 'lecture', 'decisions', 'arbitrages', 'a_eviter', 'scenario_recommande', 'pourquoi_scenario'],
  properties: {
    phrase_cle: { type: 'string' },
    lecture: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['observation', 'consequence', 'source'], properties: { observation: { type: 'string' }, consequence: { type: 'string' }, source: { type: 'string' } } } },
    decisions: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['theme', 'decision', 'parce_que', 'source'], properties: { theme: { type: 'string' }, decision: { type: 'string' }, parce_que: { type: 'string' }, source: { type: 'string' } } } },
    arbitrages: { type: 'array', items: { type: 'string' } },
    a_eviter: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['erreur', 'pourquoi'], properties: { erreur: { type: 'string' }, pourquoi: { type: 'string' } } } },
    scenario_recommande: { type: 'integer' },
    pourquoi_scenario: { type: 'string' },
  },
};
export async function partiIA(apiKey, dossier, local, picks) {
  const system = `Tu es un architecte-urbaniste qui fait une étude de capacité, comme on la présente à un propriétaire ou à un promoteur. On te donne un dossier déjà collecté sur une parcelle (règles du PLU avec leurs sources, relief et sens de l'eau, rue, voisins, patrimoine, bâti existant, permis, scénarios d'implantation calculés) et une première proposition faite par des règles simples.
Ton travail n'est pas de répéter les données mais de RAISONNER : croiser les contraintes (ruissellement et pente, reculs et prospect, voisins, patrimoine, soleil, bruit, existant) pour en déduire où et comment implanter les logements, dans quel sens les orienter, où mettre jardins, accès et stationnement, et dire pourquoi. Quand deux contraintes s'opposent (par exemple laisser passer l'eau contre exposer au sud), tranche et explique l'arbitrage.
Règles : n'invente aucune donnée, appuie chaque observation et chaque décision sur un élément du dossier et cite-le dans source (article et page du règlement quand le dossier les donne). Corrige la proposition par règles si elle est fausse ou maladroite. scenario_recommande est l'indice (à partir de 0) dans la liste scenarios ; garde -1 si aucun ne convient. lecture : 3 à 7 observations, chacune avec sa conséquence pour le projet. decisions : 4 à 9, thèmes courts (Orientation, Rue, Accès, Jardins et eau, Niveaux, Voisins, Patrimoine, Existant, Programme…). phrase_cle : une phrase qui résume le parti, comme sous un croquis. Français simple, phrases courtes, pas de jargon.`;
  const user = JSON.stringify({ dossier, scenarios: picks.map((p, i) => ({ indice: i, nom: p.label, axe: axeTexte(p.axeAz), sdp_m2: Math.round(p.sdp), emprise_m2: Math.round(p.emprise), niveaux: p.niveaux, batiments: p.nbBlocs, terrassement_m3: p.terrassement, angle_avec_ecoulement_deg: p.barrageEau, gradins: p.gradins })), proposition_par_regles: { ...local, reco: undefined } });
  const j = await askClaude(apiKey, { system, user, schema: SCHEMA, effort: 'high' });
  const i = Number.isInteger(j.scenario_recommande) && j.scenario_recommande >= 0 && j.scenario_recommande < picks.length ? j.scenario_recommande : local.recoIdx;
  return { ...j, source: 'claude', recoIdx: i, reco: picks[i] || local.reco };
}
