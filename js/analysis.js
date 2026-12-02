// Agents d'analyse : chaque domaine produit des constats (gravité, source, parade),
// puis un orchestrateur croise les constats entre domaines. Sans clé, tout est déterministe.
// Avec une clé Claude, un orchestrateur IA rédige la synthèse et les conseils, et un juge vérifie les sources.
import { askClaude } from './rules.js?v=1796201078';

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
  if (gpu.cc) {
    const zc = (gpu.secteurs || []).filter(f => f.properties.typesect === '01');
    add('Règlement', z.typesect === '01' ? 'info' : 'bloquant', `Carte communale : ${z.typesect === '01' ? 'secteur constructible' : z.libelle ? `secteur ${z.libelle} (non constructible)` : 'secteur non trouvé'}`,
      `La commune a une carte communale${gpu.docs[0]?.name ? ` (${gpu.docs[0].name})` : ''} : elle délimite où l'on peut construire, et les règles de construction sont celles du RNU (R111-16 à R111-28).${zc.length && gpu.secteurs.length > zc.length ? ' Une partie du terrain est hors secteur constructible.' : ''}`,
      `Géoportail de l'Urbanisme, carte communale, secteur ${z.libelle || '?'}`, z.typesect === '01' ? '' : "Les constructions nouvelles sont interdites hors secteur constructible, sauf extension de l'existant et équipements.");
  }
  if (!gpu.cc && (z.typezone === 'A' || z.typezone === 'N')) add('Règlement', 'bloquant', `Zone ${z.libelle} : ${z.typezone === 'A' ? 'agricole' : 'naturelle'}`, "Les constructions nouvelles y sont en principe interdites, sauf exceptions très encadrées.", `PLU, zone ${z.libelle}`, "Vérifier les secteurs de taille et de capacité limitées (STECAL) ou une évolution du PLU.");
  if (z.typezone === 'AUs') add('Règlement', 'bloquant', 'Zone à urbaniser stricte', "Elle ne s'ouvre qu'après une modification ou une révision du PLU.", `PLU, zone ${z.libelle}`, "Se renseigner sur le calendrier d'ouverture à l'urbanisation auprès de la collectivité.");
  if (z.typezone === 'AUc') add('Règlement', 'mineur', 'Zone à urbaniser ouverte', "Constructible, souvent sous condition d'une opération d'ensemble et du respect de l'OAP.", `PLU, zone ${z.libelle}`, "Lire l'OAP du secteur avant de dessiner le plan masse.");
  if (rules.origine === 'defaut') add('Règlement', 'majeur', 'Règles chiffrées non lues', "Hauteur, emprise et reculs sont des valeurs par défaut : le volume calculé est indicatif.", 'Prototype', "Lancer la lecture du règlement (onglet Règles) ou saisir les valeurs à la main.");
  for (const n of rules.notes || []) add('Règlement', 'mineur', rules.origine === 'cc' || rules.origine === 'rnu' ? 'Règle nationale (RNU)' : 'Point du règlement', n, rules.origine === 'cc' || rules.origine === 'rnu' ? "Code de l'urbanisme, RNU" : 'Règlement de zone');
  const ebc = gpu.prescriptions.filter(p => /bois|EBC|espace boisé/i.test(`${p.properties.libelle} ${p.properties.txt}`) || p.properties.typepsc === '01');
  if (ebc.length) add('Règlement', 'majeur', 'Espace boisé classé sur la parcelle', "Aucune construction ni défrichement possible dans son périmètre ; il est retiré de la surface constructible.", 'PLU, prescription EBC', "Implanter le bâti hors du périmètre boisé ; il compte souvent dans la pleine terre.");
  const papag = ctx.papag || [];
  const er = gpu.prescriptions.filter(p => !papag.includes(p) && (/emplacement réservé/i.test(`${p.properties.libelle} ${p.properties.txt}`) || p.properties.typepsc === '05'));
  if (papag.length) {
    // L151-41 5° : gel de 5 ans au plus. On cherche la date de départ dans le règlement.
    const MOIS = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'];
    const txt = (ctx.texteReglement || '').replace(/\s+/g, ' ');
    const m = /(\d+)\s?ans?[^.]{0,80}?(?:compter|partir)[^.]{0,80}?(\d{1,2})(?:er)?\s(janvier|février|fevrier|mars|avril|mai|juin|juillet|août|aout|septembre|octobre|novembre|décembre|decembre)\s(\d{4})/i.exec(txt);
    const lim = /dans la limite de (\d+)\s?m/i.exec(txt);
    let fin = null;
    if (m) { const mo = MOIS.findIndex(x => x.normalize('NFD').replace(/[\u0300-\u036f]/g, '') === m[3].toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')); fin = new Date(+m[4] + (+m[1] || 5), mo, +m[2]); }
    const expire = fin && fin < new Date();
    const finTxt = fin && fin.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
    add('Règlement', expire ? 'majeur' : 'bloquant', expire ? "Périmètre d'attente de projet, a priori expiré" : "Périmètre d'attente de projet (constructibilité gelée)",
      `Le terrain est dans un périmètre de constructibilité limitée (article L.151-41 5° du code de l'urbanisme) : pendant ${m ? m[1] : '5'} ans au plus, seules l'adaptation de l'existant et de petites extensions${lim ? ` (${lim[1]} m² de plancher au total)` : ''} sont admises. ${fin ? (expire ? `Le règlement fait courir ce gel jusqu'au ${finTxt} : il est donc échu, et les règles normales de la zone devraient s'appliquer.` : `Le gel court jusqu'au ${finTxt}.`) : "La date de fin n'a pas été trouvée dans le règlement."} Le périmètre figure pourtant toujours sur le plan publié.`,
      'PLU, prescription 05-07 (L.151-41 5°)' + (m ? ', règlement de zone' : ''),
      expire ? "Faire confirmer par la mairie que le gel est levé (certificat d'urbanisme), et lire l'OAP du secteur qui fixe le projet attendu." : "Attendre la levée du gel, ou se rapprocher de la commune : elle peut acquérir le terrain (droit de délaissement).");
  }
  if (er.length) add('Règlement', 'majeur', 'Emplacement réservé', "Une partie du terrain est réservée pour un équipement ou une voie : la collectivité peut l'acquérir.", 'PLU, emplacement réservé', "Retirer l'emprise réservée du projet ou utiliser le droit de délaissement.");
  const oap = gpu.prescriptions.filter(p => /OAP|orientation/i.test(`${p.properties.libelle} ${p.properties.txt}`));
  if (oap.length) add('Règlement', 'mineur', "Périmètre d'OAP", "Le projet doit être compatible avec les orientations d'aménagement du secteur (accès, densité, espaces verts).", 'PLU, OAP', "Lire l'OAP : elle impose souvent l'implantation ou les accès.");

  // Prescriptions graphiques : tout ce que le plan place sur la parcelle
  const libP = p => `${p.properties.libelle || ''} ${p.properties.txt || ''}`;
  const remarq = gpu.prescriptions.filter(p => /patrimoin|remarquable|L\.?\s?151-1[89]|L\.?\s?123-1-5|à protéger|protégé|façade|bâti.*intérêt/i.test(libP(p)) || p.properties.typepsc === '07');
  if (remarq.length) add('Patrimoine', 'majeur', `Élément remarquable protégé par le PLU : ${[...new Set(remarq.map(p => p.properties.libelle))].join(', ')}`,
    "Le PLU protège un bâtiment, une façade, un mur, un arbre ou un ensemble paysager sur le terrain : démolition et transformation sont encadrées, souvent soumises à permis de démolir.",
    'PLU, prescription graphique (L.151-19 ou L.151-23)', "Repérer précisément l'élément sur le plan de zonage et bâtir le projet autour, ou démontrer son absence d'intérêt avant toute démolition.");
  const linImpl = gpu.prescriptions.filter(p => /recul|marge|alignement|implantation|polygone d.implantation|bande/i.test(libP(p)) && !remarq.includes(p) && !papag.includes(p));
  if (linImpl.length) add('Règlement', 'majeur', `Règle d'implantation dessinée sur le plan : ${[...new Set(linImpl.map(p => p.properties.libelle))].join(', ')}`,
    "Le plan de zonage fixe ici une marge de recul, un alignement ou un polygone d'implantation qui s'impose en plus du règlement écrit.", 'PLU, prescription graphique',
    "Reporter la ligne du plan sur le relevé de géomètre avant d'esquisser.");
  const autres = gpu.prescriptions.filter(p => !remarq.includes(p) && !linImpl.includes(p) && !papag.includes(p) && !er.includes(p) && !ebc.includes(p) && !/OAP|orientation/i.test(libP(p)));
  for (const p of autres) add('Règlement', /inconstructib/i.test(libP(p)) ? 'majeur' : 'mineur', `Prescription du plan : ${p.properties.libelle || 'type ' + p.properties.typepsc}`,
    /inconstructib/i.test(libP(p)) ? "Zone où le plan interdit de construire : elle est retirée de la surface constructible." : "À lire dans le règlement : elle peut ajouter une condition sur ce terrain.", `PLU, prescription ${p.properties.typepsc || ''}`);
  for (const i of gpu.infos || []) add('Annexes', /bruit|PEB|exposition/i.test(i.properties.libelle || '') ? 'majeur' : 'mineur', `Information du PLU : ${i.properties.libelle || 'type ' + i.properties.typeinf}`,
    "Périmètre reporté en annexe du PLU (ZAC, droit de préemption, bruit, archéologie…) qui peut ajouter une procédure ou une contrainte.", `PLU, information ${i.properties.typeinf || ''}`, "Ouvrir l'annexe correspondante dans l'onglet Contraintes.");

  // Voisinage particulier : cimetière
  const cim = (ctx.cimetieres || [])[0];
  if (cim && cim.dist <= Math.max(50, (rules.reculCimetiere || 0) + 5)) add('Voisinage', rules.reculCimetiere > 0 ? 'majeur' : 'mineur', `Cimetière à ${cim.dist} m`,
    rules.reculCimetiere > 0 ? `Le règlement impose un recul de ${rules.reculCimetiere} m le long du cimetière : cette bande est retirée de la surface constructible.` : "Certains PLU imposent un recul renforcé le long d'un cimetière (8 m ou plus au lieu de 3 m), et l'ABF ou la commune peuvent être vigilants sur les vues.",
    'BD TOPO (IGN)' + (rules.reculCimetiere > 0 ? ' + règlement' : ''), rules.reculCimetiere > 0 ? "Placer jardins, stationnement ou locaux techniques dans la bande de recul." : "Chercher « cimetière » dans le règlement et saisir le recul dans l'onglet Règles s'il existe.");

  // Patrimoine protégé par le PLU chez les voisins (église, école, villa…)
  for (const x of (ctx.patrimoine || []).filter(x => x.dist <= 150).slice(0, 3)) {
    const nom = x.nom ? `${x.nom}` : (x.libelle || 'élément protégé');
    add('Voisinage', x.dist <= 30 ? 'mineur' : 'info', `${nom} à ${x.dist} m : ${(x.libelle || 'patrimoine protégé').toLowerCase()} du PLU`,
      `Le PLU protège ce bâtiment (article L.151-19). La protection porte sur lui seul : elle n'impose ni périmètre, ni recul, ni hauteur aux terrains voisins, contrairement à un monument historique. Elle pèse seulement sur l'insertion : la règle d'aspect extérieur permet de refuser un projet qui nuirait au caractère des lieux ou à une perspective sur ce bâtiment.`,
      'PLU, prescription 07 (élément bâti remarquable) + BD TOPO',
      x.dist <= 60 ? "Soigner la façade et les vues vers ce bâtiment dans le volet paysager du permis (photos d'insertion)." : '');
  }

  // Historique des autorisations
  const P = ctx.permis;
  if (P?.ici?.length) {
    const recent = P.ici[0];
    add('Historique', 'info', `${P.ici.length} autorisation(s) déjà déposée(s) sur la parcelle`, P.ici.slice(0, 3).map(x => `${x.type || ''} ${x.nature.toLowerCase()} ${x.date || ''} (${x.etat})${x.logements ? `, ${x.logements} logement(s)` : ''}`).join(' ; ') + '.', 'Sitadel (SDES)',
      recent.etat === 'autorisé' && recent.date >= String(new Date().getFullYear() - 3) ? "Un permis récent est peut-être encore valable : vérifier en mairie s'il peut être transféré ou modifié." : "Demander le dossier en mairie : il montre ce que la commune a déjà accepté sur ce terrain.");
    if (P.ici.some(x => x.etat === 'annulé')) add('Historique', 'majeur', 'Une autorisation a été annulée sur cette parcelle', "Recours ou annulation passés : signe d'un voisinage ou d'une commune vigilants.", 'Sitadel (SDES)', "Récupérer le motif de l'annulation avant de redéposer.");
  }

  // Prospect sur rue
  if (rules.prospectVoie > 0 && (ctx.voies || []).length) {
    const v = ctx.voies.filter(x => x.L != null).sort((a, b) => a.L - b.L)[0];
    if (v) { const hRue = rules.prospectVoie * v.L + (rules.prospectVoieAjout || 0);
      if (hRue < rules.hauteur) add('Implantation', 'mineur', `La rue limite la hauteur en façade : ${fmt(hRue, 1)} m`, `Façade d'en face à ${fmt(v.L, 1)} m. Avec H ≤ ${rules.prospectVoie} × L + ${rules.prospectVoieAjout || 0} m, la façade sur rue ne dépasse pas ${fmt(hRue, 1)} m ; au-dessus, les étages reculent en gradins.`, 'Règlement + BD TOPO', "Reculer l'immeuble de la rue ou prévoir des attiques en retrait pour récupérer des niveaux."); }
  }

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
  // --- Ruissellement : arrêtés CatNat, rapport à l'adresse, relief, études publiques ---
  const cn = (risques.catnat || []).filter(x => /inond|coul|boue|ruissel/i.test(x.risque));
  if (cn.length) add('Eau', cn.length >= 2 || cn.some(x => /boue/i.test(x.risque)) ? 'majeur' : 'mineur', `${cn.length} arrêté(s) de catastrophe naturelle « ${cn[0].risque.toLowerCase()} » sur la commune`,
    `Événements reconnus : ${cn.slice(0, 4).map(x => x.debut).join(', ')}${cn.length > 4 ? ' et avant' : ''}. Le ruissellement est un phénomène connu ici : il faut le localiser par rapport au terrain.`,
    'Géorisques, arrêtés CatNat (GASPAR)', "Demander en mairie l'emprise des coulées passées et caler le plancher bas au-dessus du terrain naturel, sans sous-sol.");
  const nappe = (risques.adresse || []).find(x => /nappe/i.test(x.libelle));
  if (nappe && /existant/i.test(nappe.adresse || '')) add('Eau', 'mineur', 'Remontée de nappe possible à cette adresse', "Le rapport Géorisques signale un risque de remontée de nappe : caves et sous-sols peuvent être inondés.", 'Géorisques, rapport « mes risques »', 'Éviter les sous-sols ou prévoir un cuvelage.');
  const ru = ctx.ruiss;
  if (ru?.traverse) add('Eau', 'majeur', `Un axe de ruissellement traverse le terrain (bassin amont ≈ ${String(ru.axeProche.bassin_ha).replace('.', ',')} ha)`, "Calculé sur le relief : l'eau de pluie converge vers un talweg qui passe sur le terrain.", 'RGE ALTI (IGN), calcul des écoulements', "Laisser ce passage libre (jardin, noue), implanter les bâtiments de part et d'autre et surélever les seuils.");
  else if (ru?.axeProche) add('Eau', 'mineur', `Axe de ruissellement à ${ru.axeProche.distance} m du terrain`, "Calculé sur le relief : un talweg passe tout près, l'eau peut déborder vers le terrain lors d'un orage.", 'RGE ALTI (IGN), calcul des écoulements', 'Vérifier sur place le sens des écoulements et protéger le côté exposé.');
  if (ru?.cuvetteProche) add('Eau', 'mineur', 'Point bas (cuvette) sur ou près du terrain', "L'eau peut y stagner après un orage.", 'RGE ALTI (IGN), calcul des écoulements', "Ne pas implanter de logement au point bas, y prévoir un bassin ou une noue d'infiltration.");
  for (const e of (ctx.etudes || []).slice(0, 2)) add('Eau', 'info', `Étude publique : ${e.titre}`, `${e.auteurs ? e.auteurs + ', ' : ''}${e.annee || ''}. À lire pour situer le terrain par rapport aux zones touchées.`, `HAL : ${e.url}`);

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
  // --- Bâti existant ---
  const ex = ctx.existant;
  if (ex?.emprise > 0) {
    add('Existant', 'info', `Déjà bâti : environ ${fmt(ex.sdp)} m² de plancher`, `${fmt(ex.emprise)} m² au sol, ${ex.niveauxMax} niveau(x)${ex.hauteurMax ? `, ${fmt(ex.hauteurMax, 1)} m de haut` : ''}${ex.logements ? `, ${ex.logements} logement(s)` : ''}. Estimation : emprise × niveaux × 0,85.`, 'BD TOPO (IGN), bâtiments');
    if (rules.ces > 0 && ex.emprise > parcelArea * rules.ces / 100 * 1.02) add('Existant', 'majeur', "Le bâti existant dépasse l'emprise autorisée",
      `${fmt(ex.emprise)} m² au sol aujourd'hui pour ${fmt(parcelArea * rules.ces / 100)} m² autorisés (${rules.ces} %). Une reconstruction devrait être plus petite au sol.`, 'BD TOPO + règlement (emprise)',
      "Garder le bâtiment et le réhabiliter ou le surélever : les travaux qui n'aggravent pas l'écart à la règle restent possibles. Une démolition-reconstruction perd ce droit acquis.");
    if (best && best.sdp < ex.sdp * 0.95) add('Existant', 'majeur', 'Démolir pour reconstruire ferait perdre de la surface',
      `Le meilleur scénario neuf donne environ ${fmt(best.sdp)} m² de plancher, contre environ ${fmt(ex.sdp)} m² existants.`, 'Moteur d\'implantation + BD TOPO',
      'Étudier la réhabilitation, la surélévation ou le changement de destination plutôt que la démolition.');
    else if (best) add('Existant', 'info', 'Le neuf permettrait plus que l\'existant', `Environ ${fmt(best.sdp)} m² en neuf contre ${fmt(ex.sdp)} m² aujourd'hui, soit ${fmt(best.sdp - ex.sdp)} m² de plus, démolition comprise.`, 'Moteur d\'implantation + BD TOPO', 'Chiffrer la démolition et le relogement éventuel des occupants dans le bilan.');
  }
  if (!best && parcelArea) {
    const larg = ctx.perimetre ? 2 * parcelArea / ctx.perimetre : null;
    const sr = ctx.surfReculs ?? 0, sc = ctx.surfConstructible ?? 0;
    const voies = (ctx.edges || []).filter(e => e.type === 'voie').length;
    const cause = sr < 20
      ? `${larg ? `La parcelle est petite ou étroite (${fmt(parcelArea)} m², largeur moyenne d'environ ${fmt(larg)} m)${voies > 2 ? ', avec plusieurs côtés sur rue' : ''}. ` : ''}Une fois retirés les reculs retenus (${rules.reculVoie} m sur rue, ${rules.reculLimites} m sur les limites), il ne reste que ${fmt(sr)} m² au sol.`
      : `Après les reculs il reste ${fmt(sr)} m², mais les prescriptions du plan (espace boisé, emplacement réservé, zone inconstructible ou berges) en retirent l'essentiel : il reste ${fmt(sc)} m².`;
    add('Implantation', ex?.emprise > 0 ? 'majeur' : 'bloquant', 'Aucun bâtiment neuf ne tient dans la parcelle avec ces règles',
      `${cause} Le calcul suppose le terrain libre : il ne tient pas compte du bâti existant, qui peut être conservé.`,
      'Moteur d\'implantation, règles retenues',
      sr < 20 ? "Vérifier les reculs dans l'onglet Règles (beaucoup de PLU autorisent l'implantation sur limite ou à l'alignement), ou envisager un regroupement avec la parcelle voisine." : "Vérifier sur le plan de zonage l'emprise exacte de la prescription qui couvre le terrain.");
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
export function localSynthese(constats, best, bil, ex) {
  const bloq = constats.filter(c => c.gravite === 'bloquant'), maj = constats.filter(c => c.gravite === 'majeur');
  const verdict = bloq.length ? 'défavorable' : maj.length >= 3 ? 'difficile' : maj.length ? 'favorable sous conditions' : 'favorable';
  const phr = [];
  if (bloq.length) phr.push(`Point bloquant : ${bloq[0].titre.toLowerCase()}.`);
  if (best && !bloq.length) phr.push(`On peut viser environ ${fmt(best.sdp)} m² de surface de plancher sur ${best.niveaux} niveaux.`);
  else if (best) phr.push(`Si ce point était levé, la géométrie permettrait environ ${fmt(best.sdp)} m² de surface de plancher.`);
  if (maj.length) phr.push(`${maj.length} point(s) majeur(s) à traiter, dont : ${maj.slice(0, 2).map(m => m.titre.toLowerCase()).join(' ; ')}.`);
  if (ex?.emprise > 0) phr.push(`Le terrain porte déjà environ ${fmt(ex.sdp)} m² de plancher${ex.logements ? ` (${ex.logements} logements)` : ''}.`);
  if (bil?.prixTerrain > 0) phr.push(`Le bilan indicatif supporte un prix de terrain d'environ ${fmt(bil.prixTerrain / 1000)} k€.`);
  return {
    verdict, synthese: phr.join(' '),
    points_forts: constats.filter(c => c.gravite === 'info').map(c => c.titre),
    points_faibles: [...bloq, ...maj].map(c => c.titre),
    conseils: constats.filter(c => c.parade).map(c => ({ conseil: c.parade, pourquoi: c.titre, source: c.source })),
    verifications: constats.filter(c => /défaut|non lues/i.test(c.detail + c.titre)).map(c => c.titre),
  };
}
