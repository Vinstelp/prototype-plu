// Rapport imprimable, page par page, dans l'esprit de la planche de Jean :
// 1. planche de synthèse (paysage) ; 2. avis et parti d'aménagement (ce qu'on observe, ce qu'on en déduit) ;
// 3. volumétrie et scénarios argumentés ; 4. règles et contraintes avec parades ; 5. bilan, relecture et sources.
import { SOURCES, refTexte } from './data.js?v=1796332950';
import { plancheHTML, plan, axo, permisRecent, eauCatnat } from './planche.js?v=1796332950';
import { lectureBilans } from './analysis.js?v=1796332950';
import { axeTexte } from './parti.js?v=1796332950';

const angle180 = (a, b) => { const d = Math.abs(((a - b) % 180 + 180) % 180); return Math.min(d, 180 - d); };

// Bilan de chaque scénario, côte à côte (onglet Bilan et rapport Pro)
export function tableauBilans(S, esc, fmt) {
  const cols = (S.picks || []).map((p, i) => ({ p, b: S.bilans?.[i], i })).filter(x => x.b);
  if (!cols.length) return '';
  const k = v => `${fmt(v / 1000)} k€`;
  const L = (lab, f, cls = '') => `<tr${cls ? ` class="${cls}"` : ''}><td>${lab}</td>${cols.map(x => `<td>${f(x.b, x.p)}</td>`).join('')}</tr>`;
  return `<table class="rp-t2 b bl-cmp"><tr><th></th>${cols.map(x => `<th>${'ABCDEF'[x.i]} · ${esc(x.p.label)}${x.i === S.selIdx ? ' (affiché)' : ''}</th>`).join('')}</tr>
    ${L('Programme', (b, p) => b.typo === 'maisons' ? `${b.nbLog} maison${b.nbLog > 1 ? 's' : ''}` : `${b.nbLog} logements en collectif`)}
    ${L('Surface de plancher', (b, p) => `${fmt(p.sdp)} m²`)}
    ${L('Prix de vente', b => `${fmt(b.prixNeuf)} €/m²`)}
    ${L('Chiffre d\'affaires HT', b => k(b.caHT))}
    ${L('Construction', b => '− ' + k(b.bati + b.parking))}
    ${L('VRD et raccordements', b => '− ' + k(b.vrd))}
    ${L('Honoraires, taxe, frais, marge', b => '− ' + k(b.honoTech + b.ta + b.moa + b.com + b.fin + b.marge))}
    ${L('<b>Charge foncière (prix max du terrain)</b>', b => `<b>${b.alerte === 'non-rentable' ? 'non rentable' : k(b.prixTerrain)}</b>`, 'tot')}
    ${L('Soit par m² de terrain', b => b.prixTerrain > 0 ? `${fmt(b.prixTerrain / S.parcelArea)} €/m²` : '—')}
  </table>`;
}

