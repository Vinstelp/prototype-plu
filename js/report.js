// Rapport imprimable (2 à 5 pages) : Découverte, Scan ou Pro
import { SOURCES } from './data.js?v=1796194476';

export function reportHTML(S, level, img, h) {
  const { esc, fmt, rulesBadge, RULE_FIELDS, SRC_KEY, annexeNom } = h;
  const p = S.parcel.properties, z = S.zone?.properties, s = S.picks[S.selIdx];
  const syn = S.synthAI || S.synth, d = S.gpu.details;
  const scan = level !== 'decouverte', pro = level === 'pro';
  const date = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const lvlName = { decouverte: 'Découverte', scan: 'Scan', pro: 'Pro' }[level];
  const cons = scan ? S.constats : S.constats.filter(c => c.gravite === 'bloquant' || c.gravite === 'majeur');
  const row = (a, b) => `<tr><td>${a}</td><td>${b}</td></tr>`;
  const k = v => `${fmt(v / 1000)} k€`;

  let html = `
  <h1>Faisabilité · parcelle ${esc(p.section)} ${esc(p.numero)}, ${esc(p.nom_com)}</h1>
  <div class="meta">${S.label ? esc(S.label) + ' · ' : ''}Référence ${esc(p.idu || '')} · Rapport ${lvlName} du ${date} · Analyse ${S.synthAI ? 'relue par Claude' : 'automatique'}</div>

  <h2>Réponse courte</h2>
  <p><b>${S.bloque ? `Zone ${esc(z.libelle)} : construction neuve en principe interdite${s ? ` (calcul théorique : ${fmt(s.sdp)} m² si la zone s'ouvrait)` : ''}.` : s ? `Environ ${fmt(s.sdp)} m² de surface de plancher, ${s.niveaux} niveaux (R+${s.niveaux - 1}), ${s.nbBlocs} bâtiment(s).` : "Pas de construction possible en l'état avec les règles retenues."}</b>
  Avis : <b>${esc(syn.verdict)}</b>.</p>
  <p>${esc(syn.synthese)}</p>
  <table>
    ${row('Surface du terrain', `${fmt(S.parcelArea)} m² (cadastre)`)}
    ${row('Document d\'urbanisme', esc(d?.title || S.gpu.docs[0]?.du_type || (S.gpu.rnu ? 'Règlement national d\'urbanisme' : 'non trouvé')))}
    ${row('Zone', z ? `${esc(z.libelle)}${z.libelong ? ' · ' + esc(z.libelong) : ''}` : '—')}
    ${row('Bâti existant', S.existant?.emprise ? `${fmt(S.existant.emprise)} m² au sol, ${S.existant.niveauxMax} niveau(x), environ ${fmt(S.existant.sdp)} m² de plancher${S.existant.logements ? `, ${S.existant.logements} logement(s)` : ''} (BD TOPO)` : 'aucun repéré (BD TOPO)')}
    ${s ? row('Emprise au sol du scénario', `${fmt(s.emprise)} m² (${fmt(100 * s.emprise / S.parcelArea)} % du terrain)`) : ''}
    ${S.ter ? row('Relief', `pente ${fmt(S.ter.pente, 1)} %, dénivelé ${fmt(S.ter.denivele, 1)} m, l'eau s'écoule vers ${esc(S.ter.sensEauTexte)}`) : ''}
    ${S.bilan ? row('Prix maximum du terrain (indicatif)', `<b>${k(S.bilan.prixTerrain)}</b>`) : ''}
    ${row('Règles chiffrées', esc(rulesBadge()))}
  </table>
  ${img ? `<p><img src="${img}" alt="Carte de la parcelle et du scénario"></p><p class="src">Carte : parcelle (contour), zone constructible au sol (vert), bâtiments du scénario (orange), cours d'eau et sens de la pente (bleu). Fonds © IGN.</p>` : ''}

  <h2>${scan ? 'Contraintes et parades' : 'Contraintes majeures'}</h2>
  ${cons.length ? `<table><tr><th>Gravité</th><th>Constat</th><th>Parade</th><th>Source</th></tr>
    ${cons.map(c => `<tr><td>${esc(c.gravite)}</td><td><b>${esc(c.titre)}</b><br>${esc(c.detail)}</td><td>${esc(c.parade || '—')}</td><td class="src">${esc(c.domaine)} · ${esc(c.source)}</td></tr>`).join('')}</table>`
    : '<p>Aucune contrainte bloquante ou majeure détectée.</p>'}
  <h2>Autorisations déjà déposées</h2>
  ${S.permis?.ici?.length ? `<ul>${S.permis.ici.map(x => `<li>${esc(x.type || '')} ${esc(x.nature.toLowerCase())}, ${esc(x.date || '')}, ${esc(x.etat)}${x.logements ? `, ${x.logements} logement(s)` : ''} <span class="src">(n° ${esc(x.numero || '')})</span></li>`).join('')}</ul>` : `<p>${S.permis?.erreur ? 'Sitadel indisponible lors de l\'analyse.' : 'Aucune autorisation enregistrée sur la parcelle depuis 2013 (Sitadel).'}</p>`}
  ${syn.conseils?.length ? `<h2>Conseils</h2><ul>${syn.conseils.slice(0, scan ? 10 : 4).map(c => `<li><b>${esc(c.conseil)}</b> ${esc(c.pourquoi)} <span class="src">(${esc(c.source)})</span></li>`).join('')}</ul>` : ''}`;

  if (scan) {
    html += `
  <h2 class="pb">Règles retenues</h2>
  <p class="src">${esc(rulesBadge())}${S.reglementUrl ? ` · règlement : ${esc(S.reglementUrl)}${S.zp ? `, pages ${S.zp.debut} à ${S.zp.fin}` : ''}` : ''}</p>
  <table><tr><th>Règle</th><th>Valeur</th><th>Source</th></tr>
    ${RULE_FIELDS.map(([key, lab]) => `<tr><td>${esc(lab)}</td><td>${esc(S.rules[key] ?? '—')}</td><td class="src">${key === 'epaisseur' ? 'Hypothèse de calcul' : esc(S.rules[SRC_KEY[key] || key + 'Source'] || '')}</td></tr>`).join('')}
  </table>
  ${S.rules.interdits?.length ? `<p><b>Destinations interdites :</b> ${S.rules.interdits.map(esc).join(' ; ')}</p>` : ''}
  ${S.rules.notes ? `<p class="src">${esc(Array.isArray(S.rules.notes) ? S.rules.notes.join(' ') : S.rules.notes)}</p>` : ''}

  <h2>Contexte du terrain</h2>
  <table>
    ${row('Côtés sur rue', `${S.edges.filter(e => e.type === 'voie').length} sur ${S.edges.length}`)}
    ${row('Cours d\'eau à moins de 300 m', S.eau.length ? S.eau.slice(0, 3).map(e => `${esc(e.nom)} à ${e.dist} m${e.permanent ? '' : ' (intermittent)'}`).join(', ') : 'aucun')}
    ${row('Patrimoine protégé à moins de 150 m', S.patrimoine?.length ? S.patrimoine.map(x => `${esc(x.nom || x.libelle)} (${esc((x.libelle || '').toLowerCase())}) à ${x.dist} m`).join(', ') : 'aucun')}
    ${row('Servitudes', esc([...new Set(S.gpu.sup.map(x => `${(x.properties.suptype || '').toUpperCase()} ${x.properties.nomsuplitt || ''}`.trim()))].join(', ') || 'aucune'))}
    ${row('Prescriptions', esc([...new Set(S.gpu.prescriptions.map(x => x.properties.libelle || x.properties.txt))].join(', ') || 'aucune'))}
    ${S.risques?.rga ? row('Retrait-gonflement des argiles', esc(S.risques.rga.exposition || '—')) : ''}
    ${S.risques?.sismicite ? row('Sismicité', esc(S.risques.sismicite)) : ''}
  </table>
  ${syn.verifications?.length ? `<h2>À vérifier avant de s'engager</h2><ul>${syn.verifications.map(v => `<li>${esc(v)}</li>`).join('')}</ul>` : ''}`;
  }

  if (pro) {
    const b = S.bilan;
    html += `
  <h2 class="pb">Scénarios d'implantation</h2>
  ${S.picks.length ? `<table><tr><th>Scénario</th><th>Surface de plancher</th><th>Emprise</th><th>Niveaux</th><th>Bâtiments</th><th>Axe</th><th>Terrassement</th><th>Angle avec l'écoulement</th></tr>
    ${S.picks.map((x, i) => `<tr${i === S.selIdx ? ' style="font-weight:700"' : ''}><td>${esc(x.label)}</td><td>${fmt(x.sdp)} m²</td><td>${fmt(x.emprise)} m²</td><td>${x.niveaux}</td><td>${x.nbBlocs}</td><td>${x.axeAz}°</td><td>${fmt(x.terrassement)} m³</td><td>${fmt(x.barrageEau)}°</td></tr>`).join('')}</table>
  <p class="src">Méthode : parcelle réduite des reculs et des zones exclues, remplie de bâtiments de ${fmt(S.rules.epaisseur)} m d'épaisseur espacés selon la règle de distance, 18 orientations testées. Surface de plancher = emprise × niveaux × 0,9. Un angle faible avec l'écoulement laisse passer l'eau entre les bâtiments.</p>` : '<p>Aucune implantation possible avec les règles retenues.</p>'}

  <h2>Bilan promoteur (compte à rebours)</h2>
  ${b ? `<table>
    ${row(`Surface habitable vendue (${fmt(b.nbLog)} logements)`, `${fmt(b.shab)} m²`)}
    ${row(`Prix de vente (${esc(b.prixSource)})`, `${fmt(b.prixNeuf)} €/m²`)}
    ${row('Chiffre d\'affaires HT', k(b.caHT))}
    ${row(`Marge (${b.P.marge} %)`, '− ' + k(b.marge))}
    ${row(`Travaux (${fmt(b.P.coutTravauxM2)} €/m², ${b.places} places)`, '− ' + k(b.travaux))}
    ${row('Honoraires techniques', '− ' + k(b.honoTech))}
    ${row('Taxe d\'aménagement', '− ' + k(b.ta))}
    ${row('Gestion, commercialisation, frais financiers', '− ' + k(b.moa + b.com + b.fin))}
    ${row('Charge foncière admissible', k(b.charge))}
    ${row('<b>Prix maximum du terrain, hors frais</b>', `<b>${k(b.prixTerrain)}</b>`)}
  </table>
  <p class="src">Bilan indicatif, hors démolition, dépollution et surcoûts de fondations. Marché : ${S.dvf?.appartements ? `appartements anciens médiane ${fmt(S.dvf.appartements.median)} €/m² (${S.dvf.appartements.n} ventes depuis ${S.dvf.depuis})` : 'peu de ventes'}${S.dvf?.appartementsNeufs ? `, VEFA médiane ${fmt(S.dvf.appartementsNeufs.median)} €/m² (${S.dvf.appartementsNeufs.n} ventes)` : ''}, rayon 600 m.</p>`
    : '<p>Bilan impossible : pas de surface constructible ou pas de prix de référence.</p>'}`;
  }

  html += `
  <h2>Relecture : points de vigilance</h2>
  ${(() => { const l = S.relIA ? S.relIA.doutes : (S.controles || []); const ann = (S.annexes || []).filter(a => a.extraits?.length);
    return `${S.relIA ? `<p>${esc(S.relIA.resume)} <span class="src">(relecture Claude, confiance ${esc(S.relIA.confiance)})</span></p>` : '<p class="src">Contrôles de cohérence automatiques.</p>'}
    ${l.length ? `<table><tr><th>Niveau</th><th>Point</th><th>Pourquoi</th><th>Source</th></tr>${l.map(d => `<tr><td>${esc(d.gravite)}</td><td><b>${esc(d.point)}</b>${d.a_faire ? `<br>${esc(d.a_faire)}` : ''}</td><td>${esc(d.pourquoi)}</td><td class="src">${esc(d.source)}</td></tr>`).join('')}</table>` : '<p>Aucune incohérence repérée.</p>'}
    ${level !== 'decouverte' && ann.length ? `<p><b>Mentions dans les annexes du PLU :</b></p><ul class="src">${ann.map(a => a.extraits.map(x => `<li>${esc(annexeNom ? annexeNom(a.doc) : a.doc)}, p. ${x.page} (${esc(x.quoi)}) : « ${esc(x.texte.slice(0, 260))} »</li>`).join('')).join('')}</ul>` : ''}`; })()}

  <h2>Sources et limites</h2>
  <ul class="src">${Object.values(SOURCES).map(x => `<li>${esc(x.nom)} : ${esc(x.url)}</li>`).join('')}
    ${S.reglementUrl ? `<li>Règlement écrit : ${esc(S.reglementUrl)}</li>` : ''}
    <li>Données consultées le ${date}. ${S.errors.length ? 'Sources indisponibles lors de l\'analyse : ' + S.errors.map(esc).join(' ; ') + '.' : ''}</li>
  </ul>
  <p class="src">Ce rapport est une pré-étude automatique. Il ne remplace ni un certificat d'urbanisme opérationnel, ni l'avis d'un architecte ou d'un géomètre. Les règles qualitatives du PLU (aspect, OAP, règles graphiques détaillées) doivent être relues dans les pièces originales.</p>`;
  return html;
}
