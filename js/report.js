// Rapport imprimable, page par page, dans l'esprit de la planche de Jean :
// 1. planche de synthèse (paysage) ; 2. avis et parti d'aménagement (ce qu'on observe, ce qu'on en déduit) ;
// 3. volumétrie et scénarios argumentés ; 4. règles et contraintes avec parades ; 5. bilan, relecture et sources.
import { SOURCES, refTexte } from './data.js?v=1796210835';
import { plancheHTML, plan, axo, permisRecent } from './planche.js?v=1796210835';
import { axeTexte } from './parti.js?v=1796210835';

const angle180 = (a, b) => { const d = Math.abs(((a - b) % 180 + 180) % 180); return Math.min(d, 180 - d); };

export function reportHTML(S, level, img, h) {
  const { esc, fmt, rulesBadge, RULE_FIELDS, SRC_KEY, annexeNom } = h;
  const p = S.parcel.properties, z = S.zone?.properties;
  const syn = S.synthAI || S.synth, d = S.gpu.details;
  const P = S.partiIA || S.parti || { decisions: [], lecture: [], arbitrages: [], a_eviter: [] };
  const ri = P.recoIdx >= 0 ? P.recoIdx : S.selIdx, reco = S.picks[ri];
  const date = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const ref = `${p.nom_com} · ${refTexte(p, true)}`;
  const row = (a, b) => `<tr><td>${a}</td><td>${b}</td></tr>`;
  const k = v => `${fmt(v / 1000)} k€`;
  const ia = x => x ? '<span class="rp-tag">Raisonnement Claude</span>' : '<span class="rp-tag rp-tag-l">Raisonnement par règles, sans clé IA</span>';
  let n = 1;
  const page = (titre, body) => { n++; return `<section class="rp-page"><div class="rp-head"><span class="rp-code">${esc(ref)}</span><span class="rp-t">${titre}</span><span class="rp-n">${n}</span></div>${body}<div class="rp-foot">Pré-étude automatique du ${date}. Croquis de principe : ni plan de géomètre, ni validation du droit à construire.</div></section>`; };

  let html = S.picks ? plancheHTML(S) : '';
  if (level === 'planche') return html;

  // ---- Page 2 : avis et parti d'aménagement ----
  const verdictCls = /défavorable/.test(syn.verdict) ? 'rp-v-r' : /difficile|conditions/.test(syn.verdict) ? 'rp-v-o' : 'rp-v-g';
  html += page('Avis et parti d\'aménagement', `
    <div class="rp-avis"><div class="rp-verdict ${verdictCls}">${esc(syn.verdict)}</div>
      <div><p class="rp-lead">${S.bloque ? `${/^zone/i.test(z?.libelle || "") ? "" : "Zone "}${esc(z?.libelle)} : construction neuve en principe interdite.` : reco ? `Environ ${fmt(reco.sdp)} m² de surface de plancher, ${reco.niveaux} niveaux (R+${reco.niveaux - 1}), ${reco.nbBlocs} bâtiment(s).` : 'Pas de construction neuve possible avec les règles retenues.'}</p>
      <p>${esc(syn.synthese)}</p></div></div>
    <div class="rp-cle">${esc(P.phrase_cle || '')} ${ia(P.source === 'claude')}</div>
    <div class="rp-2">
      <div><h3>Implantation retenue</h3>${plan(S, 460, 380, { blocs: reco?.blocs, soleil: true })}
        <div class="pl-leg"><span><i style="background:#e0752d"></i>Bâtiments proposés</span><span><i class="h"></i>Reculs</span><span><i style="background:#d7eef9;border:1px solid #0e4c6e"></i>Constructible</span><span><i style="background:#c9cdd2"></i>Voisins</span></div></div>
      <div><h3>Ce qu'on observe, ce que ça change</h3><ol class="rp-obs">${(P.lecture || []).map(o => `<li><b>${esc(o.observation)}</b><br>${esc(o.consequence)} <span class="src">${esc(o.source)}</span></li>`).join('')}</ol></div>
    </div>
    <h3>Ce qu'on en déduit</h3>
    <table class="rp-dec"><tr><th>Sujet</th><th>Décision</th><th>Pourquoi</th></tr>
      ${(P.decisions || []).map(x => `<tr><td><b>${esc(x.theme)}</b></td><td>${esc(x.decision)}</td><td>${esc(x.parce_que)} <span class="src">${esc(x.source)}</span></td></tr>`).join('')}</table>
    ${P.arbitrages?.length || P.a_eviter?.length ? `<div class="rp-2">
      ${P.arbitrages?.length ? `<div class="rp-box"><h3>Arbitrages</h3><ul>${P.arbitrages.map(a => `<li>${esc(a)}</li>`).join('')}</ul></div>` : '<div></div>'}
      ${P.a_eviter?.length ? `<div class="rp-box rp-box-r"><h3>À éviter</h3><ul>${P.a_eviter.map(a => `<li><b>${esc(a.erreur)}</b> : ${esc(a.pourquoi)}</li>`).join('')}</ul></div>` : ''}</div>` : ''}`);
  if (level === 'decouverte') return html + sources();

  // ---- Page 3 : volumétrie et scénarios ----
  const max = Math.max(0, ...S.picks.map(x => x.sdp)), pente = S.ter?.pente || 0;
  const minT = Math.min(...S.picks.map(x => x.terrassement || 0));
  const pc = x => {
    const pour = [], contre = [];
    if (x.sdp >= max - 1) pour.push('la plus grande surface'); else contre.push(`${fmt(max - x.sdp)} m² de moins que le maximum`);
    if (pente >= 2 && x.barrageEau != null) (x.barrageEau <= 25 ? pour : x.barrageEau >= 60 ? contre : []).push(x.barrageEau <= 25 ? "l'eau passe entre les bâtiments" : "fait barrage à l'eau qui descend");
    if (pente >= 3 && x.terrassement <= minT) pour.push('le moins de terrassement');
    const sol = angle180(x.axeAz, 90);
    if (sol <= 25) pour.push('grandes façades au sud'); else if (sol >= 65) contre.push('façades est et ouest seulement');
    if (x.gradins) contre.push('étages hauts en gradins côté rue');
    return { pour, contre };
  };
  html += page('Volumétrie et scénarios', `
    <div class="rp-2 rp-2l">
      <div>${axo(S, reco?.etages, 520, 320, { enveloppe: true })}<p class="src">En bleu : enveloppe maximale (zone constructible montée à ${fmt(S.rules.hauteur, 1)} m). En clair : implantation retenue${reco ? ` (« ${esc(reco.label)} »)` : ''}. Voisins en gris (BD TOPO).</p></div>
      <div><h3>Pourquoi ce scénario</h3><p>${esc(P.pourquoi_scenario || '')}</p>
        <dl class="rp-kv">${reco ? `<dt>Surface de plancher</dt><dd>${fmt(reco.sdp)} m²</dd><dt>Emprise au sol</dt><dd>${fmt(reco.emprise)} m² (${fmt(100 * reco.emprise / S.parcelArea)} % du terrain)</dd><dt>Hauteur</dt><dd>${reco.niveaux} niveaux, ${fmt(reco.hauteur, 1)} m</dd><dt>Axe</dt><dd>${axeTexte(reco.axeAz)}</dd>${pente >= 2 ? `<dt>Écart avec l'écoulement</dt><dd>${fmt(reco.barrageEau)}°</dd>` : ''}` : ''}
        ${S.existant?.emprise ? `<dt>Existant</dt><dd>≈ ${fmt(S.existant.sdp)} m², ${S.existant.niveauxMax} niveaux</dd>` : ''}</dl></div>
    </div>
    <h3>Scénarios comparés</h3>
    <div class="rp-scs">${(pa => pa ? `<div class="rp-sc"><div class="pl-sct">Permis accordé</div><div class="rp-scm">${esc(pa.type)} n° ${esc(pa.numero)}, ${esc(pa.date)} : ${pa.logements || 1} logement(s), ${fmt(pa.surfHab)} m²${pa.surfaceTerrain ? ` sur ${fmt(pa.surfaceTerrain)} m² de terrain` : ''}</div><div class="rp-pour">+ déjà accepté par la mairie, valable 3 ans</div></div>` : '')(permisRecent(S))}${S.picks.map((x, i) => { const q = pc(x); return `<div class="rp-sc${i === ri ? ' rp-sc-on' : ''}"><div class="pl-sct">${'ABCD'[i]} · ${esc(x.label)}${i === ri ? ' · retenu' : ''}</div>${axo(S, x.etages, 220, 130, { small: true })}
      <div class="rp-scm">${fmt(x.sdp)} m² · ${x.niveaux} niv. · ${x.nbBlocs} bât. · axe ${axeTexte(x.axeAz)}</div>
      ${q.pour.length ? `<div class="rp-pour">+ ${q.pour.map(esc).join(', ')}</div>` : ''}${q.contre.length ? `<div class="rp-contre">− ${q.contre.map(esc).join(', ')}</div>` : ''}</div>`; }).join('')}
      ${S.existant?.emprise ? `<div class="rp-sc"><div class="pl-sct">Conserver l'existant</div>${axo(S, [], 220, 130, { small: true, existant: true })}<div class="rp-scm">≈ ${fmt(S.existant.sdp)} m² existants</div><div class="rp-pour">+ pas de démolition${reco && S.existant.sdp > reco.sdp ? ', plus de surface que le neuf' : ''}</div></div>` : ''}</div>
    <p class="src">Méthode : parcelle réduite des reculs et des zones exclues, remplie de bâtiments de ${fmt(S.rules.epaisseur)} m d'épaisseur, 18 orientations testées. Chaque orientation est notée sur la surface, l'écoulement de l'eau, le soleil, le terrassement et l'alignement sur la rue. Surface de plancher = surface des niveaux × 0,9.</p>`);

  // ---- Page 4 : règles et contraintes ----
  html += page('Règles et contraintes', `
    <table class="rp-t2"><tr><th>Règle</th><th>Valeur</th><th>Source</th></tr>
      ${RULE_FIELDS.map(([key, lab]) => `<tr><td>${esc(lab)}</td><td>${esc(S.rules[key] ?? '—')}</td><td class="src">${key === 'epaisseur' ? 'Hypothèse de calcul' : esc(S.rules[SRC_KEY[key] || key + 'Source'] || '')}</td></tr>`).join('')}</table>
    <p class="src">${esc(rulesBadge())}${S.reglementUrl ? ` · règlement : ${esc(S.reglementUrl)}${S.zp ? `, pages ${S.zp.debut} à ${S.zp.fin}` : ''}` : ''}</p>
    <h3>Contraintes et parades</h3>
    ${S.constats.length ? `<table class="rp-t2"><tr><th>Niveau</th><th>Constat</th><th>Parade</th></tr>
      ${S.constats.map(c => `<tr class="g-${esc(c.gravite)}"><td>${esc(c.gravite)}</td><td><b>${esc(c.titre)}</b><br>${esc(c.detail)} <span class="src">${esc(c.domaine)} · ${esc(c.source)}</span></td><td>${esc(c.parade || '—')}</td></tr>`).join('')}</table>` : '<p>Aucune contrainte relevée.</p>'}
    <div class="rp-2">
      <div><h3>Contexte</h3><table class="rp-t2">
        ${row('Document', esc(d?.title || S.gpu.docs[0]?.du_type || (S.gpu.rnu ? 'RNU' : 'non trouvé')))}
        ${row('Zone', z ? `${esc(z.libelle)}${z.libelong ? ' · ' + esc(z.libelong) : ''}` : '—')}
        ${row('Servitudes', esc([...new Set(S.gpu.sup.map(x => `${(x.properties.suptype || '').toUpperCase()} ${x.properties.nomsuplitt || ''}`.trim()))].join(', ') || 'aucune'))}
        ${row('Patrimoine à moins de 150 m', S.patrimoine?.length ? S.patrimoine.map(x => `${esc(x.nom || x.libelle)} à ${x.dist} m`).join(', ') : 'aucun')}
        ${row('Cours d\'eau', S.eau.length ? S.eau.slice(0, 2).map(e => `${esc(e.nom)} à ${e.dist} m`).join(', ') : 'aucun à moins de 300 m')}
        ${S.risques?.rga ? row('Argiles', esc(S.risques.rga.exposition || '—')) : ''}</table></div>
      <div><h3>Autorisations déjà déposées</h3>
        ${S.permis?.ici?.length ? `<ul>${S.permis.ici.map(x => `<li>${esc(x.type || '')} ${esc(x.nature.toLowerCase())}, ${esc(x.date || '')}, ${esc(x.etat)} <span class="src">n° ${esc(x.numero || '')}</span></li>`).join('')}</ul>` : `<p>${S.permis?.erreur ? 'Sitadel indisponible.' : 'Aucune sur la parcelle depuis 2013 (Sitadel).'}</p>`}
        ${img ? `<img src="${img}" alt="Carte de la parcelle">` : ''}</div>
    </div>`);

  // ---- Page 5 : bilan, relecture, sources ----
  const b = S.bilan;
  const l = S.relIA ? S.relIA.doutes : (S.controles || []); const ann = (S.annexes || []).filter(a => a.extraits?.length);
  html += page(level === 'pro' ? 'Bilan, relecture et sources' : 'Relecture et sources', `
    ${level === 'pro' ? `<h3>Bilan promoteur (compte à rebours)${S.picks[S.selIdx] ? `, scénario « ${esc(S.picks[S.selIdx].label)} »` : ''}</h3>
    ${b ? `<table class="rp-t2">
      ${row(`Surface habitable vendue (${fmt(b.nbLog)} logements)`, `${fmt(b.shab)} m²`)}
      ${row(`Prix de vente (${esc(b.prixSource)})`, `${fmt(b.prixNeuf)} €/m²`)}
      ${row('Chiffre d\'affaires HT', k(b.caHT))}
      ${row(`Marge (${b.P.marge} %)`, '− ' + k(b.marge))}
      ${row(`Travaux (${fmt(b.P.coutTravauxM2)} €/m², ${b.places} places)`, '− ' + k(b.travaux))}
      ${row('Honoraires, taxe d\'aménagement, gestion, frais', '− ' + k(b.honoTech + b.ta + b.moa + b.com + b.fin))}
      ${row('<b>Prix maximum du terrain, hors frais</b>', `<b>${b.alerte === 'non-rentable' ? 'non rentable à ce prix' : k(b.prixTerrain)}</b>`)}</table>
      ${b.alerte === 'improbable' ? '<p class="src">Prix de terrain improbable : les règles retenues surestiment sans doute le volume.</p>' : b.alerte === 'regles-defaut' ? '<p class="src">Volume calculé sur des règles non lues : ordre de grandeur.</p>' : ''}
      <p class="src">Indicatif, hors démolition, dépollution et fondations spéciales. Marché DVF à 600 m${S.dvf?.appartements ? ` : appartements anciens ${fmt(S.dvf.appartements.median)} €/m² (${S.dvf.appartements.n} ventes)` : ''}${S.dvf?.appartementsNeufs ? `, neuf ${fmt(S.dvf.appartementsNeufs.median)} €/m²` : ''}.</p>` : '<p>Bilan impossible : pas de surface constructible ou pas de prix de référence.</p>'}` : ''}
    ${syn.conseils?.length ? `<h3>Conseils</h3><ul>${syn.conseils.slice(0, 8).map(c => `<li><b>${esc(c.conseil)}</b> ${esc(c.pourquoi)} <span class="src">${esc(c.source)}</span></li>`).join('')}</ul>` : ''}
    <h3>Relecture : points à vérifier</h3>
    ${S.relIA ? `<p>${esc(S.relIA.resume)} <span class="src">Relecture Claude, confiance ${esc(S.relIA.confiance)}</span></p>` : '<p class="src">Contrôles de cohérence automatiques.</p>'}
    ${l.length ? `<table class="rp-t2"><tr><th>Niveau</th><th>Point</th><th>Pourquoi</th></tr>${l.map(x => `<tr><td>${esc(x.gravite)}</td><td><b>${esc(x.point)}</b>${x.a_faire ? `<br>${esc(x.a_faire)}` : ''}</td><td>${esc(x.pourquoi)} <span class="src">${esc(x.source)}</span></td></tr>`).join('')}</table>` : '<p>Aucune incohérence repérée.</p>'}
    ${syn.verifications?.length ? `<ul>${syn.verifications.map(v => `<li>${esc(v)}</li>`).join('')}</ul>` : ''}
    ${ann.length ? `<h3>Mentions dans les annexes du PLU</h3><ul class="src">${ann.map(a => a.extraits.map(x => `<li>${esc(annexeNom ? annexeNom(a.doc) : a.doc)}, p. ${x.page} (${esc(x.quoi)}) : « ${esc(x.texte.slice(0, 220))} »</li>`).join('')).join('')}</ul>` : ''}
    ${S.web?.elements?.length ? `<h3>Recherche web (Exa, ${esc(String(S.web.duree))} s)</h3><ul class="src">${S.web.elements.map(e => `<li><b>${esc(e.categorie)}</b> : ${esc(e.constat)} ${esc(e.source_url)}</li>`).join('')}${S.web.recherches.flatMap(r => r.resultats.map(x => `<li><b>${esc(r.sujet)}</b> : ${esc(x.titre)} ${esc(x.url)}</li>`)).join('')}</ul>` : ''}
    ${sources(true)}`);
  return html;

  function sources(inline) {
    const s = `<h3>Sources et limites</h3><ul class="src">${Object.values(SOURCES).map(x => `<li>${esc(x.nom)} : ${esc(x.url)}</li>`).join('')}
      ${S.reglementUrl ? `<li>Règlement écrit : ${esc(S.reglementUrl)}</li>` : ''}
      <li>Données consultées le ${date}.${S.errors.length ? ' Sources indisponibles : ' + S.errors.map(esc).join(' ; ') + '.' : ''}</li></ul>
      <p class="src">Pré-étude automatique : elle ne remplace ni un certificat d'urbanisme opérationnel, ni l'avis d'un architecte ou d'un géomètre. Les règles qualitatives du PLU (aspect, OAP, règles graphiques) doivent être relues dans les pièces originales.</p>`;
    return inline ? s : `<section class="rp-page rp-mini">${s}</section>`;
  }
}