// Note de synthèse d'une page, en tête de chaque rapport (sauf la planche seule) :
// objet, chiffres clés, constats principaux, lecture volumétrique, priorités, limites, sources.
const ORDRE = { bloquant: 0, majeur: 1, mineur: 2, info: 3 };
export function noteHTML(S, level, h) {
  const { esc, fmt } = h;
  const p = S.parcel.properties, z = S.zone?.properties, d = S.gpu?.details, R = S.rules;
  const date = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const syn = avecAgent(S, S.synthAI || S.synth || {});
  const P = S.partiIA || S.parti || {};
  const ri = P.recoIdx >= 0 ? P.recoIdx : S.selIdx, reco = S.picks?.[ri];
  const pa = permisRecent(S);
  const mois = t => { const m = /^(\d{4})-(\d{2})/.exec(t || ''); return m ? `${['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'][+m[2] - 1]} ${m[1]}` : (t || ''); };
  const nb = (p.numeros || [p.numero]).length;
  const rnu = ['cc', 'rnu'].includes(R.origine);
  const doc = S.gpu?.cc ? 'Carte communale, règles du RNU' : S.gpu?.rnu ? "Règlement national d'urbanisme (RNU)" : d?.title ? d.title.replace(/Plan Local d'Urbanisme/i, 'PLU').slice(0, 80) : (S.gpu?.docs?.[0]?.du_type || 'Document non trouvé');
  const tri = l => [...l].sort((a, b) => ORDRE[a.gravite] - ORDRE[b.gravite]);
  const pris = new Set();
  const de = (doms, max, filtre = c => c.gravite !== 'info') => tri(S.constats.filter(c => doms.includes(c.domaine) && filtre(c))).filter(c => !pris.has(c) && pris.add(c)).slice(0, max);
  const titres = l => l.map(c => `${c.gravite === 'bloquant' ? '<b class="nt-r">' : c.gravite === 'majeur' ? '<b class="nt-o">' : '<b>'}${esc(c.titre)}</b>`).join(' ; ');
  // 1. Urbanisme et gabarit
  const regle = z?.typezone === 'AUs' ? 'aucun tant que la zone est fermée (les règles seront écrites à son ouverture)' : rnu ? `hauteur ${fmt(R.hauteur, 1)} m à justifier par les voisins (R111-28), ${R.reculLimites ? `${fmt(R.reculLimites, 1)} m des limites (R111-17)` : 'implantation possible sur les limites (R111-17)'}, H ≤ L sur rue (R111-16)`
    : `hauteur ${fmt(R.hauteur, 1)} m, emprise ${R.ces ? R.ces + ' %' : 'non limitée'}, recul rue ${fmt(R.reculVoie, 1)} m, limites ${fmt(R.reculLimites, 1)} m`;
  const urb = de(['Règlement', 'Implantation'], 2, c => c.gravite !== 'info' && !/^(Règle nationale|Commune au RNU|Carte communale : secteur constructible)/.test(c.titre));
  const l1 = `${esc(doc)}${z?.libelle && !S.gpu?.rnu ? `, ${S.gpu?.cc ? 'secteur' : 'zone'} ${esc(z.libelle)}` : ''}. Gabarit retenu : ${esc(regle)}.${urb.length ? ' ' + titres(urb) + '.' : ''}`;
  // 2. Environnement et risques
  const env = de(['Eau', 'Risques', 'Relief', 'Nature'], 3);
  const l2 = env.length ? titres(env) + '.' : 'Aucun risque notable relevé dans les bases publiques (Géorisques, INPN).';
  // 3. Patrimoine et servitudes
  const pat = de(['Patrimoine', 'Servitudes'], 3, () => true);
  const l3 = pat.length ? titres(pat) + '.' : 'Aucune servitude patrimoniale ni monument protégé à proximité.';
  // 4. Autorisations
  const hist = de(['Historique', 'Existant'], 2);
  const l4 = `${pa ? `<b>${esc(pa.type)} n° ${esc(pa.numero || '')}</b> accordé en ${esc(mois(pa.date))} : ${pa.logements || 1} logement(s), ${fmt(pa.surfHab)} m²${pa.surfaceTerrain ? ` sur ${fmt(pa.surfaceTerrain)} m² de terrain déclaré` : ''}.` : S.permis?.ici?.length ? `${S.permis.ici.length} autorisation(s) depuis 2013, la dernière : ${esc(S.permis.ici[0].type || '')} ${esc(S.permis.ici[0].nature.toLowerCase())} (${esc(S.permis.ici[0].etat)}, ${esc(mois(S.permis.ici[0].date))}).` : S.permis?.erreur ? 'Base Sitadel indisponible au moment de l\'étude.' : 'Aucune autorisation enregistrée sur le terrain depuis 2013 (Sitadel).'}${hist.length ? ' ' + titres(hist) + '.' : ''}`;
  // lecture volumétrique
  const sc = [];
  const capA = S.agent?.resultat?.capacite;
  if (capA?.programme) sc.push(`<b>Capacité vérifiée par nos agents</b> : ${esc(capA.programme)}${capA.base ? ` (${esc(capA.base)})` : ''}${S.bilanAgent ? `, charge foncière ${S.bilanAgent.alerte === 'non-rentable' ? 'négative' : `≈ ${fmt(S.bilanAgent.prixTerrain / 1000)} k€`}` : ''}. Elle prime sur les volumes géométriques ci-dessous${S.bloque ? ', qui restent théoriques tant que la zone est fermée' : ''}.`);
  if (S.oap?.logements) sc.push(`<b>Programme de l'OAP</b> (${esc(S.oap.nom || 'OAP')}) : ${S.oap.logements} logements${S.oap.densite ? `, ${fmt(S.oap.densite, 1)} logements/ha` : ''}, sur un périmètre de ${fmt(S.oap.aireTotale)} m² dont ${fmt(100 * S.oap.partDeLOAP)} % sur ce terrain. C'est la référence de la commune ; il prime sur les volumes ci-dessous.`);
  if (pa) sc.push(`<b>Permis accordé</b> : ${fmt(pa.surfHab)} m², la référence déjà acceptée par la commune.`);
  const ordre = [ri, S.picks.findIndex(x => x.cle === 'maisons'), ...S.picks.map((_, i) => i)].filter((i, k, a) => i >= 0 && S.picks[i] && a.indexOf(i) === k).slice(0, 3);
  for (const j of ordre) { const x = S.picks[j], b = S.bilans?.[j];
    sc.push(`<b>${x.cle === 'maisons' ? 'Individuel groupé' : x.cle === 'surface' ? 'Volume compact' : esc(x.label)}${j === ri ? ' (retenu)' : ''}</b> : ${x.cle === 'maisons' ? `${x.nbBlocs} maison${x.nbBlocs > 1 ? 's' : ''}, ` : `${x.nbBlocs} bâtiment${x.nbBlocs > 1 ? 's' : ''}, `}${fmt(x.sdp)} m² de plancher sur ${x.niveaux} niveau${x.niveaux > 1 ? 'x' : ''}${level === 'pro' && b ? `, charge foncière ${b.alerte === 'non-rentable' ? 'négative' : `≈ ${fmt(b.prixTerrain / 1000)} k€`}` : ''}.`); }
  // priorités : parades des points forts, puis les vérifications de base
  const prio = [];
  if (pa) prio.push('Récupérer le plan de masse et les coupes du permis accordé.');
  for (const c of tri(S.constats.filter(c => (c.gravite === 'bloquant' || c.gravite === 'majeur') && c.parade && !(reco?.cle === 'maisons' && /parking|stationnement|sous-sol/i.test(c.titre + c.parade))))) { const t = c.parade.split(/(?<=\.)\s/)[0]; if (!prio.includes(t)) prio.push(t); if (prio.length >= 4) break; }
  prio.push('Faire vérifier les limites et la surface par un géomètre (le cadastre est indicatif).');
  if (S.ter?.pente >= 3 || eauCatnat(S).length) prio.push('Relevé topographique et repérage des écoulements sur place.');
  prio.push("Confirmer en mairie l'accès, la desserte et la capacité des réseaux (eau, assainissement, électricité).");
  const exclus = level === 'pro' ? null : [
    ...(level === 'decouverte' ? ['le détail des règles, des contraintes et de leurs parades', 'la volumétrie argumentée scénario par scénario'] : []),
    'le bilan promoteur et la charge foncière admissible', 'les prix de marché (DVF) et la rentabilité par scénario', 'les coûts de construction, de VRD et de raccordement',
    "l'avis d'un architecte, d'un géomètre ou de l'administration (certificat d'urbanisme)"];
  const verdictCls = /défavorable/.test(syn.verdict || '') ? 'rp-v-r' : /difficile|conditions/.test(syn.verdict || '') ? 'rp-v-o' : 'rp-v-g';
  const intitule = level === 'decouverte' ? 'Note de découverte' : level === 'scan' ? 'Étude de faisabilité' : 'Étude de faisabilité et bilan';
  const phrase = String(syn.synthese || '').split(/(?<=[.!?])\s/).slice(0, 2).join(' ');
  return `<section class="rp-page nt">
    <div class="nt-head"><div><div class="nt-em">${esc(h.emetteur || 'Pré-étude de faisabilité')}</div><div class="nt-t">${intitule}${level === 'decouverte' ? ' <span class="nt-off">note offerte</span>' : ''}</div></div>
      <div class="nt-cl">${h.client ? `Pour <b>${esc(h.client)}</b><br>` : ''}${date}</div></div>
    <div class="nt-ref">${esc(p.nom_com)} (${esc(p.code_dep)}) · ${esc(refTexte(p))}${S.label && !/^\d{5}\s/.test(S.label) ? ' · ' + esc(S.label) : ''}</div>
    <div class="nt-obj"><b>Objet.</b> Première lecture des possibilités de construire sur ce terrain, à partir des données publiques (cadastre, document d'urbanisme, risques, patrimoine, autorisations). Elle sert à décider s'il faut aller plus loin ; elle ne vaut ni certificat d'urbanisme, ni avis d'architecte, ni plan de géomètre.</div>
    <div class="nt-kpi">
      <div><b>${nb}</b><span>parcelle${nb > 1 ? 's' : ''} étudiée${nb > 1 ? 's' : ''}</span></div>
      <div><b>${fmt(S.parcelArea)} m²</b><span>de terrain (cadastre)</span></div>
      <div><b>${reco ? fmt(reco.sdp) + ' m²' : '—'}</b><span>de plancher possible${reco ? ` (${reco.cle === 'maisons' ? `${reco.nbBlocs} maisons` : `R+${reco.niveaux - 1}`})` : ''}</span></div>
      ${pa ? `<div><b>${fmt(pa.surfHab)} m²</b><span>au permis accordé (${esc(mois(pa.date))})</span></div>` : `<div><b class="${verdictCls}">${esc(syn.verdict || '—')}</b><span>avis d'ensemble</span></div>`}
    </div>
    <h3>Constats principaux</h3>
    <ul class="nt-c">
      <li><span>Urbanisme et gabarit</span>${l1}</li>
      <li><span>Environnement et risques</span>${l2}</li>
      <li><span>Patrimoine et servitudes</span>${l3}</li>
      <li><span>Autorisations</span>${l4}</li>
    </ul>
    ${S.agent?.resultat ? `<div class="nt-obj" style="margin-top:6pt;border-left-color:var(--pg)"><b>Vérifié par nos agents aux sources officielles</b> (confiance ${esc(S.agent.resultat.confiance || '?')}). ${esc(S.agent.resultat.resume || '')}${S.agent.resultat.corrections?.length ? `<br><b>Corrections :</b> ${S.agent.resultat.corrections.map(c => `${esc(c.donnee)} : ${esc(c.valeur_verifiee)}`).join(' ; ')}.` : ''}</div>` : ''}
    <div class="rp-2">
      <div><h3>Lecture volumétrique</h3><ul>${sc.map(x => `<li>${x}</li>`).join('')}</ul><p class="src">Scénarios illustratifs, dessinés sur la planche jointe.</p></div>
      <div><h3>Priorités avant d'aller plus loin</h3><ol>${prio.slice(0, 6).map(x => `<li>${esc(x)}</li>`).join('')}</ol></div>
    </div>
    ${exclus ? `<div class="nt-ex"><h3>Ce que cette ${level === 'decouverte' ? 'note' : 'étude'} ne comprend pas</h3><ul>${exclus.map(x => `<li>${esc(x)}</li>`).join('')}</ul>${level === 'decouverte' ? '<p class="src">Ces éléments font l\'objet de l\'étude complète.</p>' : ''}</div>` : ''}
    <div class="nt-conc"><b>En résumé.</b> ${esc(phrase || (reco ? `Environ ${fmt(reco.sdp)} m² de plancher paraissent possibles, sous réserve des points ci-dessus.` : 'Aucune construction neuve ne paraît possible avec les règles retenues.'))}</div>
    <p class="src nt-src">Sources : cadastre et BD TOPO (IGN), Géoportail de l'Urbanisme${rnu ? ', Légifrance (Code de l\'urbanisme, R111-16 à R111-28)' : ''}, Géorisques, INPN, Atlas des patrimoines, Sitadel (SDES)${S.etudes?.length ? `, étude publique ${esc(S.etudes[0].auteurs.split(',')[0] || '')} ${esc(String(S.etudes[0].annee || ''))}` : ''}${level === 'pro' ? ', DVF (DGFiP, Cerema)' : ''}. Données consultées le ${date}. Pré-étude automatique : elle oriente, elle ne présume pas de l'accord de la commune.</p>
  </section>`;
}

// Quand l'agent a vérifié le dossier, son verdict et son résumé remplacent ceux du site (il a relu aux sources)
const avecAgent = (S, syn) => { const a = S.agent?.resultat; return a?.verdict ? { ...syn, verdict: a.verdict, synthese: a.resume || syn.synthese, _agent: true } : syn; };

export function reportHTML(S, level, img, h) {
  const { esc, fmt, rulesBadge, RULE_FIELDS, SRC_KEY, annexeNom } = h;
  const p = S.parcel.properties, z = S.zone?.properties;
  const syn = avecAgent(S, S.synthAI || S.synth), d = S.gpu.details;
  const P = S.partiIA || S.parti || { decisions: [], lecture: [], arbitrages: [], a_eviter: [] };
  const ri = P.recoIdx >= 0 ? P.recoIdx : S.selIdx, reco = S.picks[ri];
  const date = new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' });
  const ref = `${p.nom_com} · ${refTexte(p, true)}`;
  const row = (a, b) => `<tr><td>${a}</td><td>${b}</td></tr>`;
  const k = v => `${fmt(v / 1000)} k€`;
  const ia = x => x ? '<span class="rp-tag">Raisonnement approfondi</span>' : '<span class="rp-tag rp-tag-l">Raisonnement par règles</span>';
  let n = 1;
  const page = (titre, body) => { n++; return `<section class="rp-page"><div class="rp-head"><span class="rp-code">${esc(ref)}</span><span class="rp-t">${titre}</span><span class="rp-n">${n}</span></div>${body}<div class="rp-foot">Pré-étude automatique du ${date}. Croquis de principe : ni plan de géomètre, ni validation du droit à construire.</div></section>`; };

  let html = S.picks ? plancheHTML(S) : '';
  if (level === 'planche') return html;
  html = noteHTML(S, level, h) + html; n = 2;
  if (level === 'decouverte') return html;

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
    <div class="rp-scs">${(pa => pa ? `<div class="rp-sc"><div class="pl-sct">Permis accordé</div><div class="rp-scm">${esc(pa.type)} n° ${esc(pa.numero)}, ${esc(pa.date)} : ${pa.logements || 1} logement(s), ${fmt(pa.surfHab)} m²${pa.surfaceTerrain ? ` sur ${fmt(pa.surfaceTerrain)} m² de terrain` : ''}</div><div class="rp-pour">+ déjà accepté par la mairie, valable 3 ans</div></div>` : '')(permisRecent(S))}${S.picks.map((x, i) => { const q = pc(x); return `<div class="rp-sc${i === ri ? ' rp-sc-on' : ''}"><div class="pl-sct">${'ABCDEFGH'[i]} · ${esc(x.label)}${i === ri ? ' · retenu' : ''}</div>${axo(S, x.etages, 220, 130, { small: true })}
      <div class="rp-scm">${fmt(x.sdp)} m² · ${x.niveaux} niv. · ${x.nbBlocs} bât. · axe ${axeTexte(x.axeAz)}</div>
      ${q.pour.length ? `<div class="rp-pour">+ ${q.pour.map(esc).join(', ')}</div>` : ''}${q.contre.length ? `<div class="rp-contre">− ${q.contre.map(esc).join(', ')}</div>` : ''}</div>`; }).join('')}
      ${S.existant?.emprise ? `<div class="rp-sc"><div class="pl-sct">Conserver l'existant</div>${axo(S, [], 220, 130, { small: true, existant: true })}<div class="rp-scm">≈ ${fmt(S.existant.sdp)} m² existants</div><div class="rp-pour">+ pas de démolition${reco && S.existant.sdp > reco.sdp ? ', plus de surface que le neuf' : S.aCote && S.aCote.sdp < 60 ? ', mais pas de place pour un bâtiment neuf à côté' : S.aCote?.sdp ? `, et environ ${fmt(S.aCote.sdp)} m² neufs à côté` : ''}</div></div>` : ''}</div>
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

  // ---- Vérification par l'agent IA (si elle a été faite) ----
  const ag = S.agent?.resultat;
  if (ag) {
    const lienS = s => esc(s || '');
    html += page('Vérification aux sources officielles', `
    <div class="rp-cle"><b>${esc(ag.verdict || '')}${ag.verdict_change ? ' (verdict corrigé par l\'agent)' : ''}</b>, confiance ${esc(ag.confiance || '?')}. ${esc(ag.resume || '')}</div>
    ${ag.capacite?.programme ? `<p><b>Capacité retenue :</b> ${esc(ag.capacite.programme)} <span class="src">${esc(ag.capacite.base || '')}${ag.capacite.detail ? ' : ' + esc(ag.capacite.detail) : ''}</span></p>` : ''}
    ${S.bilanAgent ? (BA => `<h3>Bilan sur le programme vérifié${S.bloque ? ' (si la zone s\'ouvre)' : ''}</h3><table class="rp-t2"><tr><td>Programme</td><td>${BA.programme.logements ? fmt(BA.programme.logements) + ' logements, ' : ''}${fmt(BA.sdpAgent)} m² de plancher</td></tr><tr><td>Prix de vente (${esc(BA.prixSource)})</td><td>${fmt(BA.prixNeuf)} €/m²</td></tr><tr><td>Chiffre d'affaires HT</td><td>${fmt(BA.caHT / 1000)} k€</td></tr><tr><td><b>Prix maximum du terrain</b></td><td><b>${BA.alerte === 'non-rentable' ? 'non rentable' : fmt(BA.prixTerrain / 1000) + ' k€'}</b></td></tr></table>`)(S.bilanAgent) : ''}
    ${ag.corrections?.length ? `<h3>Corrigé à la vérification</h3><table class="rp-t2"><tr><th>Donnée</th><th>Le site disait</th><th>Vérifié</th></tr>${ag.corrections.map(c => `<tr><td>${esc(c.donnee)}</td><td>${esc(c.valeur_site)}</td><td><b>${esc(c.valeur_verifiee)}</b> <span class="src">${lienS(c.source)}</span></td></tr>`).join('')}</table>` : '<p>Aucune donnée du dossier n\'a dû être corrigée.</p>'}
    ${ag.ajouts?.length ? `<h3>Trouvé en plus à la vérification</h3><ul>${ag.ajouts.map(c => `<li><b>${esc(c.sujet)}</b> : ${esc(c.constat)} ${esc(c.consequence || '')} <span class="src">${lienS(c.source)}</span></li>`).join('')}</ul>` : ''}
    ${ag.obligations?.length ? `<h3>Ce que le projet devra respecter</h3><table class="rp-t2"><tr><th>Sujet</th><th>Règle</th><th>Statut</th></tr>${ag.obligations.map(o => `<tr><td>${esc(o.sujet)}</td><td>${esc(o.regle)}${o.consequence ? ` <i>${esc(o.consequence)}</i>` : ''} <span class="src">${lienS(o.source)}</span></td><td>${esc(o.statut || '')}</td></tr>`).join('')}</table>` : ''}
    ${ag.a_faire?.length ? `<h3>Prochaines démarches</h3><ol>${ag.a_faire.map(x => `<li>${esc(x)}</li>`).join('')}</ol>` : ''}
    ${ag.verifications?.length ? `<h3>Faits vérifiés</h3><table class="rp-t2"><tr><th>Point</th><th>Statut</th><th>Détail</th></tr>${ag.verifications.map(v => `<tr><td>${esc(v.point)}</td><td>${esc(v.statut)}</td><td>${esc(v.detail)} <span class="src">${lienS(v.source)}</span></td></tr>`).join('')}</table>` : ''}`);
  }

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
      ${row(b.typo === 'maisons' ? `Construction (${b.nbLog} maisons, ${fmt(b.P.coutMaisonM2)} €/m²)` : `Construction (${fmt(b.P.coutTravauxM2)} €/m²${b.places ? `, ${b.places} places${b.nbSousSol ? ` dont ${b.nbSousSol} en sous-sol` : ''}` : ''})`, '− ' + k(b.bati + b.parking))}
      ${row(b.typo === 'maisons' ? `VRD et raccordements (${fmt(b.P.vrdLot)} € par maison)` : `VRD et raccordements (${b.P.vrdCollectifPct} % des travaux)`, '− ' + k(b.vrd))}
      ${row('Honoraires, taxe d\'aménagement, gestion, frais', '− ' + k(b.honoTech + b.ta + b.moa + b.com + b.fin))}
      ${row('<b>Prix maximum du terrain, hors frais</b>', `<b>${b.alerte === 'non-rentable' ? 'non rentable à ce prix' : k(b.prixTerrain)}</b>`)}</table>
      ${b.alerte === 'improbable' ? '<p class="src">Prix de terrain improbable : les règles retenues surestiment sans doute le volume.</p>' : b.alerte === 'regles-defaut' ? '<p class="src">Volume calculé sur des règles non lues : ordre de grandeur.</p>' : ''}
      <p class="src">Indicatif, hors démolition, dépollution et fondations spéciales. Marché DVF à ${S.dvf?.rayon > 600 ? `${fmt(S.dvf.rayon / 1000, 1)} km (élargi faute de ventes à proximité)` : '600 m'}${S.dvf?.appartements ? ` : appartements anciens ${fmt(S.dvf.appartements.median)} €/m² (${S.dvf.appartements.n} ventes)` : ''}${S.dvf?.appartementsNeufs ? `, neuf ${fmt(S.dvf.appartementsNeufs.median)} €/m²` : ''}${S.dvf?.maisons ? `${S.dvf?.appartements ? ',' : ' :'} maisons ${fmt(S.dvf.maisons.median)} €/m² (${S.dvf.maisons.n} ventes)` : ''}.</p>
      ${(S.bilans || []).filter(Boolean).length > 1 ? `<h3>Bilan des scénarios comparés</h3>${tableauBilans(S, esc, fmt)}<p class="src">Individuel groupé vendu en maisons (stationnement sur la parcelle), les autres scénarios en collectif.</p>` : ''}
      ${(t => t ? `<p class="rp-cle">${esc(t)}</p>` : '')(lectureBilans(S.bilans, S.lotissement, S.dvf))}
      ${S.lotissement ? `<h3>Variante : vendre des lots à bâtir</h3><table class="rp-t2">
        ${row(`${S.lotissement.nbLots} lots d'environ ${fmt(S.lotissement.surfLot)} m² (DVF terrains à bâtir : ${fmt(S.lotissement.ref.median)} €/m², ${S.lotissement.ref.n} ventes)`, `${k(S.lotissement.prixLot)} le lot`)}
        ${row('Chiffre d\'affaires HT', k(S.lotissement.ca))}
        ${row('Viabilisation, VRD, études, frais et marge', '− ' + k(S.lotissement.vrd + S.lotissement.etudes + S.lotissement.frais + S.lotissement.marge))}
        ${row('<b>Prix maximum du terrain, hors frais</b>', `<b>${S.lotissement.prixTerrain > 0 ? k(S.lotissement.prixTerrain) : 'non rentable'}</b>`)}</table>` : ''}` : '<p>Bilan impossible : pas de surface constructible ou pas de prix de référence dans un rayon de 6 km. Saisir un prix de vente dans l\'onglet Bilan.</p>'}` : ''}
    ${syn.conseils?.length ? `<h3>Conseils</h3><ul>${syn.conseils.slice(0, 8).map(c => `<li><b>${esc(c.conseil)}</b> ${esc(c.pourquoi)} <span class="src">${esc(c.source)}</span></li>`).join('')}</ul>` : ''}
    <h3>Relecture : points à vérifier</h3>
    ${S.relIA ? `<p>${esc(S.relIA.resume)} <span class="src">Relecture approfondie, confiance ${esc(S.relIA.confiance)}</span></p>` : '<p class="src">Contrôles de cohérence automatiques.</p>'}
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
