# Agent vérificateur et relais

## Ce qui tourne où
- **Site (GitHub Pages)** : collecte les données publiques, calcule, affiche. Il ne contient aucune clé.
- **Relais (Cloudflare Worker, `worker/relais.js`)** : garde les clés en secret (Exa, Claude), protège les appels (Turnstile + laissez-passer d'une heure), tient le journal des dossiers.
- **Agent (Claude Platform, Managed Agents)** : créé au premier usage par le relais (identifiants gardés dans le KV `LOGS`, clé `cfg:agent`). Sa consigne est `agent/system-prompt.md`. Quand la consigne change, le relais met l'agent à jour (nouvelle version) au dossier suivant.

## Parcours d'un dossier
1. L'utilisateur analyse une parcelle : le site fait le socle (cadastre, zonage croisé, OAP, règlement par mots-clés, risques, Exa). Chaque analyse est journalisée (`/log`, sans IA).
2. Bouton « Faire vérifier par l'agent » : le site fait lire le règlement et la synthèse par Claude (via `/claude`), puis envoie le dossier complet à `/agent/start`.
3. L'agent vérifie les 10 points obligatoires aux sources officielles, puis cherche librement ce qui manque (recherche web, lecture de PDF). Plafond : 3 $ par dossier (`AGENT_BUDGET_CENTS`), 20 dossiers par jour (`AGENT_MAX_PER_DAY`).
4. Le site interroge `/agent/poll` toutes les 10 s et affiche les corrections. Le résultat, le coût, les recherches faites et les types de documents trouvés sont journalisés.

## Mettre à jour le relais
1. `python3 agent/sync.py` (inclut la consigne de l'agent dans `worker/relais.js`).
2. Copier `worker/relais.js` dans le Worker Cloudflare (Edit code), puis Deploy.

## Réglages du Worker (une fois)
- Secrets : `EXA_API_KEY`, `TURNSTILE_SECRET` (déjà en place), `ANTHROPIC_API_KEY`, `ADMIN_TOKEN` (mot de passe pour lire le journal).
- Stockage : un KV namespace lié sous le nom `LOGS`.

## Lire le journal
`curl -H "x-admin: <ADMIN_TOKEN>" https://exa-relais.vincent-ducastel-pro.workers.dev/logs?n=100`
Chaque entrée est soit une analyse (`type: analyse`), soit une vérification par l'agent (`type: agent`, avec corrections, ajouts, `types_documents`, coût).
