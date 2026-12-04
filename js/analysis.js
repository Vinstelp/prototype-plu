// Agents d'analyse : chaque domaine produit des constats (gravité, source, parade),
// puis un orchestrateur croise les constats entre domaines. Sans clé, tout est déterministe.
// Avec une clé Claude, un orchestrateur IA rédige la synthèse et les conseils, et un juge vérifie les sources.
import { askClaude, placesExigees, socialExige } from './rules.js?v=1796380397';

const G = { bloquant: 0, majeur: 1, mineur: 2, info: 3 };
const fmt = (n, d = 0) => Number(n).toLocaleString('fr-FR', { maximumFractionDigits: d, minimumFractionDigits: 0 });

export function analyse(ctx) {
  const out = [];
  const add = (domaine, gravite, titre, detail, source, parade = '', extra) => out.push({ domaine, gravite, titre, detail, source, parade, ...extra });
  const { zone, gpu, rules, risques, eau, ter, scen, parcelArea } = ctx;
  const z = zone?.properties || {};
  const nomZ = `${/^zone/i.test(z.libelle || '') ? '' : 'Zone '}${z.libelle || ''}`; // évite « Zone Zone Nl »
  const long = `${z.libelong || ''}`;
  const dep = String(ctx.dep || '');
  const dom = /^97/.test(dep);

  // --- Agent règlement ---
  const dc = gpu.docCommune;
  if (!gpu.docs.length && dc) {
    const spr = gpu.sup.some(x => /AC4/i.test(x.properties.suptype || ''));
    add('Règlement', 'majeur', `${dc.type || 'PLU'} en vigueur, mais la parcelle est hors de son zonage publié`,
      `La commune a un ${dc.type || 'document'} en vigueur sur le Géoportail (${dc.nom}${dc.publication ? `, publié le ${dc.publication}` : ''}), mais aucune de ses zones ne couvre ce terrain. ${(gpu.infos || []).some(i => /PSMV|plan de sauvegarde/i.test(i.properties.libelle || '')) ? "Le PLU signale ici un plan de sauvegarde et de mise en valeur (PSMV) : dans son périmètre, c'est lui qui remplace le PLU." : spr ? "Le terrain est dans un site patrimonial remarquable : il relève sans doute du plan de sauvegarde (PSMV) ou du plan de valorisation (PVAP), qui remplace le PLU dans ce périmètre." : "Le terrain est peut-être dans un secteur couvert par un autre document (plan de sauvegarde, ZAC) ou le zonage est incomplet."}`,
      "Géoportail de l'Urbanisme, document de la commune", spr ? "Demander le règlement du PSMV ou du PVAP en mairie ou à l'Architecte des Bâtiments de France." : "Demander en mairie quel règlement s'applique à cette parcelle.");
  }
  // Terrain à cheval sur plusieurs zones : on dit la part de chacune et laquelle est étudiée
  const zp = gpu.zonesParcelle || [];
  if (zp.length > 1) {
    const ty = t => ({ U: 'urbaine', AUc: 'à urbaniser ouverte', AUs: 'à urbaniser fermée', A: 'agricole', N: 'naturelle' })[t] || t;
    add('Règlement', zp.some(x => ['A', 'N', 'AUs'].includes(x.typezone) && x.part >= 0.1) ? 'majeur' : 'info', `Terrain à cheval sur ${zp.length} zones`,
      `${zp.map(x => `${x.libelle} (${ty(x.typezone)}) : ${fmt(x.aire)} m², ${fmt(100 * x.part)} %`).join(' ; ')}. L'étude porte sur la zone ${z.libelle}${z.aireParcelle ? `, soit ${fmt(z.aireParcelle)} m²` : ''} ; le reste du terrain est exclu du calcul.`,
      "Géoportail de l'Urbanisme, zonage croisé avec le cadastre", 'Faire confirmer la limite de zone sur le plan de zonage opposable : le découpage numérisé peut différer de quelques mètres.');
  }
  if (!gpu.docs.length && !dc) add('Règlement', gpu.rnu ? 'info' : 'majeur', gpu.rnu ? 'Commune au RNU' : "Pas de document d'urbanisme publié",
    gpu.rnu ? "Pas de PLU : ce sont les règles nationales qui s'appliquent, avec une constructibilité limitée aux parties déjà urbanisées." : "Aucun PLU trouvé sur le Géoportail de l'Urbanisme : il faut le demander en mairie avant de conclure.",
    "Géoportail de l'Urbanisme");
  if (gpu.cc) {
    const zc = (gpu.secteurs || []).filter(f => ['01', '02'].includes(f.properties.typesect) && !/non ouvert|inconstructible/i.test(f.properties.libelong || ''));
    const ccOk = z.typezone === 'U';
    add('Règlement', ccOk ? 'info' : 'bloquant', `Carte communale : ${ccOk ? 'secteur constructible' : z.libelle ? `secteur ${z.libelle} (non constructible)` : 'secteur non trouvé'}`,
      `La commune a une carte communale${gpu.docs[0]?.name ? ` (${gpu.docs[0].name})` : ''} : elle délimite où l'on peut construire, et les règles de construction sont celles du RNU (R111-16 à R111-28).${zc.length && gpu.secteurs.length > zc.length ? ' Une partie du terrain est hors secteur constructible.' : ''}`,
      `Géoportail de l'Urbanisme, carte communale, secteur ${z.libelle || '?'}`, ccOk ? '' : "Les constructions nouvelles sont interdites hors secteur constructible, sauf extension de l'existant et équipements.");
    if (ccOk && z.typesect === '02') add('Règlement', 'majeur', 'Carte communale : secteur réservé aux activités', "Ce secteur accueille des activités économiques : des logements ordinaires n'y sont en principe pas admis.", `Carte communale, secteur ${z.libelle || '?'}`, 'Viser un secteur ouvert à la construction de logements.');
  }
  if (!gpu.cc && (z.typezone === 'A' || z.typezone === 'N')) {
    const stecal = /STECAL|taille et (?:de )?capacit|loisir|tourisme|touristique|camping|h[ée]bergement|équipement|sport/i.test(long);
    add('Règlement', 'bloquant', `${nomZ} : ${z.typezone === 'A' ? 'agricole' : 'naturelle'}${stecal ? ', secteur à vocation particulière' : ''}`,
      stecal ? `Le libellé du PLU dit : « ${long} ». C'est un secteur de taille et de capacité limitées (STECAL) réservé à cet usage : des logements ordinaires n'y sont pas prévus.` : `Les constructions nouvelles y sont en principe interdites, sauf exceptions très encadrées.${long ? ` Libellé du PLU : « ${long} ».` : ''}`,
      `PLU, zone ${z.libelle}`, stecal ? "Seules les constructions liées à la vocation du secteur sont admises : vérifier le règlement du STECAL, ou viser un autre terrain." : "Vérifier les secteurs de taille et de capacité limitées (STECAL) ou une évolution du PLU.");
  }
  // RNU : on ne construit que dans les parties actuellement urbanisées (L111-3). On le juge au bâti voisin (BD TOPO).
  const ds = ctx.densite;
  const nbTxt = ds ? `${ds.n50} bâtiment(s) à moins de 50 m, ${ds.n100} à moins de 100 m, ${ds.n200} à moins de 200 m (BD TOPO)` : '';
  if (gpu.rnu && !gpu.cc && ds) {
    if (ds.n100 < 6 && ds.n200 < 12) add('Règlement', ds.sur ? 'majeur' : 'bloquant', ds.sur ? 'Bâti isolé, hors des parties urbanisées' : 'Hors des parties urbanisées (commune sans PLU)',
      `Commune sans PLU : les constructions nouvelles ne sont admises que dans les parties déjà urbanisées (article L111-3). Ici, ${nbTxt} : le terrain est isolé.${ds.sur ? " Le bâtiment existant peut être adapté ou agrandi, pas multiplié." : ''}`,
      "Code de l'urbanisme L111-3 et L111-4, BD TOPO (IGN)", ds.sur ? "Viser l'extension mesurée ou le changement de destination de l'existant." : "Seules les exceptions de L111-4 (agriculture, équipements, extension de l'existant) restent possibles : viser un terrain dans le bourg.");
    else if ((ds.n100 < 12 || ds.n50 < 3) && !ds.sur) add('Règlement', 'majeur', 'En limite des parties urbanisées (commune sans PLU) : à confirmer',
      `Commune sans PLU : on ne construit que dans les parties déjà urbanisées (L111-3). Ici, ${nbTxt} : le terrain est en frange, la mairie et la DDT peuvent juger qu'il étend l'urbanisation.`,
      "Code de l'urbanisme L111-3, BD TOPO (IGN)", "Demander un certificat d'urbanisme opérationnel avant d'acheter.");
  }
  // Loi Littoral : extension de l'urbanisation seulement en continuité d'une agglomération ou d'un village (L121-8)
  if (gpu.littoral && (gpu.rnu || gpu.cc) && ds) {
    if (ds.n200 < 40) add('Règlement', 'bloquant', 'Hameau en commune littorale : pas de construction nouvelle',
      `Loi Littoral : l'urbanisation ne peut s'étendre qu'en continuité des agglomérations et villages (article L121-8). Ici, ${nbTxt} : c'est un hameau ou un écart, pas un village. Sans PLU ni SCoT qui y délimite un « secteur déjà urbanisé », aucune construction nouvelle n'y est admise.`,
      "Code de l'urbanisme L121-8, BD TOPO (IGN)", ds.sur ? "Seuls l'adaptation et une extension limitée du bâtiment existant restent possibles." : "Viser un terrain dans le bourg ou le village.");
    else if (ds.n200 < 80) add('Règlement', 'majeur', 'Loi Littoral : village ou simple hameau ? (à vérifier)',
      `Ici, ${nbTxt}. Si le groupe de maisons n'est pas reconnu comme village, l'extension de l'urbanisation y est interdite (L121-8).`,
      "Code de l'urbanisme L121-8, BD TOPO (IGN)", "Faire confirmer par la DDTM ou un certificat d'urbanisme que le secteur est un village.");
  }
  // Bande de constructibilité lue dans le règlement ou sur le web
  if (rules.bande > 0) add('Règlement', 'mineur', `Bande de constructibilité de ${fmt(rules.bande, 1)} m depuis la rue`,
    `Dans la bande, on bâtit en ordre continu${rules.hauteurHorsBande ? ` ; au-delà, la hauteur tombe à ${fmt(rules.hauteurHorsBande, 1)} m` : ' ; au-delà, des règles plus strictes s\'appliquent'}. ${/sans sa profondeur/.test(rules.bandeSource || '') ? ' Profondeur non trouvée : 20 m retenus, à vérifier.' : ''} Le volume calculé en tient compte.`,
    rules.bandeSource || 'Règlement', "Concentrer la hauteur sur rue et garder les cœurs d'îlot bas.");
  // Trou comblé par la recherche web : la zone n'admet pas de logements nouveaux
  const trR = (ctx.trous || []).find(t => t.cle === 'regles' && t.reponse?.zone_trouvee);
  const resW = trR?.reponse?.resume || '';
  const interditW = /(?:toute|les?)\s+(?:nouvelles?\s+)?(?:constructions?|urbanisation)\s+(?:nouvelles?\s+)?[^.]{0,30}?(?:est|sont|y est|y sont)?\s*(?:interdites?|proscrites?)/i.test(resW);
  const erosionW = /[ée]rosion|trait de c[ôo]te|recul du littoral|bande c[ôo]ti[eè]re/i.test(resW) && !/[ée]rosion|trait de c[ôo]te/i.test(long);
  if (erosionW && interditW) add('Risques', 'bloquant', "Zone exposée à l'érosion du littoral (d'après le web)", resW.slice(0, 420), `Recherche web (Exa) : ${trR.sources?.[0] || ''}`, "Seules réhabilitation, surélévation de sécurité ou démolition-reconstruction sans capacité nouvelle sont admises : à confirmer dans le règlement.", { web: true });
  const tr = !erosionW && trR && (trR.reponse.logements_autorises === 'non' || interditW) ? trR : null;
  if (tr) add('Règlement', 'majeur', "D'après le web, la zone n'admet pas de constructions ou de logements nouveaux", (tr.reponse.resume || '').slice(0, 400), `Recherche web (Exa) : ${tr.sources?.[0] || ''}`, 'À confirmer dans le règlement de la zone avant toute étude.', { web: true });
  // Libellé long de la zone : il dit parfois l'essentiel (érosion, risque, vocation)
  if (z.typezone === 'U' || /^AU/.test(z.typezone || '')) {
    if (/[ée]rosion|trait de c[ôo]te|recul du littoral/i.test(long)) add('Risques', 'bloquant', 'Zone exposée à l\'érosion du littoral', `Le PLU décrit la zone ainsi : « ${long} ». Dans ces secteurs, les constructions nouvelles qui augmentent la capacité d'accueil sont en général interdites.`, `PLU, zone ${z.libelle}`, "Lire le règlement de la zone et la carte locale d'exposition au recul du trait de côte avant toute esquisse.");
    else if (/inondable|submersion|risque/i.test(long)) add('Risques', 'majeur', `Zone soumise à un risque d'après le PLU`, `Libellé : « ${long} ».`, `PLU, zone ${z.libelle}`, 'Lire les conditions particulières du règlement de zone (cote de plancher, interdictions).');
    else if (/activit|industri|artisan|commerc|économique|portuaire|aéroportuaire|militaire|ferroviaire/i.test(long) && !/habitat|logement|mixte|résidenti/i.test(long)) add('Règlement', 'majeur', 'Zone à vocation d\'activités', `Libellé : « ${long} ». Le logement y est souvent interdit ou limité au gardiennage.`, `PLU, zone ${z.libelle}`, 'Vérifier les destinations autorisées dans le règlement (article 1 ou 2).');
    else if (/[ée]quipement|loisir|sport|camping|tourisme/i.test(long) && !/habitat|logement|mixte/i.test(long)) add('Règlement', 'majeur', 'Zone réservée aux équipements ou aux loisirs', `Libellé : « ${long} ». Les logements ordinaires n'y sont en principe pas prévus.`, `PLU, zone ${z.libelle}`, 'Vérifier les destinations autorisées dans le règlement.');
  }
  if (z.typezone === 'AUs' && !z.cc) add('Règlement', 'bloquant', `Zone à urbaniser fermée (${z.libelle}) : constructible plus tard`, `${long ? `Libellé : « ${long} ». ` : ''}La vocation est fixée (souvent de l'habitat), mais la zone ne s'ouvre qu'après une modification ou une révision du PLU. Aucun permis n'est possible d'ici là. La capacité affichée est celle de la zone une fois ouverte.`, `PLU, zone ${z.libelle}`, "Demander à la commune le calendrier d'ouverture (délibérations, PADD) et lire l'OAP du secteur : c'est elle qui fixe le programme attendu.");
  if (z.typezone === 'AUc') add('Règlement', 'mineur', 'Zone à urbaniser ouverte', "Constructible, souvent sous condition d'une opération d'ensemble et du respect de l'OAP.", `PLU, zone ${z.libelle}`, "Lire l'OAP du secteur avant de dessiner le plan masse.");
  const nbDef = ['hauteur', 'ces', 'reculVoie', 'reculLimites'].filter(k => /défaut|valeur type/i.test(rules[k + 'Source'] || '') && !/^Lu sur le web/.test(rules[k + 'Source'] || '')).length;
  const nbWeb = ['hauteur', 'ces', 'reculVoie', 'reculLimites', 'stationnement', 'logementSocial'].filter(k => /^Lu sur le web/.test(rules[k + 'Source'] || '')).length;
  if (nbDef >= 2 && !['rnu', 'cc'].includes(rules.origine)) add('Règlement', 'mineur', rules.urbain ? 'Règles non lues : valeurs types de centre-ville' : 'Règles chiffrées non lues',
    rules.urbain ? `${nbDef} règles sur 4 sont des valeurs types de tissu dense (alignement, mitoyenneté, emprise libre, hauteur des voisins) : le volume calculé est un ordre de grandeur.` : `${nbDef} règles sur 4 (hauteur, emprise, reculs) sont des valeurs par défaut : le volume calculé est indicatif.`, 'Prototype', "Lire le règlement (onglet Règles) ou saisir les valeurs à la main.", { fiabilite: true });
  if (nbWeb) add('Règlement', 'info', `${nbWeb} règle(s) trouvée(s) sur le web`, 'Valeurs lues par la recherche web (Exa) faute de règlement lisible : à confirmer dans le règlement officiel.', 'Recherche web (Exa)', '', { fiabilite: true });
  for (const n of rules.notes || []) add('Règlement', 'mineur', rules.origine === 'cc' || rules.origine === 'rnu' ? 'Règle nationale (RNU)' : 'Point du règlement', n, rules.origine === 'cc' || rules.origine === 'rnu' ? "Code de l'urbanisme, RNU" : 'Règlement de zone');
  const ebc = gpu.prescriptions.filter(p => /bois|EBC|espace boisé/i.test(`${p.properties.libelle} ${p.properties.txt}`) || p.properties.typepsc === '01');
  if (ebc.length) add('Règlement', 'majeur', 'Espace boisé classé sur la parcelle', "Aucune construction ni défrichement possible dans son périmètre ; il est retiré de la surface constructible.", 'PLU, prescription EBC', "Implanter le bâti hors du périmètre boisé ; il compte souvent dans la pleine terre.");
  const papag = ctx.papag || [];
  const er = gpu.prescriptions.filter(p => !papag.includes(p) && ((/emplacement réservé/i.test(`${p.properties.libelle} ${p.properties.txt}`) && !/mixit|taille de logement|servitude/i.test(`${p.properties.libelle} ${p.properties.txt}`)) || p.properties.typepsc === '05'));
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
  const mix = gpu.prescriptions.filter(p => /mixit[ée] sociale|logements? (?:locatifs? )?sociaux|L\.?\s?151-15|L\.?\s?151-41.?4|servitude de mixit|SMS/i.test(`${p.properties.libelle} ${p.properties.txt}`));
  if (mix.length) {
    const pc = /(\d{2})\s?%/.exec(mix.map(p => `${p.properties.libelle} ${p.properties.txt}`).join(' '))?.[1];
    add('Règlement', 'majeur', `Secteur de mixité sociale${pc ? ` : ${pc} % de logements sociaux` : ''}`, `Le plan impose une part de logements sociaux dans les programmes${pc ? ` (${pc} %, souvent au-delà d'un seuil de logements ou de surface)` : ' (taux à lire dans le règlement)'}. Ces logements se vendent à un bailleur à prix encadré : le bilan baisse.`, 'PLU, prescription de mixité sociale', rules.logementSocial ? `Le bilan en tient compte (${rules.logementSocial} % vendus à un bailleur).` : "Saisir le taux dans l'onglet Règles pour qu'il entre dans le bilan.");
  }
  // Logements sociaux : règlement entier (dispositions générales) et statut de la commune (loi SRU)
  const soc = ctx.social, sru = ctx.sru;
  if (!mix.length && rules.logementSocial > 0 && /^Règlement p\./.test(rules.logementSocialSource || ''))
    add('Programme', 'majeur', `Logements sociaux imposés : ${rules.logementSocial} %${rules.logementSocialSeuil ? ` à partir de ${rules.logementSocialSeuil} logements` : rules.logementSocialSeuilM2 ? ` au-delà de ${rules.logementSocialSeuilM2} m² de plancher` : ''}`,
      `Le règlement impose une part de logements sociaux dans les opérations. Ces logements se vendent à un bailleur à prix encadré, ce qui baisse le chiffre d'affaires. ${rules.logementSocialSource}`,
      `PLU, règlement p. ${soc?.retenu?.page || '?'}`, `Le bilan en tient compte${rules.logementSocialSeuil ? ` dès ${rules.logementSocialSeuil} logements` : ''}. Rencontrer tôt un bailleur social pour caler le prix de vente.`);
  else if (!mix.length && !(rules.logementSocial > 0) && soc?.passages?.length)
    { const ail = soc.passages.filter(x => x.pct >= 10), x0 = ail[0] || soc.passages[0];
      add('Programme', 'mineur', ail.length ? `Le règlement impose ${x0.pct} % de logements sociaux dans d'autres zones` : 'Le règlement parle de logements sociaux sans taux lisible pour cette zone',
        `${ail.length ? `Repéré hors des pages de cette zone (p. ${[...new Set(ail.map(x => x.page))].slice(0, 4).join(', ')}) : la règle ne s'applique a priori pas ici, mais elle dit la politique de la commune, qui la reprendra sans doute à l'ouverture ou à la révision. ` : `Passage repéré p. ${soc.passages.slice(0, 3).map(x => x.page).join(', ')}. `}« ${x0.phrase.slice(0, 260)}… »`, 'PLU, règlement', "Lire ces pages pour confirmer qu'aucune part sociale ne s'applique au projet."); }
  { const ty = (ctx.typologie || []).filter(x => x.dansZone || x.toutes);
    if (ty.length) add('Programme', 'mineur', 'Taille ou typologie des logements imposée', `Le règlement fixe la taille ou la répartition des logements (p. ${[...new Set(ty.map(x => x.page))].join(', ')}) : « ${ty[0].phrase.slice(0, 300)}… » Moins de petits logements, c'est moins de logements au total : le bilan, qui suppose des logements de 60 m² en moyenne, peut être optimiste.`, 'PLU, règlement (art. L.151-14 du code de l\'urbanisme)', "Caler le plan de masse sur cette répartition avant de chiffrer."); }
  if (sru && !sru.erreur) {
    const qui = `${sru.commune} compte ${sru.population?.toLocaleString('fr-FR')} habitants${sru.epci ? ` et fait partie de ${sru.epci} (${sru.populationEpci?.toLocaleString('fr-FR')} habitants${sru.plusGrande ? `, dont ${sru.plusGrande.nom} avec ${sru.plusGrande.population.toLocaleString('fr-FR')}` : ''})` : ''}.`;
    const effet = "Une commune soumise doit atteindre 20 ou 25 % de logements sociaux. Si elle est en retard, elle demande souvent une part sociale aux opérations privées. Si elle est carencée (arrêté du préfet), toute opération de plus de 12 logements ou de plus de 800 m² de plancher doit compter au moins 30 % de logements locatifs sociaux (code de la construction et de l'habitation, art. L.111-24), et le préfet exerce le droit de préemption.";
    const verif = "Vérifier le taux de logements sociaux de la commune, un éventuel arrêté de carence (bilan triennal SRU, préfecture) et le programme local de l'habitat (PLH) de l'intercommunalité.";
    if (sru.soumise === 'probable') add('Programme', rules.logementSocial > 0 ? 'mineur' : 'majeur', 'Commune soumise à la loi SRU (logements sociaux)', `${qui} Elle remplit les seuils de l'article 55 de la loi SRU (art. L.302-5 du code de la construction et de l'habitation). ${effet}`, `Population : geo.api.gouv.fr (INSEE) · seuils de l'art. L.302-5 CCH`, verif);
    else if (sru.soumise === 'à vérifier') add('Programme', 'info', 'Loi SRU : statut de la commune à vérifier', `${qui} Elle dépasse le seuil de ${sru.seuil.toLocaleString('fr-FR')} habitants, mais son intercommunalité ne remplit pas les conditions ; elle peut l'être par son agglomération (INSEE). ${effet}`, 'Population : geo.api.gouv.fr (INSEE)', verif);
    else if (!(rules.logementSocial > 0) && !mix.length && !soc?.passages?.length) add('Programme', 'info', 'Pas d\'obligation de logements sociaux repérée', `${qui} Elle est sous le seuil de la loi SRU (${sru.seuil.toLocaleString('fr-FR')} habitants), et ni le plan ni le règlement lu n'imposent de part sociale.`, 'Population : geo.api.gouv.fr (INSEE) · PLU', 'Confirmer avec le programme local de l\'habitat (PLH) de l\'intercommunalité, s\'il existe.');
  }
  // Réseaux : assainissement collectif (Sandre)
  const as = ctx.assain;
  if (as && !as.erreur) {
    if (as.aucune) add('Réseaux', 'majeur', "Pas d'assainissement collectif recensé sur la commune",
      "Le référentiel national des stations d'épuration ne rattache la commune à aucune agglomération d'assainissement : chaque construction aurait sa propre installation (assainissement non collectif), ou l'opération sa propre petite station. Cela consomme du terrain et coûte cher en collectif.",
      as.source, "Demander le zonage d'assainissement (annexe du PLU) et l'avis du service public d'assainissement non collectif (SPANC).");
    else if (as.stations?.length) {
      const txt = x => `${x.station}${x.commune ? ` (${x.commune})` : ''}${x.capaciteEH ? `, ${x.capaciteEH.toLocaleString('fr-FR')} équivalents-habitants` : ''}${x.taux != null ? `, charge maximale reçue ${x.taux} % de sa capacité` : ''}${x.miseAJour ? ` (données ${x.miseAJour.slice(0, 4)})` : ''}`;
      const pire = as.stations[0], liste = `La commune est raccordée à ${as.stations.length > 1 ? `${as.stations.length} stations d'épuration : ` : 'la station d\'épuration '}${as.stations.map(txt).join(' ; ')}.`;
      const nb = " Le référentiel national ne dit pas si ce terrain précis est raccordable : c'est le zonage d'assainissement qui le dit.";
      if (pire.taux >= 100) add('Réseaux', 'majeur', `Station d'épuration saturée (${pire.taux} % de sa capacité)`, `${liste} Une station saturée peut conduire à refuser ou différer des permis tant qu'elle n'est pas agrandie.${nb}`, as.source, "Demander au service d'assainissement quelle station dessert le terrain, si des travaux sont prévus et si les permis sont suspendus.");
      else if (pire.taux >= 85) add('Réseaux', 'mineur', `Station d'épuration proche de sa capacité (${pire.taux} %)`, `${liste} Une grosse opération peut devoir attendre un agrandissement.${nb}`, as.source, "Faire confirmer la station qui dessert le terrain et sa capacité de raccordement.");
      else add('Réseaux', 'info', 'Assainissement collectif sur la commune', `${liste}${nb}`, as.source, "Vérifier le zonage d'assainissement (annexe du PLU).");
    }
  }
  // Zonage d'assainissement et des eaux pluviales reporté au PLU (information surfacique sur le terrain)
  const zAss = (gpu.infos || []).filter(p => /assainissement|eaux pluviales|pluvial/i.test(p.properties.libelle || ''));
  if (zAss.length) add('Réseaux', 'info', `Zonage d'assainissement : ${zAss.map(p => (p.properties.libelle || '').replace(/\s+/g, ' ').trim().toLowerCase()).join(', ')}`,
    "Le PLU reporte ici le zonage d'assainissement : il dit si le secteur relève du réseau collectif et quelles règles s'appliquent aux eaux de pluie. Il ne dit pas si la canalisation passe devant le terrain, ni sa nature (eaux usées seules, ou réseau unitaire qui mêle eaux usées et pluie).",
    'Géoportail de l\'Urbanisme, informations du PLU', "Demander au service des eaux un plan des réseaux devant le terrain et les conditions de branchement.");
  // Eaux pluviales : débit de fuite et rétention imposés par le règlement
  const tR = (ctx.texteReglement || '').replace(/\s+/g, ' ');
  const df = /(\d+(?:[,.]\d+)?)\s?l\s?\/\s?s\s?\/?\s?(?:ha|hectare)/i.exec(tR);
  const ret = /rétention[^.]{0,80}?(?:sur (?:la|chaque|ladite) parcelle|à la parcelle)|infiltration[^.]{0,60}?(?:sur (?:la|chaque|ladite) parcelle|à la parcelle)/i.test(tR);
  if (df || ret) add('Réseaux', 'mineur', `Eaux pluviales : ${df ? `débit de rejet limité à ${df[1].replace('.', ',')} l/s/ha` : ''}${df && ret ? ', ' : ''}${ret ? 'rétention et infiltration sur le terrain' : ''}`,
    `Le règlement impose de gérer la pluie sur le terrain${df ? ` et de ne rejeter au plus que ${df[1].replace('.', ',')} litre(s) par seconde et par hectare` : ''}. Il faut un ouvrage de rétention (cuve, noue, bassin) dimensionné par un bureau d'études, et l'infiltration doit être testée sur place.`,
    'Règlement de la zone', "Budgéter l'ouvrage de rétention et faire un test d'infiltration dès l'esquisse.");
  // Réseau de chaleur (France Chaleur Urbaine)
  const ch = ctx.chaleur;
  if (ch && !ch.erreur) {
    const nom = ch.name ? ` (${ch.name}${ch.gestionnaire ? `, ${ch.gestionnaire}` : ''})` : '';
    if (ch.inPDP) add('Réseaux', 'majeur', `Raccordement obligatoire au réseau de chaleur${nom}`, "Le terrain est dans le périmètre de développement prioritaire d'un réseau de chaleur classé : un bâtiment neuf dont les besoins de chauffage dépassent le seuil fixé par la collectivité doit s'y raccorder (code de l'énergie, art. L.712-3). Cela fixe le mode de chauffage et ajoute des frais de raccordement.", ch.source, "Demander au gestionnaire le coût du raccordement et le seuil de puissance applicable.");
    else if (ch.isEligible || (ch.distance != null && ch.distance <= 200)) add('Réseaux', 'mineur', `Réseau de chaleur à ${ch.distance != null ? `${Math.round(ch.distance)} m` : 'proximité'}${nom}`, `Un réseau de chaleur passe près du terrain${ch.isClasse ? ' ; il est classé, et le raccordement peut devenir obligatoire si la collectivité étend son périmètre' : ''}. Se raccorder peut être une option de chauffage${ch.rateENRR ? ` (${Math.round(ch.rateENRR)} % d'énergies renouvelables)` : ''}.`, ch.source, "Demander au gestionnaire si le terrain est raccordable et à quel coût.");
    else if (ch.futurNetwork) add('Réseaux', 'mineur', 'Réseau de chaleur en projet à proximité', "Un réseau de chaleur est en projet près du terrain : un raccordement pourrait être demandé ou imposé à terme.", ch.source, 'Se renseigner auprès de la collectivité sur le calendrier et le périmètre.');
    else add('Réseaux', 'info', 'Pas de réseau de chaleur à proximité', "Aucun réseau de chaleur existant ou en projet n'est recensé près du terrain : pas d'obligation de raccordement.", ch.source, '');
  }
  // Zones humides signalées par le PLU (prescription ou information)
  const zh = [...gpu.prescriptions, ...(gpu.infos || [])].filter(p => /humide|mare\b|tourbi/i.test(`${p.properties.libelle} ${p.properties.txt || ''}`));
  if (zh.length) add('Environnement', 'majeur', 'Zone humide repérée par le PLU',
    `${zh[0].properties.libelle}. Remblayer, drainer ou imperméabiliser une zone humide demande une déclaration au titre de la loi sur l'eau dès 0,1 ha, et une autorisation dès 1 ha (rubrique 3.3.1.0 du code de l'environnement), avec compensation. Le PLU l'interdit souvent.`,
    'PLU, prescription ou information', "Faire délimiter la zone humide sur le terrain (sondages pédologiques) avant de dessiner le projet.");
  // Archéologie préventive
  const ar = ctx.archeo || [];
  if (ar.length) add('Patrimoine', 'mineur', `Découverte archéologique publiée à ${ar[0].dist.toLocaleString('fr-FR')} m`,
    `L'Inrap a publié ${ar.length} découverte(s) à moins de 1,2 km${ar[0].lien ? ` (${ar[0].lien})` : ''}. Le secteur est sensible : un diagnostic peut être prescrit, avec plusieurs mois de délai.`, 'Inrap, archéologie préventive (Géoplateforme)', "Interroger le service régional de l'archéologie (DRAC) sur une éventuelle zone de présomption de prescription.");
  if (parcelArea >= 30000) add('Patrimoine', 'mineur', 'Terrain de 3 ha ou plus : saisine archéologique si l\'opération les couvre',
    "Une ZAC ou un lotissement de 3 hectares ou plus est transmis d'office au préfet de région, qui peut prescrire un diagnostic archéologique (code du patrimoine, art. R.523-4). Comptez plusieurs mois de plus si une fouille est demandée.",
    'Code du patrimoine, art. R.523-4', "Demander un diagnostic anticipé à la DRAC pour sécuriser le calendrier.");
  // --- Pièces du PLU au-delà du règlement de zone, et documents qui s'imposent au PLU ---
  const dfr = d => d.toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const au = /^AU/.test(z.typezone || '') || /^\d?AU/i.test(z.libelle || '');
  const pd = ctx.padd;
  if (pd?.passages?.length && (pd.cite || au)) add('Calendrier', au ? 'majeur' : 'mineur', pd.cite ? 'Ce que le PADD dit de ce secteur' : "Calendrier d'ouverture fixé par le PADD",
    `${pd.cite ? "Le projet d'aménagement (PADD) cite ce secteur avec un ordre de priorité ou un horizon" : "Le projet d'aménagement (PADD) classe les secteurs à urbaniser par priorité, sans nommer les zones du plan : à rapprocher de ce terrain (quartier, rue, lieu-dit)"} : ${pd.passages.slice(0, pd.cite ? 2 : 3).map(x => `p. ${x.page} : « ${x.texte.slice(0, 300)}… »`).join(' ')} Une zone que la commune place loin dans son calendrier sera ouverte tard, ou pas du tout avant la prochaine révision.`,
    `PLU, PADD (${pd.fichier})`, "Demander en mairie où en est l'ouverture du secteur et si une modification du PLU est engagée.");
  if (z.typezone === 'AUs') {
    const d = ctx.pluDate, lim = d && new Date(d.getTime()); if (lim) lim.setFullYear(lim.getFullYear() + 6);
    add('Calendrier', 'majeur', `Zone à urbaniser fermée : délai pour l'ouvrir${lim ? ` (au plus tard ${dfr(lim)} sans révision)` : ''}`,
      `Pour ouvrir la zone, la commune doit modifier son PLU et justifier par délibération que les zones déjà urbanisées ne suffisent pas (art. L.153-38 du code de l'urbanisme). Si la zone n'a pas été ouverte ni acquise en partie par la collectivité dans les six ans qui suivent sa création, il faut une révision complète du PLU, bien plus longue (art. L.153-31).${lim ? ` Le PLU en vigueur date du ${dfr(d)} : six ans après mènent au ${dfr(lim)}, voire plus tôt si la zone existait déjà dans un document antérieur.` : ''}`,
      "Code de l'urbanisme, art. L.153-31 et L.153-38", "Vérifier la date de création de la zone et les délibérations récentes du conseil municipal sur le PLU.");
  }
  const dg = (ctx.dg?.passages || []).filter(x => !/logements? sociaux|mixit/i.test(x.texte));
  if (dg.length) add('Règlement', 'mineur', `Règles valables pour toutes les zones (${dg.length} repérée${dg.length > 1 ? 's' : ''})`,
    `Les dispositions générales du règlement s'ajoutent aux règles de la zone. Passages qui interdisent ou imposent un recul : ${dg.slice(0, 3).map(x => `p. ${x.page} : « ${x.texte.slice(0, 220)}… »`).join(' ')}`,
    'PLU, règlement, dispositions générales', "Vérifier si l'une de ces bandes ou interdictions touche le terrain (cours d'eau, talweg, lisière, voie classée).");
  const sc = ctx.scot;
  if (sc && !sc.erreur && !sc.aucun) {
    const recent = sc.date && ctx.pluDate && sc.date > ctx.pluDate;
    const dens = (sc.densites || []).filter(x => x.commune)[0] || (sc.densites || [])[0];
    add('Règlement', recent ? 'majeur' : 'info', recent ? `SCoT approuvé après le PLU (${dfr(sc.date)})` : `SCoT en vigueur${sc.date ? ` (${dfr(sc.date)})` : ''}`,
      `Le terrain est dans le périmètre du schéma de cohérence territoriale ${sc.titre || sc.idurba}. ${recent ? "Il est plus récent que le PLU : la commune doit mettre son PLU en compatibilité, ce qui peut réduire les zones à urbaniser, imposer une densité ou un phasage. Un PLU en cours de mise en compatibilité peut aussi geler l'ouverture d'une zone." : 'Le PLU doit être compatible avec lui.'}${dens ? ` Densité visée p. ${dens.page} du document d'orientation : ${dens.valeur} logements/ha${dens.commune ? ' (passage qui nomme la commune)' : ''}.` : ''}`,
      `Géoportail de l'Urbanisme, SCoT ${sc.idurba}`, recent ? "Demander à la commune si une procédure de mise en compatibilité est engagée et ce qu'elle change pour ce secteur." : '');
  }
  const rp = ctx.rpg;
  if (rp && !rp.erreur && rp.part >= 0.1) add('Foncier', rp.part >= 0.5 ? 'majeur' : 'mineur', `Terrain cultivé : ${fmt(100 * rp.part)} % déclaré à la PAC (${rp.cultures.join(', ')})`,
    `En 2024, ${fmt(rp.aire)} m² du terrain étaient déclarés par un exploitant agricole. S'il est fermier, il a un bail rural : il faut le résilier pour changement de destination (art. L.411-32 du code rural), avec préavis et indemnité d'éviction, à intégrer au prix du foncier et au calendrier. Au-delà de quelques hectares cultivés, une étude de compensation agricole peut être exigée (art. L.112-1-3 du code rural).`,
    rp.source, "Identifier l'exploitant et son titre (bail, convention SAFER, mise à disposition) avant de signer une promesse.");
  if (ctx.oap?.exigences?.length) add('Règlement', 'mineur', `Ce que l'OAP impose (${ctx.oap.exigences.length} point${ctx.oap.exigences.length > 1 ? 's' : ''})`,
    ctx.oap.exigences.slice(0, 5).map(e => `« ${e.slice(0, 200)} »`).join(' '), `PLU, pièce OAP p. ${ctx.oap.page}`, "Reporter ces exigences (accès, franges, eau) sur le plan de masse avant de compter les logements.");
  const oap = gpu.prescriptions.filter(p => /OAP|orientation/i.test(`${p.properties.libelle} ${p.properties.txt}`));
  const O = ctx.oap;
  if (O?.trouve && (O.logements || O.densite)) add('Règlement', 'majeur', `${O.nom || 'OAP'} : ${O.logements ? `${O.logements} logements${O.typologie === 'individuel' ? ' individuels' : O.typologie === 'collectif' ? ' collectifs' : ''} attendus` : `densité de ${fmt(O.densite, 1)} logements/ha`}`,
    `L'orientation d'aménagement fixe le programme${O.logements ? ` : ${O.logements} logements` : ''}${O.densite ? `, ${fmt(O.densite, 1)} logements/ha` : ''}${O.surfaceTexte ? `, surface citée ${O.surfaceTexte}` : ''}. Son périmètre fait ${fmt(O.aireTotale)} m², dont ${fmt(O.aireSurTerrain)} m² sur ce terrain (${fmt(100 * O.partDeLOAP)} % de l'OAP, ${fmt(100 * O.partDuTerrain)} % du terrain). Extrait p. ${O.page} : « ${O.extrait.trim().slice(0, 260)}… »`,
    `PLU, pièce OAP p. ${O.page} + périmètre du Géoportail`, "Le projet doit être compatible avec ce programme : il prime sur le remplissage géométrique. Vérifier dans l'OAP les accès, les franges et la gestion de l'eau imposés.");
  else if (oap.length) add('Règlement', 'mineur', O?.nom ? `Périmètre d'OAP (${O.nom}${O.aireSurTerrain ? `, ${fmt(100 * O.partDuTerrain)} % du terrain` : ''})` : "Périmètre d'OAP", "Le projet doit être compatible avec les orientations d'aménagement du secteur (accès, densité, espaces verts).", 'PLU, OAP', "Lire l'OAP : elle impose souvent l'implantation ou les accès.");

  // Prescriptions graphiques : tout ce que le plan place sur la parcelle
  const libP = p => `${p.properties.libelle || ''} ${p.properties.txt || ''}`;
  const remarq = gpu.prescriptions.filter(p => (/patrimoin|remarquable|L\.?\s?151-1[89]|L\.?\s?123-1-5|à protéger|protégé|bâti.*intérêt/i.test(libP(p)) || (p.properties.typepsc === '07' && !/hauteur|emprise|p[ée]rim[eè]tre d.application/i.test(libP(p)))) && !/non prot[ée]g/i.test(libP(p)));
  if (remarq.length) add('Patrimoine', 'majeur', `Élément remarquable protégé par le PLU : ${[...new Set(remarq.map(p => p.properties.libelle))].join(', ')}`,
    "Le PLU protège un bâtiment, une façade, un mur, un arbre ou un ensemble paysager sur le terrain : démolition et transformation sont encadrées, souvent soumises à permis de démolir.",
    'PLU, prescription graphique (L.151-19 ou L.151-23)', "Repérer précisément l'élément sur le plan de zonage et bâtir le projet autour, ou démontrer son absence d'intérêt avant toute démolition.");
  const linImpl = gpu.prescriptions.filter(p => /recul|marge|alignement|implantation|polygone d.implantation|bande/i.test(libP(p)) && !remarq.includes(p) && !papag.includes(p));
  if (linImpl.length) add('Règlement', linImpl.some(p => /recul|marge|alignement|polygone/i.test(libP(p))) ? 'majeur' : 'mineur', `Règle d'implantation dessinée sur le plan : ${[...new Set(linImpl.map(p => p.properties.libelle))].join(', ')}`,
    "Le plan de zonage fixe ici une marge de recul, un alignement ou un polygone d'implantation qui s'impose en plus du règlement écrit.", 'PLU, prescription graphique',
    "Reporter la ligne du plan sur le relevé de géomètre avant d'esquisser.");
  const autres = gpu.prescriptions.filter(p => !remarq.includes(p) && !linImpl.includes(p) && !papag.includes(p) && !er.includes(p) && !ebc.includes(p) && !mix.includes(p) && !/OAP|orientation/i.test(libP(p)));
  for (const p of autres) add('Règlement', /inconstructib/i.test(libP(p)) ? 'majeur' : 'mineur', `Prescription du plan : ${p.properties.libelle || 'type ' + p.properties.typepsc}`,
    /inconstructib/i.test(libP(p)) ? "Zone où le plan interdit de construire : elle est retirée de la surface constructible." : "À lire dans le règlement : elle peut ajouter une condition sur ce terrain.", `PLU, prescription ${p.properties.typepsc || ''}`);
  for (const i of gpu.infos || []) {
    const l = i.properties.libelle || 'type ' + i.properties.typeinf;
    if (/assainissement|eaux pluviales|pluvial/i.test(l)) continue; // repris dans le constat « Zonage d'assainissement »
    const g = /PEB|exposition au bruit/i.test(l) ? 'majeur' : /bruit|arch[ée]olog|ZAC|carri[eè]re|mine|risque|pollu|a[ée]ronautique|d[ée]gagement/i.test(l) ? 'mineur' : 'info';
    add('Annexes', g, `Information du PLU : ${l}`,
      /bruit/i.test(l) ? "Voie bruyante classée : isolation acoustique renforcée des façades exposées." : /arch[ée]olog/i.test(l) ? "Zone de présomption archéologique : le préfet peut prescrire un diagnostic, qui retarde le chantier." : /pr[ée]emption/i.test(l) ? "Droit de préemption urbain : la commune peut acheter le terrain à la place de l'acquéreur. Simple formalité le plus souvent." : /ZAC/i.test(l) ? "Zone d'aménagement concerté : participation financière ou cahier des charges de l'aménageur." : "Périmètre reporté en annexe du PLU, qui peut ajouter une procédure.",
      `PLU, information ${i.properties.typeinf || ''}`, g === 'info' ? '' : "Ouvrir l'annexe correspondante dans l'onglet Contraintes.");
  }

  // Voisinage particulier : cimetière
  const cim = (ctx.cimetieres || [])[0];
  if (cim && cim.dist <= Math.max(50, (rules.reculCimetiere || 0) + 5)) add('Voisinage', rules.reculCimetiere > 0 ? 'majeur' : 'mineur', `Cimetière à ${cim.dist} m`,
    rules.reculCimetiere > 0 ? `Le règlement impose un recul de ${rules.reculCimetiere} m le long du cimetière : cette bande est retirée de la surface constructible.` : "Certains PLU imposent un recul renforcé le long d'un cimetière (8 m ou plus au lieu de 3 m), et l'ABF ou la commune peuvent être vigilants sur les vues.",
    'BD TOPO (IGN)' + (rules.reculCimetiere > 0 ? ' + règlement' : ''), rules.reculCimetiere > 0 ? "Placer jardins, stationnement ou locaux techniques dans la bande de recul." : "Chercher « cimetière » dans le règlement et saisir le recul dans l'onglet Règles s'il existe.");

  // Patrimoine protégé par le PLU chez les voisins (église, école, villa…)
  for (const x of (ctx.patrimoine || []).filter(x => x.dist <= 150).slice(0, 3)) {
    const nom = x.nom ? `${x.nom}` : (x.libelle || 'élément protégé');
    add('Voisinage', x.dist <= 30 ? 'mineur' : 'info', `${nom} à ${x.dist} m : ${(x.libelle || 'patrimoine protégé').toLowerCase()} du PLU`,
      x.genre === 'paysager' ? `Le PLU protège ici un élément de paysage ou de nature (jardin, arbres, haie : article L.151-23). La protection porte sur cet élément seul et n'impose rien aux terrains voisins.` : `Le PLU protège ${x.genre === 'bâti' ? 'ce bâtiment (article L.151-19)' : 'cet élément (article L.151-19 ou L.151-23 selon le plan de zonage)'}. La protection porte sur lui seul : elle n'impose ni périmètre, ni recul, ni hauteur aux terrains voisins, contrairement à un monument historique. Elle pèse seulement sur l'insertion : la règle d'aspect extérieur permet de refuser un projet qui nuirait au caractère des lieux ou à une perspective sur ce bâtiment.`,
      `PLU, prescription 07 (élément ${x.genre === 'paysager' ? 'de paysage' : x.genre === 'bâti' ? 'bâti' : 'bâti ou paysager'} protégé) + BD TOPO`,
      x.dist <= 60 && x.genre !== 'paysager' ? "Soigner la façade et les vues vers ce bâtiment dans le volet paysager du permis (photos d'insertion)." : '');
  }

  // Historique des autorisations
  const P = ctx.permis;
  if (P?.ici?.length) {
    const recent = P.ici[0];
    add('Historique', 'info', `${P.ici.length} autorisation(s) déjà déposée(s) sur la parcelle`, P.ici.slice(0, 3).map(x => `${x.type || ''} ${x.nature.toLowerCase()} ${x.date || ''} (${x.etat})${x.logements ? `, ${x.logements} logement(s)` : ''}`).join(' ; ') + '.', 'Sitadel (SDES)',
      recent.etat === 'autorisé' && recent.date >= String(new Date().getFullYear() - 3) ? "Un permis récent est peut-être encore valable : vérifier en mairie s'il peut être transféré ou modifié." : "Demander le dossier en mairie : il montre ce que la commune a déjà accepté sur ce terrain.");
    // permis sur une partie seulement de l'unité foncière : le reste n'a pas été instruit
    const nums = ctx.nums || [];
    const pc = P.ici.find(x => x.type === 'PC' && x.surfHab > 0 && x.couvre?.length);
    if (pc && nums.length > 1 && pc.couvre.length < nums.length) {
      const hors = nums.filter(n => !pc.couvre.includes(n));
      add('Historique', 'mineur', `Le permis n° ${pc.numero || '?'} ne couvre que ${pc.couvre.length > 1 ? 'les parcelles' : 'la parcelle'} ${pc.couvre.join(', ')}`, `${fmt(pc.surfHab)} m² autorisés${pc.surfaceTerrain ? ` sur ${fmt(pc.surfaceTerrain)} m² de terrain déclaré` : ''}. ${hors.length > 1 ? 'Les parcelles' : 'La parcelle'} ${hors.join(', ')} ${hors.length > 1 ? 'ne sont pas rattachées' : "n'est pas rattachée"} à cette autorisation : leur constructibilité reste à démontrer.`, 'Sitadel (SDES)', 'Récupérer le plan de masse du permis pour voir ce qui reste libre, et vérifier la maîtrise foncière des autres parcelles.');
    }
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
  const ac1 = sup('AC1').filter(s => !/disparu/i.test(s.properties.nomsuplitt || '')); // monument détruit : la servitude reste parfois au plan
  if (ac1.length) add('Patrimoine', 'majeur', `Abords de monument historique : ${[...new Set(ac1.map(s => s.properties.nomsuplitt))].slice(0, 3).join(', ')}`,
    "Avis de l'Architecte des Bâtiments de France obligatoire : façades, matériaux et hauteurs peuvent être imposés, et le délai d'instruction est allongé.", 'Servitude AC1, Géoportail de l\'Urbanisme',
    "Consulter l'ABF en amont, sur esquisse, avant de figer le projet.");
  const psmv = gpu.docs.some(d => /PSMV/i.test(d.du_type || '')) || /sauvegard|PSMV/i.test(`${gpu.docs.length ? gpu.details?.title || '' : ''} ${long}`) || (gpu.infos || []).some(i => /PSMV|plan de sauvegarde/i.test(i.properties.libelle || '') && (() => { try { return !ctx.parcel || turf.booleanIntersects(ctx.parcel, i); } catch { return true; } })());
  if (types.has('AC4') || psmv) add('Patrimoine', 'majeur', psmv ? 'Secteur sauvegardé (plan de sauvegarde et de mise en valeur)' : 'Site patrimonial remarquable',
    `Accord de l'Architecte des Bâtiments de France obligatoire.${psmv ? " Dans un PSMV, chaque immeuble est classé sur le plan : un immeuble « à conserver » ne peut pas être démoli, seulement restauré." : ''}${[...new Set(sup('AC4').map(s => s.properties.nomsuplitt).filter(Boolean))].slice(0, 1).map(n => ` (${n})`).join('')}`, psmv ? 'PSMV, Géoportail de l\'urbanisme' : 'Servitude AC4',
    psmv ? "Lire la légende du PSMV pour cet immeuble : en général réhabilitation ou surélévation encadrée, pas de démolition." : "Prévoir un architecte habitué au secteur et une présentation à l'ABF sur esquisse.");
  if (types.has('AC2')) { const cl = sup('AC2').some(s => /class/i.test(s.properties.nomsuplitt || '')) && !sup('AC2').some(s => /inscrit/i.test(s.properties.nomsuplitt || ''));
    add('Patrimoine', cl ? 'majeur' : 'mineur', cl ? 'Site classé' : 'Site inscrit', cl ? "Toute modification de l'aspect des lieux demande une autorisation spéciale du ministre ou du préfet." : "Avis simple de l'ABF sur les travaux : contraintes d'aspect, rarement un refus.", `Servitude AC2${sup('AC2')[0]?.properties.nomsuplitt ? ` : ${sup('AC2')[0].properties.nomsuplitt}` : ''}`, "Soigner l'insertion paysagère et consulter l'ABF sur esquisse."); }
  if (types.has('T5')) add('Servitudes', 'majeur', "Plan d'exposition au bruit d'un aérodrome", "La construction de logements peut être interdite ou limitée selon la zone du PEB, avec isolation renforcée.", 'Servitude T5', "Vérifier la zone (A, B, C ou D) du PEB et privilégier d'autres destinations si besoin.");
  for (const ppr of pprTypes(gpu.sup)) add('Risques', ppr.gravite, ppr.titre, ppr.detail, `Servitude PM1${ppr.nom ? ` : ${ppr.nom}` : ''}`, ppr.parade, { ppr: ppr.type });
  if (types.has('I4')) add('Servitudes', 'mineur', 'Ligne électrique', "Distances de sécurité à respecter près des conducteurs.", 'Servitude I4', "Implanter le bâti en dehors du couloir de la ligne.");
  if (types.has('EL7')) add('Servitudes', 'mineur', "Servitude d'alignement", "Une partie du terrain peut être frappée d'alignement le long de la voie.", 'Servitude EL7', "Vérifier le plan d'alignement avant de fixer la façade sur rue.");

  // --- Agent eau ---
  const proches = (eau || []).map(e => ({ ...e, dist: e.dist })).filter(e => e.dist != null).sort((a, b) => a.dist - b.dist);
  const c = proches[0];
  if (c && c.dist <= 50) add('Eau', c.dist <= rules.reculCoursEau ? 'majeur' : 'mineur', `Cours d'eau à ${c.dist} m : ${c.nom}`,
    `Le règlement retenu impose ${rules.reculCoursEau} m de recul aux berges. ${c.permanent ? 'Écoulement permanent.' : 'Écoulement intermittent : il peut être sec une partie de l\'année et déborder en orage.'}`,
    'BD TOPO, tronçons hydrographiques', "Garder une bande libre le long du cours d'eau et éviter les sous-sols de ce côté.");
  const se = ctx.surEau; // terrain nettement au-dessus de la rivière la plus proche : l'atlas communal ne le concerne pas
  const auDessus = se && (se.aucun || se.ecart >= 8);
  const inondAdresse = !auDessus && (risques.adresse || []).some(x => /inond/i.test(x.libelle) && /existant|concern|fort|moyen/i.test(x.adresse || ''));
  if ((risques.azi || []).length && auDessus) add('Eau', 'info', `Atlas des zones inondables sur la commune, terrain hors de portée`, se.aucun ? `Un atlas des zones inondables couvre une partie de la commune (${risques.azi.map(a => a.nom).join(', ')}), mais aucun cours d'eau permanent ne coule à moins de 2 km du terrain.` : `Un atlas des zones inondables couvre une partie de la commune (${risques.azi.map(a => a.nom).join(', ')}). Le point le plus bas du terrain est à ${fmt(se.zMin, 0)} m d'altitude, ${fmt(se.ecart, 0)} m au-dessus du cours d'eau permanent le plus proche (${se.nom}, à ${fmt(se.dist)} m, ${fmt(se.zEau, 0)} m) : le débordement ne l'atteint pas. Le ruissellement est un autre sujet.`, se.source || 'BD TOPO et RGE ALTI (IGN), Géorisques', '');
  else if ((risques.azi || []).length) add('Eau', inondAdresse ? 'majeur' : 'mineur', `${inondAdresse ? 'Zone inondable connue' : 'Atlas des zones inondables sur la commune'} : ${risques.azi.map(a => a.nom).join(', ')}`, inondAdresse ? "L'atlas des zones inondables et le rapport à l'adresse concordent : plancher bas surélevé et pas de sous-sol habitable à prévoir." : `Un atlas des zones inondables couvre une partie de la commune, mais le rapport Géorisques ne place pas cette adresse en zone inondable${c && c.dist <= 50 ? ` ; un cours d'eau passe à ${c.dist} m` : ''}.`, 'Géorisques, atlas des zones inondables', "Situer précisément la parcelle sur la carte de l'aléa et caler le rez-de-chaussée au-dessus des plus hautes eaux.");

  // --- Agent relief ---
  if (ter) {
    if (ter.pente >= 10) add('Relief', 'majeur', `Terrain en pente : ${fmt(ter.pente, 1)} %`, `${fmt(ter.denivele, 1)} m de dénivelé sur la parcelle, l'eau s'écoule vers ${ter.sensEauTexte}.`, 'RGE ALTI (IGN)', "Implanter les bâtiments parallèles aux courbes de niveau et utiliser la pente pour un parking semi-enterré côté aval.");
    else if (ter.pente >= 4) add('Relief', 'mineur', `Pente modérée : ${fmt(ter.pente, 1)} %`, `${fmt(ter.denivele, 1)} m de dénivelé, l'eau s'écoule vers ${ter.sensEauTexte}.`, 'RGE ALTI (IGN)', "Prévoir la gestion des eaux pluviales à la parcelle côté aval.");
    else add('Relief', 'info', `Terrain plat : ${fmt(ter.pente, 1)} %`, `${fmt(ter.denivele, 1)} m de dénivelé seulement.`, 'RGE ALTI (IGN)');
  }

  // --- Agent risques et sols ---
  // --- Ruissellement : arrêtés CatNat, rapport à l'adresse, relief, études publiques ---
  const ru = ctx.ruiss;
  const cn = (risques.catnat || []).filter(x => /inond|coul|boue|ruissel/i.test(x.risque));
  if (cn.length) {
    const mer = cn.some(x => /submersion|vagues|chocs m[ée]caniques|mar[ée]e/i.test(x.risque));
    const boueSeule = cn.every(x => /boue/i.test(x.risque) && !/inondation/i.test(x.risque));
    const recents = cn.filter(x => +x.debut.slice(-4) >= new Date().getFullYear() - 15).length;
    const quoi = mer ? 'submersion marine ou inondation' : boueSeule ? 'coulées de boue' : 'inondation ou coulée de boue';
    const signeIci = ru?.traverse || ru?.axeProche || inondAdresse || ((risques.azi || []).length > 0 && !auDessus);
    add('Eau', (recents >= 2 || cn.length >= 3) && signeIci ? 'majeur' : 'mineur', `${cn.length} arrêté(s) de catastrophe naturelle (${quoi}) sur la commune`,
      `Événements reconnus : ${cn.slice(0, 4).map(x => x.debut).join(', ')}${cn.length > 4 ? ' et avant' : ''}${recents ? `, dont ${recents} dans les 15 dernières années` : ''}. Ils concernent la commune, pas forcément ce terrain : il faut les localiser.`,
      'Géorisques, arrêtés CatNat (GASPAR)', mer ? "Demander la cote de référence marine (PPR littoral ou porter à connaissance) et caler le plancher habitable au-dessus." : boueSeule ? "Demander en mairie l'emprise des coulées passées, protéger le côté amont et caler les seuils au-dessus du terrain naturel." : "Demander en mairie les rues touchées lors de ces événements ; si le terrain l'a été, plancher bas surélevé et pas de sous-sol.");
  }
  const nappe = (risques.adresse || []).find(x => /nappe/i.test(x.libelle));
  if (nappe && /existant/i.test(nappe.adresse || '')) add('Eau', 'mineur', 'Remontée de nappe possible à cette adresse', "Le rapport Géorisques signale un risque de remontée de nappe : caves et sous-sols peuvent être inondés.", 'Géorisques, rapport « mes risques »', 'Éviter les sous-sols ou prévoir un cuvelage.');
  if (ru?.traverse) add('Eau', 'majeur', `Un axe de ruissellement traverse le terrain (bassin amont ≈ ${String(ru.axeProche.bassin_ha).replace('.', ',')} ha)`, "Calculé sur le relief : l'eau de pluie converge vers un talweg qui passe sur le terrain.", 'RGE ALTI (IGN), calcul des écoulements', "Laisser ce passage libre (jardin, noue), implanter les bâtiments de part et d'autre et surélever les seuils.");
  else if (ru?.axeProche) add('Eau', 'mineur', `Axe de ruissellement à ${ru.axeProche.distance} m du terrain`, "Calculé sur le relief : un talweg passe tout près, l'eau peut déborder vers le terrain lors d'un orage.", 'RGE ALTI (IGN), calcul des écoulements', 'Vérifier sur place le sens des écoulements et protéger le côté exposé.');
  if (ru?.cuvetteProche) add('Eau', 'mineur', 'Point bas (cuvette) sur ou près du terrain', "L'eau peut y stagner après un orage.", 'RGE ALTI (IGN), calcul des écoulements', "Ne pas implanter de logement au point bas, y prévoir un bassin ou une noue d'infiltration.");
  for (const e of (ctx.etudes || []).slice(0, 2)) add('Eau', cn.length ? 'mineur' : 'info', `${cn.length ? 'Ruissellement documenté sur la commune' : 'Étude publique'} : ${e.titre}`, `${e.auteurs ? e.auteurs + ', ' : ''}${e.annee || ''}. À lire pour situer le terrain par rapport aux zones touchées.`, `HAL : ${e.url}`);

  const rga = risques.rga?.codeExposition;
  if (rga === '3') add('Risques', 'majeur', 'Argiles : exposition forte', "Retrait-gonflement des argiles : étude géotechnique obligatoire à la vente du terrain et fondations adaptées.", 'Géorisques, RGA', "Commander une étude G1 tôt et budgéter des fondations plus profondes.");
  else if (rga === '2') add('Risques', 'mineur', 'Argiles : exposition moyenne', "Étude géotechnique obligatoire à la vente du terrain, fondations à adapter.", 'Géorisques, RGA', "Commander une étude G1 avant l'offre.");
  if ((risques.cavites || []).length) add('Risques', (risques.adresse || []).some(x => /cavit|effondr|mouvement/i.test(x.libelle) && /existant|concern/i.test(x.adresse || '')) ? 'majeur' : 'mineur', `${risques.cavites.length} cavité(s) souterraine(s) à moins de 500 m`, "Carrières, caves ou effondrements possibles : sondages à prévoir.", 'Géorisques, cavités', "Faire réaliser des sondages avant de fixer l'implantation.");
  const sis = /(\d)/.exec(risques.sismicite || '')?.[1];
  if (sis === '5') add('Risques', 'majeur', 'Sismicité 5 (forte)', "Règles parasismiques les plus exigeantes de France (Eurocode 8) : structure, fondations et hauteur en dépendent, avec un surcoût de structure sensible.", 'Géorisques, zonage sismique', "Associer un bureau d'études structure dès l'esquisse et budgéter le surcoût parasismique.");
  else if (sis === '4') add('Risques', 'mineur', 'Sismicité 4 (moyenne)', "Règles parasismiques obligatoires pour les logements collectifs (Eurocode 8) : contrôle technique et attestation au dépôt du permis.", 'Géorisques, zonage sismique', "Prévoir l'attestation parasismique au permis et une structure régulière.");
  else if (sis === '3') add('Risques', 'info', 'Sismicité 3 (modérée)', "Règles parasismiques pour les logements collectifs.", 'Géorisques, zonage sismique');
  if (String(risques.radon) === '3') add('Risques', 'mineur', 'Potentiel radon élevé (catégorie 3)', "Le radon, gaz naturel du sous-sol, s'accumule dans les pièces basses : information obligatoire des acquéreurs et précautions de construction.", 'Géorisques (IRSN), potentiel radon', "Dalle étanche sur vide sanitaire ventilé et ventilation des pièces basses.");
  for (const t of risques.techno || []) {
    const ici = /existant|concern|pr[ée]sent/i.test(t.adresse || '') && !/non concern|inexistant|absent/i.test(t.adresse || '');
    if (/pollution|sol/i.test(t.libelle)) add('Risques', ici ? 'mineur' : 'info', `Pollution des sols : ${ici ? 'site connu à cette adresse ou tout près' : 'sites connus sur la commune'}`, `${t.libelle} : ${t.adresse || t.commune || ''}. Ancienne activité industrielle ou artisanale (BASIAS, BASOL, secteurs d'information sur les sols).`, 'Géorisques, rapport « mes risques »', ici ? "Commander un diagnostic de pollution (étude historique puis sondages) avant l'offre, et budgéter l'évacuation des terres." : '');
    else if (/canalisation|mati[eè]res dangereuses/i.test(t.libelle)) add('Risques', ici ? 'mineur' : 'info', `Canalisation de matières dangereuses ${ici ? 'à proximité du terrain' : 'sur la commune'}`, `${t.libelle} : ${t.adresse || t.commune || ''}. Gaz ou hydrocarbures sous pression : servitude d'utilité publique avec des distances où les immeubles sont limités.`, 'Géorisques, rapport « mes risques »', ici ? "Demander à l'exploitant la bande d'effets et vérifier la servitude I1 ou I3 au Géoportail." : '');
    else if (/ICPE|install|industri|seveso|nucl[ée]aire|technolog/i.test(t.libelle) && ici) add('Risques', /seveso|PPRT|nucl/i.test(t.libelle) ? 'majeur' : 'mineur', `${t.libelle} à proximité`, `Statut à l'adresse : ${t.adresse}.`, 'Géorisques, rapport « mes risques »', "Vérifier le périmètre de danger (PPRT) et les nuisances.");
  }
  if (gpu.littoral) add('Règlement', z.typezone === 'U' ? 'mineur' : 'majeur', 'Commune littorale : loi Littoral', "L'urbanisation nouvelle doit se faire en continuité des agglomérations et villages ; dans la bande des 100 m du rivage hors zone urbanisée, toute construction est interdite ; dans les espaces proches du rivage, l'extension doit rester limitée.", 'API Carto, communes littorales', "Situer le terrain par rapport au rivage (bande des 100 m, espaces proches) et à l'enveloppe urbaine existante.");
  if (dom) {
    add('Risques', 'mineur', 'Outre-mer : vents cycloniques', "Les règles de construction paracycloniques s'appliquent (toitures, menuiseries, ancrages).", 'Règles de construction outre-mer', "Prévoir les règles paracycloniques dans le chiffrage de la structure et des menuiseries.");
    if (gpu.littoral) add('Règlement', 'mineur', 'Zone des 50 pas géométriques (à vérifier)', "Sur le littoral des Antilles, de la Réunion et de la Guyane, une bande d'environ 81 m depuis le rivage appartient en principe à l'État : on ne peut y construire qu'après cession ou autorisation.", 'Code général de la propriété des personnes publiques (L5111-1)', "Vérifier auprès de la DEAL que la parcelle est hors de la zone des 50 pas.");
  }
  const alt = ter?.zmin;
  const montDep = ['04', '05', '06', '09', '15', '2A', '2B', '38', '48', '64', '65', '66', '73', '74'].includes(dep);
  const isole = ds && ds.n100 < 3 && !ds.sur;
  if (!dom && alt >= 700 || montDep && alt >= 500 || dom && alt >= 400 && dep === '974') add('Règlement', isole && (gpu.rnu || gpu.cc) ? 'majeur' : 'mineur', 'Loi Montagne probable (à vérifier)', `Terrain à ${fmt(alt)} m d'altitude : la commune est probablement en zone de montagne. L'urbanisation doit se faire en continuité des bourgs, villages, hameaux et groupes de constructions existants (L122-5), et les terres agricoles sont protégées.${ds ? ` Ici, ${nbTxt} : ${isole ? 'le terrain paraît en discontinuité, construction nouvelle très incertaine' : 'la continuité avec le bâti existant paraît assurée'}.` : ''}`, 'Altitude RGE ALTI, estimation à confirmer', "Vérifier le classement en zone de montagne et la continuité avec le bâti existant.");

  // --- Protections naturelles (INPN, API Carto nature) ---
  const nat = ctx.nature;
  if (nat) {
    const noms = k => [...new Set((nat[k] || []).map(x => x.nom).filter(Boolean))];
    const pn = noms('pn');
    const coeur = [...new Set((nat.pn || []).filter(x => /c(?:oe|œ)ur/i.test(`${x.nom} ${x.id}`) || !/adh[ée]sion|aa_/i.test(`${x.nom} ${x.id}`)).map(x => x.nom))];
    if (coeur.length) add('Nature', 'bloquant', `Cœur de parc national : ${coeur.join(', ').replace(/\s*\[.*?\]/g, '')}`, "Dans le cœur d'un parc national, toute construction nouvelle est interdite sauf autorisation spéciale du directeur du parc, rarement accordée pour du logement.", 'INPN, parcs nationaux (API Carto)', "Viser un terrain hors du cœur, dans l'aire d'adhésion.");
    if (!coeur.length && pn.length) add('Nature', 'info', `Aire d'adhésion du parc national : ${pn.join(', ').replace(/\s*\[.*?\]/g, '')}`, "La commune a adhéré à la charte du parc : pas d'interdiction, mais le PLU et les projets doivent la respecter.", 'INPN, parcs nationaux (API Carto)');
    for (const n of noms('rnn').concat(noms('rnr'))) add('Nature', 'bloquant', `Réserve naturelle : ${n}`, "Les travaux qui modifient l'état ou l'aspect des lieux sont interdits ou soumis à autorisation spéciale.", 'INPN, réserves naturelles (API Carto)', 'Viser un autre terrain.');
    const n2000 = [...noms('natura-habitat'), ...noms('natura-oiseaux')];
    if (n2000.length) add('Nature', 'mineur', `Site Natura 2000 : ${[...new Set(n2000)].join(', ')}`, "Le terrain est dans un site Natura 2000 : selon le projet, une évaluation des incidences peut être demandée avec le permis.", 'INPN, Natura 2000 (API Carto)', "Vérifier si le projet figure sur les listes de la préfecture et prévoir un pré-diagnostic écologique.");
    if (noms('pnr').length) add('Nature', 'info', `Parc naturel régional : ${noms('pnr').join(', ')}`, "La charte du parc encadre le PLU (paysage, densité, matériaux) ; le parc peut donner un avis sur les projets.", 'INPN, parcs naturels régionaux (API Carto)');
    if (noms('znieff1').length) add('Nature', 'mineur', `ZNIEFF de type 1 : ${noms('znieff1').join(', ')}`, "Zone d'intérêt écologique reconnu : pas d'interdiction en soi, mais un projet qui détruit des espèces protégées peut être refusé ou exiger une dérogation.", 'INPN, ZNIEFF (API Carto)', 'Faire un inventaire faune-flore avant de fixer le projet.');
    else if (noms('znieff2').length) add('Nature', 'info', `ZNIEFF de type 2 : ${noms('znieff2').join(', ')}`, 'Grand ensemble naturel riche : à prendre en compte dans le volet paysager.', 'INPN, ZNIEFF (API Carto)');
  }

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
  if ((inondAdresse || (c && c.dist <= 30)) && rules.stationnement > 0) add('Croisement', 'majeur', 'Eau et parking enterré',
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
    // Immeuble collectif, ou bâti dense en usage : la maîtrise foncière devient le sujet (une maison seule se rachète d'un bloc)
    const occupe = (ex.logements || 0) >= 2 || (ex.logements !== 1 && ex.emprise > 0.35 * parcelArea && ex.niveauxMax >= 3) || ((ex.usages || []).some(u => /Commercial|Tertiaire|Industriel/i.test(u)) && ex.sdp > 500);
    if (occupe) add('Existant', (ex.logements || 0) >= 3 || !ex.logements ? 'majeur' : 'mineur', `Terrain occupé${ex.logements ? ` : ${ex.logements} logements existants` : ` : ${fmt(ex.sdp)} m² de plancher existants`}`,
      `Le terrain porte un immeuble en usage (${(ex.usages || []).join(', ').toLowerCase() || 'usage inconnu'}). Avant tout projet il faut maîtriser le foncier : copropriété à racheter en entier, locataires à reloger, commerces avec bail. C'est souvent ce qui décide, plus que le PLU.`,
      'BD TOPO (IGN), bâtiments', psmv ? "Viser la réhabilitation de l'immeuble (et une surélévation si le PSMV l'autorise), pas la démolition." : "Viser d'abord la réhabilitation ou la surélévation ; la démolition-reconstruction suppose d'acheter tous les lots et de reloger.", { occupe: true });
    if (psmv && occupe) add('Existant', 'majeur', 'Démolition exclue a priori (secteur sauvegardé)', "Dans un PSMV, les immeubles anciens sont presque tous à conserver : le scénario de construction neuve n'est qu'un calcul théorique.", 'PSMV', "Partir de l'immeuble existant : réhabilitation, changement de destination, surélévation si autorisée.", { psmv: true });
    if (rules.ces > 0 && !/défaut|valeur type/i.test(rules.cesSource || '') && ex.emprise > parcelArea * rules.ces / 100 * 1.02) add('Existant', psmv ? 'mineur' : 'majeur', "Le bâti existant dépasse l'emprise autorisée",
      `${fmt(ex.emprise)} m² au sol aujourd'hui pour ${fmt(parcelArea * rules.ces / 100)} m² autorisés (${rules.ces} %). Une reconstruction devrait être plus petite au sol.`, 'BD TOPO + règlement (emprise)',
      "Garder le bâtiment et le réhabiliter ou le surélever : les travaux qui n'aggravent pas l'écart à la règle restent possibles. Une démolition-reconstruction perd ce droit acquis.");
    if (best && best.sdp < ex.sdp * 0.95) add('Existant', occupe || psmv ? 'mineur' : 'majeur', 'Démolir pour reconstruire ferait perdre de la surface',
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
    if (nbDef >= 2) add('Implantation', 'mineur', 'Volume non calculé : règles non lues', `Avec les règles par défaut retenues, aucun bâtiment ne tient. Ce n'est pas une conclusion : il faut les vraies règles de la zone. ${cause}`, 'Moteur d\'implantation, règles par défaut', "Saisir les règles de la zone dans l'onglet Règles.", { fiabilite: true });
    else add('Implantation', ex?.emprise > 0 ? 'majeur' : 'bloquant', 'Aucun bâtiment neuf ne tient dans la parcelle avec ces règles',
      `${cause} Le calcul suppose le terrain libre : il ne tient pas compte du bâti existant, qui peut être conservé.`,
      'Moteur d\'implantation, règles retenues',
      sr < 20 ? "Vérifier les reculs dans l'onglet Règles (beaucoup de PLU autorisent l'implantation sur limite ou à l'alignement), ou envisager un regroupement avec la parcelle voisine." : "Vérifier sur le plan de zonage l'emprise exacte de la prescription qui couvre le terrain.");
  }
  if (best) add('Synthèse', 'info', `Jusqu'à environ ${fmt(best.sdp)} m² de surface de plancher`, `${best.nbBlocs} bâtiment(s), ${best.niveaux} niveaux (R+${best.niveaux - 1}), ${fmt(best.emprise)} m² d'emprise au sol, ${Math.round(best.gap)} m entre bâtiments.`, 'Moteur d\'implantation, règles retenues');
  if (best && rules.combles) add('Synthèse', 'info', 'Un niveau de combles possible en plus', `La hauteur est donnée au faîtage (${fmt(rules.hauteurFaitage, 1)} m) : sous un toit en pente, un niveau de combles aménageables s'ajoute aux ${best.niveaux} niveaux comptés. Il n'est pas inclus dans la surface affichée.`, 'Règlement, hauteur', "Compter environ 60 % d'un étage en surface utile sous les combles.");
  // Stationnement exigé par le règlement pour le volume calculé : nombre de places, sous-sol imposé, place qu'il prend sur le terrain
  if (best && best.cle !== 'maisons' && (rules.stationnementPaliers?.length || rules.stationnement > 0)) {
    const nbLog = Math.max(1, Math.round(best.sdp * 0.88 / 60));
    const soc = socialExige(rules, nbLog, best.sdp);
    const st = placesExigees(rules, best.sdp, nbLog, soc.nb || 0);
    const surface = st.places - (st.sousSol || 0);
    const libre = Math.max(0, parcelArea - best.emprise - parcelArea * (rules.pleineTerre || 0) / 100);
    const manque = surface * 25 > libre;
    if (st.places) add('Programme', st.sousSol || manque ? 'majeur' : 'mineur', `Stationnement : ${st.places} places exigées${st.sousSol ? `, dont ${st.sousSol} en sous-sol` : ''}`,
      `Pour environ ${fmt(best.sdp)} m² de plancher (${nbLog} logements${soc.nb ? `, dont ${soc.nb} sociaux` : ''}) : ${st.detail}${rules.stationnementSousSol ? `, ${rules.stationnementSousSol.pct} % des places en sous-sol au-delà de ${rules.stationnementSousSol.seuil} m²` : ''}. ${surface > 0 ? `Les ${surface} places en surface prennent environ ${fmt(surface * 25)} m² avec la circulation, pour ${fmt(libre)} m² libres hors bâtiment et pleine terre${manque ? ' : elles ne tiennent pas' : ''}.` : ''}`,
      rules.stationnementSource || 'Règlement', st.sousSol ? `Un sous-sol coûte environ 25 000 € par place${S_eau(ctx) ? ' et la présence d\'eau le complique' : ''} : comparer avec un programme plus petit, sous le seuil de ${fmt(rules.stationnementSousSol.seuil)} m².` : manque ? 'Réduire le programme ou prévoir du stationnement couvert dans le volume.' : '');
  }

  return out.sort((a, b) => G[a.gravite] - G[b.gravite]);
}

// Plans de prévention des risques : le type se lit dans le nom de la servitude
export function pprTypes(sup) {
  const pm1 = (sup || []).filter(s => (s.properties.suptype || '').toUpperCase() === 'PM1');
  if (!pm1.length) return [];
  const T = [
    ['inondation', /inond|crue|submersion|PPRI|PPRL|littora|ruissel|torrent/i, 'majeur', "Plan de prévention des risques d'inondation", "Selon la zone du PPR (rouge, bleue…), la construction est interdite ou soumise à une cote de plancher et à des interdictions (sous-sols).", "Situer la parcelle sur le zonage du PPR et relever la cote de référence."],
    ['argiles', /argile|retrait|gonflement|s[ée]cheresse/i, 'mineur', 'Plan de prévention du risque argiles', "Le PPR impose des dispositions constructives (fondations profondes, chaînages, éloignement des arbres), pas d'interdiction de construire.", "Commander l'étude géotechnique G1 puis G2 et suivre les prescriptions du PPR."],
    ['mouvement', /mouvement|glissement|[ée]boulement|chute|cavit|effondrement|falaise|terrain/i, 'majeur', 'Plan de prévention des mouvements de terrain', "Selon la zone, construction interdite ou soumise à une étude géotechnique et à des prescriptions.", "Situer la parcelle sur le zonage du PPR et commander une étude de sol adaptée."],
    ['avalanche', /avalanche/i, 'majeur', 'Plan de prévention des risques avalanches', "En zone rouge, aucune construction nouvelle ; en zone bleue, façades et ouvertures renforcées côté pente.", "Situer la parcelle sur le zonage du PPR avant toute esquisse."],
    ['incendie', /incendie|feux? de for[eê]t/i, 'majeur', 'Plan de prévention des risques incendie de forêt', "Débroussaillement, accès pompiers et parfois interdiction de construire selon la zone.", "Vérifier la zone du PPRIF et les obligations de débroussaillement."],
    ['technologique', /technolog|PPRT|industri/i, 'majeur', 'Plan de prévention des risques technologiques', "Autour d'un site industriel : constructions interdites ou renforcées selon la zone.", "Situer la parcelle sur le zonage du PPRT."],
    ['minier', /minier|mine/i, 'majeur', 'Plan de prévention des risques miniers', "Affaissements ou effondrements possibles : constructions encadrées.", "Situer la parcelle sur le zonage du PPRM."],
    ['séisme', /s[ée]ism/i, 'mineur', 'Plan de prévention du risque sismique', "Règles de construction parasismiques renforcées.", "Associer un bureau d'études structure."],
  ];
  const out = [], vus = new Set();
  for (const s of pm1) {
    const nom = s.properties.nomsuplitt || '';
    const t = T.find(x => x[1].test(nom));
    const k = t ? t[0] : 'autre';
    if (vus.has(k)) continue; vus.add(k);
    out.push(t ? { type: k, nom, gravite: t[2], titre: t[3], detail: t[4], parade: t[5] }
      : { type: 'autre', nom, gravite: 'majeur', titre: 'Plan de prévention des risques', detail: `Un PPR s'applique${nom ? ` (${nom})` : ''} : selon la zone, la construction est interdite ou soumise à prescriptions.`, parade: 'Lire le règlement du PPR et situer la parcelle sur son zonage.' });
  }
  return out;
}

const S_eau = ctx => !!(ctx?.risques?.nappe || (ctx?.eau || []).some(e => e.dist <= 30));

// ---------- Bilan promoteur (compte à rebours) ----------
export const DEFAULT_BILAN = {
  prixNeufM2: null, coutTravauxM2: 1900, shabRatio: 0.88, tailleLogement: 60,
  coutPlaceSousSol: 25000, coutPlaceSurface: 3000, partSousSol: 1, honorairesTech: 10, honorairesMOA: 5, commercialisation: 4, financier: 2,
  valeurTA: 892, tauxTA: 5, marge: 8, fraisAcquisition: 7.5,
  prixSocialM2: 2300, // prix de vente HT d'un logement social à un bailleur (VEFA), €/m² habitable
  vrdCollectifPct: 4, // VRD, branchements et raccordements d'un immeuble, en % des travaux
  coutMaisonM2: 1400, // maison neuve en individuel groupé, €/m² SDP
  vrdLot: 18000, // par maison : voirie interne, réseaux, branchements eau, électricité, assainissement
  primeNeufMaison: 15, // une maison neuve se vend plus cher que la médiane de l'ancien (%)
};

// typo : 'maisons' (individuel groupé, nbLots maisons) ou 'collectif'
export function bilan(sdp, rules, prixDVF, idf, p = {}) {
  const P = { ...DEFAULT_BILAN, valeurTA: idf ? 1011 : 892, ...Object.fromEntries(Object.entries(p).filter(([k, v]) => k in DEFAULT_BILAN && v != null)) };
  const ou = prixDVF?.rayon > 600 ? ` à moins de ${fmt(prixDVF.rayon / 1000, 1)} km` : '';
  const mais = p.typo === 'maisons';
  let prixNeuf, prixSource;
  if (P.prixNeufM2) { prixNeuf = P.prixNeufM2; prixSource = P.prixNeufSource || 'saisi'; }
  else if (mais && prixDVF?.maisons) { prixNeuf = Math.round(prixDVF.maisons.median * (1 + P.primeNeufMaison / 100)); prixSource = `médiane DVF des maisons + ${P.primeNeufMaison} % pour le neuf (${prixDVF.maisons.n} ventes${ou})`; }
  else if (prixDVF?.appartementsNeufs) { prixNeuf = prixDVF.appartementsNeufs.median; prixSource = `médiane DVF des ventes en VEFA (${prixDVF.appartementsNeufs.n} ventes${ou})`; }
  else if (prixDVF?.appartements) { prixNeuf = Math.round(prixDVF.appartements.median * 1.2); prixSource = `médiane DVF de l'ancien + 20 % (${prixDVF.appartements.n} ventes${ou})`; }
  else if (prixDVF?.maisons) { prixNeuf = Math.round(prixDVF.maisons.median * 1.1); prixSource = `pas assez de ventes d'appartements : médiane DVF des maisons + 10 % (${prixDVF.maisons.n} ventes${ou})`; }
  if (!sdp || !prixNeuf) return null;
  const typo = mais ? 'maisons' : 'collectif';
  const shab = sdp * (mais ? 0.9 : P.shabRatio);
  const nbLog = mais ? Math.max(1, p.nbLots || Math.round(shab / 100)) : Math.max(1, Math.round(shab / P.tailleLogement));
  // la part sociale ne s'applique qu'au-delà du seuil fixé par le règlement (nombre de logements ou surface de plancher)
  // logements sociaux : tableau par taille de programme, ou taux au-delà d'un seuil (nombre de logements ou surface)
  const soc = p.logementsSociaux != null ? { nb: p.logementsSociaux } : socialExige(rules, nbLog, sdp);
  const nbSoc = Math.min(nbLog, soc.nb || 0);
  const shabSoc = shab * nbSoc / nbLog, shabLibre = shab - shabSoc;
  const caTTC = shabLibre * prixNeuf + shabSoc * P.prixSocialM2 * 1.1, caHT = shabLibre * prixNeuf / 1.2 + shabSoc * P.prixSocialM2;
  // maisons : stationnement sur la parcelle (garage ou place extérieure), pas de sous-sol
  const st = mais ? { places: 0, sousSol: 0 } : p.places != null ? { places: p.places, sousSol: p.placesSousSol ?? null } : placesExigees(rules, sdp, nbLog, nbSoc);
  const places = st.places;
  // places en sous-sol : celles que le règlement impose, sinon la part saisie (toutes par défaut)
  const nbSousSol = p.partSousSol != null ? Math.ceil(places * p.partSousSol) : st.sousSol != null ? st.sousSol : Math.ceil(places * P.partSousSol);
  const bati = mais ? sdp * P.coutMaisonM2 : sdp * P.coutTravauxM2;
  const parking = nbSousSol * P.coutPlaceSousSol + (places - nbSousSol) * P.coutPlaceSurface;
  const vrd = mais ? nbLog * P.vrdLot : (bati + parking) * P.vrdCollectifPct / 100;
  const travaux = bati + parking + vrd;
  const honoTech = travaux * P.honorairesTech / 100;
  // taxe d'aménagement : abattement de 50 % sur les 100 premiers m² de chaque résidence principale
  const baseTA = mais ? sdp - Math.min(sdp, nbLog * 100) * 0.5 : sdp;
  const ta = baseTA * P.valeurTA * (P.tauxTA + 2.5) / 100; // part communale + départementale (2,5 %)
  const moa = caHT * P.honorairesMOA / 100, com = caHT * P.commercialisation / 100, fin = caHT * P.financier / 100;
  const marge = caHT * P.marge / 100;
  const charge = caHT - marge - travaux - honoTech - ta - moa - com - fin;
  const prixTerrain = charge / (1 + P.fraisAcquisition / 100);
  // Garde-fous : un bilan négatif ou démesuré ne se lit pas comme un prix
  let alerte = null;
  if (prixTerrain <= 0) alerte = 'non-rentable';
  else if (p.parcelArea && prixTerrain / p.parcelArea > Math.max(3000, prixNeuf * 1.5)) alerte = 'improbable';
  else if (p.reglesParDefaut) alerte = 'regles-defaut';
  return {
    P, typo, prixNeuf, shab, shabSoc, nbLog, nbSoc, places, nbSousSol, detailPlaces: st.detail, caTTC, caHT, bati, parking, vrd, travaux, honoTech, ta, moa, com, fin, marge, charge, prixTerrain, alerte, prixSource,
    rayon: prixDVF?.rayon || null,
  };
}

// Variante rurale : diviser en lots à bâtir et les vendre viabilisés (prix DVF des terrains à bâtir)
export function lotissement(nbLots, parcelArea, prixDVF, p = {}) {
  const T = prixDVF?.terrains; if (!T || !nbLots || nbLots < 2) return null;
  const P = { ...DEFAULT_BILAN, ...Object.fromEntries(Object.entries(p).filter(([k, v]) => k in DEFAULT_BILAN && v != null)) };
  const surfLot = parcelArea * 0.85 / nbLots; // 15 % pour la voirie et les espaces communs
  const prixLot = T.lot * Math.sqrt(surfLot / T.surface); // le prix d'un lot suit mal sa surface : on l'ajuste à la racine
  const ca = nbLots * prixLot / 1.2 * 1.05; // TVA sur la marge, approchée
  const vrd = nbLots * P.vrdLot;
  const etudes = ca * 0.08; // géomètre, bureau d'études, permis d'aménager
  const frais = ca * 0.06; // commercialisation, frais financiers
  const marge = ca * 0.10;
  const charge = ca - vrd - etudes - frais - marge;
  return { nbLots, surfLot, prixLot, ca, vrd, etudes, frais, marge, charge, prixTerrain: charge / (1 + P.fraisAcquisition / 100), ref: T };
}

// Quand rien n'est rentable, on dit pourquoi en une phrase
export function lectureBilans(bilans, lot, dvf) {
  const ok = (bilans || []).filter(b => b && b.prixTerrain > 0);
  if (ok.length || (lot && lot.prixTerrain > 0) || !(bilans || []).some(Boolean)) return null;
  const m = dvf?.maisons?.median, a = dvf?.appartements?.median;
  return `Aucun montage ne dégage de charge foncière : les prix du secteur (${m ? `maisons anciennes ${fmt(m)} €/m²` : ''}${m && a ? ', ' : ''}${a ? `appartements ${fmt(a)} €/m²` : ''}) restent sous le coût d'une construction neuve. Ici, la valeur du terrain vient plutôt d'une vente à des particuliers qui font construire, ou de la réhabilitation de l'existant. Si un prix de vente neuf plus élevé est connu localement, saisissez-le dans les hypothèses.`;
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
  const majV = maj.filter(c => !c.fiabilite); // la fiabilité des règles ne juge pas le terrain
  // une zone à urbaniser fermée n'est pas un refus : c'est une question de calendrier
  const verdict = bloq.length ? (bloq.every(c => /^Zone à urbaniser fermée/.test(c.titre)) ? 'difficile' : 'défavorable') : majV.length >= 4 ? 'difficile' : majV.length ? 'favorable sous conditions' : 'favorable';
  const phr = [];
  if (bloq.length) phr.push(`Point bloquant : ${bloq[0].titre.toLowerCase()}.`);
  if (best && !bloq.length) phr.push(`On peut viser environ ${fmt(best.sdp)} m² de surface de plancher sur ${best.niveaux} niveaux.`);
  else if (bloq.length && bloq.every(c => /^Zone à urbaniser fermée/.test(c.titre))) {
    // zone fermée : pas de règles de gabarit, le programme vient de l'OAP s'il y en a une
    const oap = constats.find(c => /logements(?: individuels| collectifs)? attendus/.test(c.titre));
    phr.push(oap ? `Si la zone s'ouvre, le programme est fixé par l'OAP : ${oap.titre.replace(/^[^:]*:\s*/, '')}.` : "Les règles de gabarit seront écrites à l'ouverture de la zone : aucun volume ne peut être calculé aujourd'hui.");
  }
  else if (best) phr.push(`Si ce point était levé, la géométrie permettrait environ ${fmt(best.sdp)} m² de surface de plancher.`);
  if (maj.length) phr.push(`${maj.length} point(s) majeur(s) à traiter, dont : ${maj.slice(0, 2).map(m => m.titre.toLowerCase()).join(' ; ')}.`);
  if (ex?.emprise > 0) phr.push(`Le terrain porte déjà environ ${fmt(ex.sdp)} m² de plancher${ex.logements ? ` (${ex.logements} logements)` : ''}.`);
  if (bil?.alerte === 'non-rentable') phr.push("À ce prix de vente, l'opération n'est pas rentable : le bilan ne dégage aucune charge foncière.");
  else if (bil?.alerte === 'improbable') phr.push('Le bilan donne un prix de terrain improbable : les règles retenues surestiment sans doute le volume.');
  else if (bil?.prixTerrain > 0) phr.push(`Le bilan indicatif supporte un prix de terrain d'environ ${fmt(bil.prixTerrain / 1000)} k€${bil.alerte === 'regles-defaut' ? ' (sur des règles par défaut)' : ''}.`);
  return {
    verdict, synthese: phr.join(' '),
    points_forts: constats.filter(c => c.gravite === 'info').map(c => c.titre),
    points_faibles: [...bloq, ...maj].map(c => c.titre),
    conseils: constats.filter(c => c.parade).map(c => ({ conseil: c.parade, pourquoi: c.titre, source: c.source })),
    verifications: constats.filter(c => c.fiabilite || /défaut|non lues|à vérifier/i.test(c.detail + c.titre)).map(c => c.titre),
  };
}
