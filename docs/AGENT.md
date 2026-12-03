# Agent vérificateur et relais

## Ce qui tourne où
- **Site (GitHub Pages)** : collecte les données publiques, calcule, affiche. Il ne contient aucune clé.
- **Relais (Cloudflare Worker, `worker/relais.js`)** : garde les clés en secret (Exa, Claude), protège les appels (Turnstile + laissez-passer d'une heure), tient le journal des dossiers.
- **Agent (Claude Platform, Managed Agents)** : créé au premier usage par le relais (identifiants gardés dans le KV `LOGS`, clé `cfg:agent`). Sa consigne est `agent/system-prompt.md` : vérifier tout le dossier (données et texte du rapport complet), sans liste imposée, puis aller au-delà. La consigne lui dit comment le site a obtenu chaque donnée, puis le laisse s'organiser seul. S'il le juge utile, il délègue à un « Chercheur » (Sonnet 5.5, consigne `agent/verificateur-prompt.md`) ou à une copie de lui-même : c'est lui qui décide quoi, à qui et combien. Pas de workflows, pour tenir le coût. Le plafond de la session (3 $) couvre l'agent et ses sous-agents. Quand une consigne change, le relais met les agents à jour (nouvelle version) au dossier suivant.

## Parcours d'un dossier
1. L'utilisateur analyse une parcelle : le site fait le socle (cadastre, zonage croisé, OAP, règlement par mots-clés, risques, Exa). Chaque analyse est journalisée (`/log`, sans IA).
2. Bouton « Analyser avec l'agent IA » (le coût est confirmé avant l'analyse) : l'analyse normale tourne, le site attend la recherche web, fait lire le règlement et la synthèse par Claude (via `/claude`), puis envoie à `/agent/start` le dossier complet et le texte du rapport complet (sans nom de client).
3. L'agent vérifie les 10 points obligatoires aux sources officielles, puis cherche librement ce qui manque (recherche web, lecture de PDF). Plafond : 3 $ par dossier (`AGENT_BUDGET_CENTS`), 20 dossiers par jour (`AGENT_MAX_PER_DAY`).
4. Le site interroge `/agent/poll` toutes les 10 s et affiche les corrections. Le résultat, le coût, les recherches faites et les types de documents trouvés sont journalisés.

## Mettre à jour le relais
1. `python3 agent/sync.py` (inclut la consigne de l'agent dans `worker/relais.js`).
2. Copier `worker/relais.js` dans le Worker Cloudflare (Edit code), puis Deploy.

## Réglages du Worker (une fois)
- Secrets : `EXA_API_KEY`, `TURNSTILE_SECRET` (déjà en place), `ANTHROPIC_API_KEY`, `ADMIN_TOKEN` (mot de passe pour lire le journal), `AGENT_TOKEN` (code d'accès de l'analyse approfondie ; casse, accents et espaces ignorés).
- Stockage : un KV namespace lié sous le nom `LOGS`.

## Lire le journal
`curl -H "x-admin: <ADMIN_TOKEN>" https://exa-relais.vincent-ducastel-pro.workers.dev/logs?n=100`
Chaque entrée est soit une analyse (`type: analyse`), soit une vérification par l'agent (`type: agent`, avec corrections, ajouts, `types_documents`, coût).
