// Agents d'analyse : chaque domaine produit des constats (gravité, source, parade),
// puis un orchestrateur croise les constats entre domaines. Sans clé, tout est déterministe.
// Avec une clé Claude, un orchestrateur IA rédige la synthèse et les conseils, et un juge vérifie les sources.
import { askClaude } from './rules.js?v=1796191244';

const G = { bloquant: 0, majeur: 1, mineur: 2, info: 3 };
const fmt = (n, d = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 });

export function analyse(ctx) {
  const out = [];
  const add = (domaine, gravite, titre, detail, source, parade = '') => out.push({ domaine, gravite, titre, detail, source, parade });
  const { zone, gpu, rules, risques, eau, ter, scen, parcelArea } = ctx;
  const z = zone?.properties || {};

  // --- Agent règlement ---
  if (!gpu.docs.length) add('Règlement', gpu.rnu ? 'info' : 'majeur', gpu.rnu ? 'Commune au RNU' : "Pas de document d'urbanisme publié",
    gpu.rnu ? "Pas de PLU : ce sont les règles nationales qui s'appliquent, avec une constructibilité limitée aux parties déjà urbanisées." : "Aucun PLU trouvé sur le Géoportail de l'Urbanisme : il faut le demander en mairie avant de conclure.",
    "Géoportail de l'Urbanisme");
  if (z.typezone === 'A' || z.typezone === 'N') add('Règlement', 'bloquant', `Zone ${z.libelle} : ${z.typezone === 'A' ? 'agricole' : 'naturelle'}`, "Les constructions nouvelles y sont en principe interdites, sauf exceptions très encadrées.", `PLU, zone ${z.libelle}`, "Vérifier les secteurs de taille et de capacité limitées (STECAL) ou une évolution du PLU.");
  if (z.typezone === 'AUs') add('Règlement', 'bloquant', 'Zone à urbaniser stricte', "Elle ne s'ouvre qu'après une modification ou une révision du PLU.", `PLU, zone ${z.libelle}`, "Se renseigner sur le calendrier d'ouverture à l'urbanisation auprès de la collectivité.");
  if (z.typezone === 'AUc') add('Règlement', 'mineur', 'Zone à urbaniser ouverte', "Constructible, souvent sous condition d'une opération d'ensemble et du respect de l'OAP.", `PLU, zone ${z.libelle}`, "Lire l'OAP du secteur avant de dessiner le plan masse.");
  if (rules.origine === 'defaut') add('Règlement', 'majeur', 'Règles chiffrées non lues', "Hauteur, emprise et reculs sont des valeurs par défaut : le volume calculé est indicatif.", 'Prototype', "Lancer la lecture du règlement (onglet Règles) ou saisir les valeurs à la main.");
  for (const n of rules.notes || []) add('Règlement', 'mineur', 'Point du règlement', n, 'Règlement de zone');
  const ebc = gpu.prescriptions.filter(p => /bois|EBC|espace boisé/i.test(`${p.properties.libelle} ${p.properties.txt}`) || p.properties.typepsc === '01');
  if (ebc.length) add('Règlement', 'majeur', 'Espace boisé classé sur la parcelle', "Aucune construction ni défrichement possible dans son périmètre ; il est retiré de la surface constructible.", 'PLU, prescription EBC', "Implanter le bâti hors du périmètre boisé ; il compte souvent dans la pleine terre.");
  const er = gpu.prescriptions.filter(p => /emplacement réservé/i.test(`${p.properties.libelle} ${p.properties.txt}`) || p.properties.typepsc === '05');
  if (er.length) add('Règlement', 'majeur', 'Emplacement réservé', "Une partie du terrain est réservée pour un équipement ou une voie : la collectivité peut l'acquérir.", 'PLU, emplacement réservé', "Retirer l'emprise réservée du projet ou utiliser le droit de délaissement.");
  const oap = gpu.prescriptions.filter(p => /OAP|orientation/i.test(`${p.properties.libelle} ${p.properties.txt}`));
  if (oap.length) add('Règlement', 'mineur', "Périmètre d'OAP", "Le projet doit être compatible avec les orientations d'aménagement du secteur (accès, densité, espaces verts).", 'PLU, OAP', "Lire l'OAP : elle impose souvent l'implantation ou les accès.");

  // --- Agent servitudes et patrimoine ---
  const types = new Set(gpu.sup.map(s => (s.properties.suptype || '').toUpperCase()));
  const sup = t => gpu.sup.filter(s => (s.properties.suptype || '').toUpperCase() === t);
  if (types.has('AC1')) add('Patrimoine', 'majeur', `Abords de monument historique : ${[...new Set(sup('AC1').map(s => s.properties.nomsuplitt))].slice(0, 3).join(', ')}`,
    "Avis de l'Architecte des Bâtiments de France obligatoire : façades, matériaux et hauteurs peuvent être imposés, et le délai d'instruction est allongé.", 'Servitude AC1, Géoportail de l\'Urbanisme',
    "Consulter l'ABF en amont, sur esquisse, avant de figer le projet.");
  if (types.has('AC2') || types.has('AC4')) add('Patrimoine', 'majeur', 'Site classé, inscrit ou site patrimonial remarquable', "Contraintes architecturales fortes, avis de l'ABF ou autorisation spéciale.", 'Servitude AC2/AC4', "Prévoir un architecte habitué au secteur et une concertation amont.");
  if (types.has('T5')) add('Servitudes', 'majeur', "Plan d'exposition au bruit d'un aérodrome", "La construction de logements peut être interdite ou limitée selon la zone du PEB, avec isolation renforcée.", 'Servitude T5', "Vérifier la zone (A, B, C ou D) du PEB et privilégier d'autres destinations si besoin.");
  if (types.has('PM1')) add('Risques', 'majeur', 'Plan de prévention des risques', "Un PPR s'applique : selon la zone (rouge ou bleue), la construction est interdite ou soumise à prescriptions.", 'Servitude PM1', "Lire le règlement du PPR et situer la parcelle sur son zonage.");
  if (types.has('I4')) add('Servitudes', 'mineur', 'Ligne électrique', "Distances de sécurité à respecter près des conducteurs.", 'Servitude I4', "Implanter le bâti en dehors du couloir de la ligne.");
  if (types.has('EL7')) add('Servitudes', 'mineur', "Servitude d'alignement", "Une partie du terrain peut être frappée d'alignement le long de la voie.", 'Servitude EL7', "Vérifier le plan d'alignement avant de fixer la façade sur rue.");

  // --- Agent eau ---
  const proches = (eau || []).map(e => ({ ...e, dist: e.dist })).filter(e => e.dist != null).sort((a, b) => a.dist - b.dist);
  const c = proches[0];
  if (c && c.dist <= 50) add('Eau', c.dist <= rules.reculCoursEau ? 'majeur' : 'mineur', `Cours d'eau à ${c.dist} m : ${c.nom}`,
    `Le règlement retenu impose ${rules.reculCoursEau} m de recul aux berges. ${c.permanent ? 'Écoulement permanent.' : 'Écoulement intermittent : il peut être sec une partie de l\'année et déborder en orage.'}`,
    'BD TOPO, tronçons hydrographiques', "Garder une bande libre le long du cours d'eau et éviter les sous-sols de ce côté.");
  if ((risques.azi || []).length) add('Eau', 'majeur', `Zone inondable connue : ${risques.azi.map(a => a.nom).join(', ')}`, "Un atlas des zones inondables couvre ce secteur : plancher bas surélevé et pas de sous-sol habitable à prévoir.", 'Géorisques, atlas des zones inondables', "Situer précisément la parcelle sur la carte de l'aléa et caler le rez-de-chaussée au-dessus des plus hautes eaux.");

  // --- Agent relief ---
  if (ter) {
    if (ter.pente >= 10) add('Relief', 'majeur', `Terrain en pente : ${fmt(ter.pente, 1)} %`, `${fmt(ter.denivele, 1)} m de dénivelé sur la parcelle, l'eau s'écoule vers ${ter.sensEauTexte}.`, 'RGE ALTI (IGN)', "Implanter les bâtiments parallèles aux courbes de niveau et utiliser la pente pour un parking semi-enterré côté aval.");
    else if (ter.pente >= 4) add('Relief', 'mineur', `Pente modérée : ${fmt(ter.pente, 1)} %`, `${fmt(ter.denivele, 1)} m de dénivelé, l'eau s'écoule vers ${ter.sensEauTexte}.`, 'RGE ALTI (IGN)', "Prévoir la gestion des eaux pluviales à la parcelle côté aval.");
    else add('Relief', 'info', `Terrain plat : ${fmt(ter.pente, 1)} %`, `${fmt(ter.denivele, 1)} m de dénivelé seulement.`, 'RGE ALTI (IGN)');
  }

  // --- Agent risques et sols ---
  const rga = risques.rga?.codeExposition;
  if (rga === '3') add('Risques', 'majeur', 'Argiles : exposition forte', "Retrait-gonflement des argiles : étude géotechnique obligatoire à la vente du terrain et fondations adaptées.", 'Géorisques, RGA', "Commander une étude G1 tôt et budgéter des fondations plus profondes.");
  else if (rga === '2') add('Risques', 'mineur', 'Argiles : exposition moyenne', "Étude géotechnique obligatoire à la vente du terrain, fondations à adapter.", 'Géorisques, RGA', "Commander une étude G1 avant l'offre.");
  if ((risques.cavites || []).length) add('Risques', 'majeur', `${risques.cavites.length} cavité(s) souterraine(s) à moins de 500 m`, "Carrières, caves ou effondrements possibles : sondages à prévoir.", 'Géorisques, cavités', "Faire réaliser des sondages avant de fixer l'implantation.");
  if (/[45]/.test(risques.sismicite || '')) add('Risques', 'mineur', `Sismicité ${risques.sismicite}`, "Règles parasismiques renforcées pour la structure.", 'Géorisques, zonage sismique');

  // --- Orchestrateur : croisements entre domaines ---
  const best = scen?.[0];
  if (ter && ter.pente >= 5 && scen?.length) {
    const s = scen.find(x => x.cle === 'eau'), t = scen.find(x => x.cle === 'terrassement');
    if (best && best.barrageEau != null && best.barrageEau > 50) {
      const alt = s || t;
      add('Croisement', 'majeur', "L'implantation la plus dense fait barrage à l'eau",
        `Avec des bâtiments orientés à ${best.orientation}°, leur long côté coupe l'écoulement (${best.barrageEau}° d'écart avec le sens de la pente). Ruissellement à gérer en amont et risque sur les sous-sols.`,
        'Relief IGN + moteur d\'implantation',
        alt ? `Tourner les bâtiments (scénario « ${alt.label} ») : ${fmt(alt.sdp)} m² de plancher au lieu de ${fmt(best.sdp)} m², soit ${Math.round(100 * alt.sdp / best.sdp)} %, et l'eau passe entre les bâtiments.` : "Laisser un couloir d'écoulement entre les bâtiments, dans le sens de la pente.");
    }
    if (t && best && t.terrassement < best.terrassement * 0.75) add('Croisement', 'mineur', 'Terrassement réductible',
      `Environ ${fmt(best.terrassement)} m³ de terre à déplacer avec l'implantation la plus dense, ${fmt(t.terrassement)} m³ avec une autre orientation.`,
      'Relief IGN + moteur d\'implantation', `Scénario « ${t.label} » : ${Math.round(100 * t.sdp / best.sdp)} % de la surface pour ${Math.round(100 - 100 * t.terrassement / best.terrassement)} % de terrassement en moins.`);
  }
  if (((risques.azi || []).length || (c && c.dist <= 30)) && rules.stationnement > 0) add('Croisement', 'majeur', 'Eau et parking enterré',
    "Zone inondable ou cours d'eau proche : un parking en sous-sol risque d'être interdit ou très coûteux (cuvelage, pompes).", 'Croisement eau + règlement',
    "Prévoir le stationnement en rez-de-chaussée ou semi-enterré, et le compter dans l'emprise.");
  if (best && rules.ces > 0) {
    const ratio = best.emprise / (parcelArea * rules.ces / 100);
    if (ratio < 0.6) add('Croisement', 'mineur', "L'emprise autorisée n'est pas atteinte", `Les reculs et la forme de la parcelle ne permettent d'utiliser que ${Math.round(ratio * 100)} % de l'emprise au sol autorisée.`, 'Moteur d\'implantation', "Vérifier si le règlement autorise une implantation sur limite séparative, ce qui libère de la surface.");
  }
  if (!best && parcelArea) {
    const larg = ctx.perimetre ? 2 * parcelArea / ctx.perimetre : null;
    const besoin = 2 * (rules.reculLimites || 0) + 6;
    add('Implantation', 'bloquant', 'Aucun bâtiment ne tient dans la parcelle avec ces règles',
      `${larg ? `La parcelle est étroite (largeur moyenne d'environ ${fmt(larg)} m) : ` : ''}une fois retirés les reculs de ${rules.reculVoie} m sur rue et ${rules.reculLimites} m sur les limites${rules.reculLimites ? `, il faut au moins ${besoin} m de large pour loger un bâtiment de 6 m` : ''}.`,
      'Moteur d\'implantation, règles retenues',
      "Vérifier dans le règlement si l'implantation sur limite séparative est permise (recul 0), ou envisager un regroupement avec la parcelle voisine.");
  }
  if (best) add('Synthèse', 'info', `Jusqu'à environ ${fmt(best.sdp)} m² de surface de plancher`, `${best.nbBlocs} bâtiment(s), ${best.niveaux} niveaux (R+${best.niveaux - 1}), ${fmt(best.emprise)} m² d'emprise au sol, ${Math.round(best.gap)} m entre bâtiments.`, 'Moteur d\'implantation, règles retenues');

  return out.sort((a, b) => G[a.gravite] - G[b.gravite]);
}

// ---------- Bilan promoteur (compte à rebours) ----------
export const DEFAULT_BILAN = {
  prixNeufM2: null, coutTravauxM2: 1900, shabRatio: 0.88, tailleLogement: 60,
  coutPlaceSousSol: 25000, partSousSol: 1, honorairesTech: 10, honorairesMOA: 5, commercialisation: 4, financier: 2,
  valeurTA: 892, tauxTA: 5, marge: 8, fraisAcquisition: 7.5,
};

export function bilan(sdp, rules, prixDVF, idf, p = {}) {
  const P = { ...DEFAULT_BILAN, valeurTA: idf ? 1011 : 892, ...p };
  const prixNeuf = P.prixNeufM2 || (prixDVF?.appartementsNeufs?.median) || (prixDVF?.appartements?.median ? Math.round(prixDVF.appartements.median * 1.2) : null);
  if (!sdp || !prixNeuf) return null;
  const shab = sdp * P.shabRatio, nbLog = Math.max(1, Math.round(shab / P.tailleLogement));
  const caTTC = shab * prixNeuf, caHT = caTTC / 1.2;
  const places = Math.ceil(nbLog * (rules.stationnement || 0));
  const travaux = sdp * P.coutTravauxM2 + places * P.partSousSol * P.coutPlaceSousSol;
  const honoTech = travaux * P.honorairesTech / 100;
  const ta = sdp * P.valeurTA * (P.tauxTA + 2.5) / 100; // part communale + départementale (2,5 %)
  const moa = caHT * P.honorairesMOA / 100, com = caHT * P.commercialisation / 100, fin = caHT * P.financier / 100;
  const marge = caHT * P.marge / 100;
  const charge = caHT - marge - travaux - honoTech - ta - moa - com - fin;
  const prixTerrain = charge / (1 + P.fraisAcquisition / 100);
  return {
    P, prixNeuf, shab, nbLog, places, caTTC, caHT, travaux, honoTech, ta, moa, com, fin, marge, charge, prixTerrain,
    prixSource: P.prixNeufM2 ? 'saisi' : prixDVF?.appartementsNeufs ? `médiane DVF des ventes en VEFA (${prixDVF.appartementsNeufs.n} ventes)` : `médiane DVF de l'ancien + 20 % (${prixDVF.appartements.n} ventes)`,
  };
}

// ---------- Orchestrateur IA et juge ----------
const SYNTH = {
  type: 'object', additionalProperties: false, required: ['verdict', 'synthese', 'points_forts', 'points_faibles', 'conseils', 'verifications'],
  properties: {
    verdict: { type: 'string', enum: ['favorable', 'favorable sous conditions', 'difficile', 'défavorable'] },
    synthese: { type: 'string' },
    points_forts: { type: 'array', items: { type: 'string' } },
    points_faibles: { type: 'array', items: { type: 'string' } },
    conseils: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['conseil', 'pourquoi', 'source'], properties: { conseil: { type: 'string' }, pourquoi: { type: 'string' }, source: { type: 'string' } } } },
    verifications: { type: 'array', items: { type: 'string' } },
  },
};

export async function aiSynthese(apiKey, dossier) {
  const system = "Tu es un expert en faisabilité immobilière (urbaniste et monteur d'opérations). On te donne un dossier déjà collecté sur une parcelle : règles du PLU avec leurs sources, contraintes, relief, cours d'eau, scénarios d'implantation calculés et bilan promoteur. Ta valeur ajoutée : relier les constats entre eux et transformer chaque point négatif en piste de solution concrète (orientation, implantation, programme, démarche). N'invente aucune donnée : appuie chaque conseil sur un élément du dossier et cite-le dans source. Tu joues aussi le rôle de juge : dans verifications, liste ce qui reste à confirmer (valeurs par défaut, données manquantes, contradictions). Phrases courtes, en français, sans jargon inutile. synthese : 3 à 5 phrases qui commencent par la réponse (combien on peut construire et à quelles conditions).";
  return askClaude(apiKey, { system, user: JSON.stringify(dossier), schema: SYNTH, effort: 'high' });
}

// Synthèse sans IA, à partir des constats
export function localSynthese(constats, best, bil) {
  const bloq = constats.filter(c => c.gravite === 'bloquant'), maj = constats.filter(c => c.gravite === 'majeur');
  const verdict = bloq.length ? 'défavorable' : maj.length >= 3 ? 'difficile' : maj.length ? 'favorable sous conditions' : 'favorable';
  const phr = [];
  if (bloq.length) phr.push(`Point bloquant : ${bloq[0].titre.toLowerCase()}.`);
  if (best && !bloq.length) phr.push(`On peut viser environ ${fmt(best.sdp)} m² de surface de plancher sur ${best.niveaux} niveaux.`);
  else if (best) phr.push(`Si ce point était levé, la géométrie permettrait environ ${fmt(best.sdp)} m² de surface de plancher.`);
  if (maj.length) phr.push(`${maj.length} point(s) majeur(s) à traiter, dont : ${maj.slice(0, 2).map(m => m.titre.toLowerCase()).join(' ; ')}.`);
  if (bil?.prixTerrain > 0) phr.push(`Le bilan indicatif supporte un prix de terrain d'environ ${fmt(bil.prixTerrain / 1000)} k€.`);
  return {
    verdict, synthese: phr.join(' '),
    points_forts: constats.filter(c => c.gravite === 'info').map(c => c.titre),
    points_faibles: [...bloq, ...maj].map(c => c.titre),
    conseils: constats.filter(c => c.parade).map(c => ({ conseil: c.parade, pourquoi: c.titre, source: c.source })),
    verifications: constats.filter(c => /défaut|non lues/i.test(c.detail + c.titre)).map(c => c.titre),
  };
}
