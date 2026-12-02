# Principes de recherche et de vérification

Ces principes guident toute évolution de la collecte d'informations : APIs publiques, recherche web Exa, et à terme un agent Claude qui fait ses propres recherches. Ils viennent de Jeremy (décembre 2026). Le raisonnement compte autant que les règles : il est écrit ici pour qu'on puisse le réappliquer à des cas nouveaux.

## Le raisonnement de départ

1. **Les cas possibles sont infinis.** Aujourd'hui, la pièce manquante est une étude de ruissellement d'une communauté de communes. Demain, ce sera un sujet d'écologie, un contentieux, un projet communal, une servitude oubliée. On ne peut pas tout prévoir.
2. **Trop de prédéfini fait oublier le reste.** Si on code une requête pour chaque manque constaté, on fait du cas par cas. Le code grossit, et l'outil ne voit que ce qu'on a pensé à lui demander. Le jour où arrive un cas imprévu, il passe à côté.
3. **Un seul cas raté peut coûter le client.** Au 100 000e dossier, c'est le cas particulier non vu qui fait perdre l'affaire. Il faut donc toujours une part de l'outil qui cherche ce qu'on ne connaît pas.
4. **Mais un socle commun existe.** Certaines informations reviennent sur presque toutes les parcelles : document d'urbanisme, risques, patrimoine, permis, prix, études locales. Les chercher de façon fixe est plus fiable et moins cher que de laisser une IA les redécouvrir à chaque fois.
5. **On ne vise pas 100 %.** L'objectif est de couvrir le plus de cas possible avec un socle solide, plus une recherche ouverte qui rattrape une bonne part du reste.

## La cible : un agent qui raisonne au-delà du code

- D'après son fondateur (version officielle), ELI fonctionne avec un agent orchestrateur qui lance des sous-agents chargés de collecter l'information à droite et à gauche.
- Notre cible est comparable, en plus simple : un **agent Claude** (Claude Platform, modèle Opus ou Sonnet) qui reçoit tout ce que notre code a déjà collecté (cadastre, zonage, règles, risques, recherche web), puis raisonne librement : « on a vu X, donc il faut aller chercher Y ». Il va chercher des informations que le code ne prévoit pas, en suivant sa propre réflexion, comme le fait Claude dans les sessions de développement.
- Le code fait le socle, fiable et peu coûteux ; l'agent fait la découverte et le raisonnement. Ce que l'agent trouve d'utile et de récurrent alimente ensuite le socle (voir la règle 2).

## Les règles qui en découlent

### 1. Un socle prédéfini, plus une part de découverte permanente

- Le **socle** couvre ce qui est commun à presque tous les dossiers.
- La **recherche ouverte** (Exa aujourd'hui, un agent Claude avec recherche web demain) reste toujours active. Elle a deux rôles : trouver l'inconnu sur chaque dossier, et alimenter le socle.
- Même quand le socle ne bouge presque plus, la part de découverte reste. Ce qui est vrai aujourd'hui peut changer demain.
- On n'ajoute pas une requête codée en dur pour combler un seul exemple. Une requête n'entre dans le socle que si elle couvre une large part des cas (l'ordre de grandeur visé est 90 % des dossiers concernés par le sujet).

### 2. Comment on construit la liste prédéfinie : par itération

1. La recherche ouverte tourne sur chaque analyse.
2. On regarde quels **types de documents** utiles elle fait remonter : étude de ruissellement d'une interco, porter à connaissance, OAP, délibération, arrêté de péril, etc. Il suffit qu'un type apparaisse une seule fois pour qu'il devienne candidat.
3. Un candidat est promu dans le socle quand il remplit trois critères. Il change la décision (constructibilité, volume, coût, délai). Il peut exister sur beaucoup de communes. Une requête stable sait le retrouver.
4. Une fois promu, il passe dans le mode le moins cher qui reste fiable : une requête ciblée, ou le mode *answer* d'Exa. On perd la réflexion, mais on gagne en précision et en coût.
5. Au départ, on accepte que la découverte coûte plus cher, par exemple un agent Claude Platform en Sonnet ou Opus avec recherche web. Ce coût sert à construire la liste, et il baisse quand le socle grossit.

### 3. Maîtriser le coût

- On n'empile pas des modes agent les uns sur les autres. Au total, la recherche ne doit pas coûter plus qu'un seul agent Claude qui fait ses propres recherches.
- Toute recherche payante a un plafond (nombre de requêtes) et part d'une action volontaire de l'utilisateur (confirmation avant analyse).

### 4. Les rapports de référence ne sont pas une vérité codée

- Un rapport externe, par exemple ELI SCAN, payant et sans doute vérifié, sert de **point de comparaison**. On doit trouver à peu près la même chose ; c'est un objectif.
- Mais on ne code jamais pour retrouver un chiffre précis d'un rapport sur une parcelle donnée. Si ce rapport se trompe, le code se tromperait avec lui. Et même s'il a raison, un résultat forcé ne prouve rien sur les autres parcelles.
- En cas d'écart, on vérifie **qui a raison par les sources** : règlement, cadastre, bases publiques, au besoin avec un agent de vérification. Si l'écart vient de nous, on corrige la méthode générale, pas le cas.
- Un résultat obtenu par une démarche de recherche bien pensée, qui raisonne par elle-même, vaut mieux qu'un résultat qui colle parce qu'on l'a imposé.

### 5. Tout est critiquable

Ces principes ne sont pas figés. Claude, l'agent à venir, ou toute personne qui travaille sur l'outil peut les contester s'ils ne tiennent pas. La critique doit être constructive : dire ce qui ne marche pas, pourquoi, et proposer une alternative.

## Critiques et points ouverts

- **Il faut garder une trace pour itérer.** Aujourd'hui, ce que la recherche ouverte trouve n'est enregistré nulle part : on ne peut donc pas voir quels types de documents reviennent. Il faut un journal des trouvailles web, anonymisé, avec le type de document, la source et l'utilité pour la décision. Sans lui, l'étape 2 reste théorique.
- **« Une seule apparition suffit » demande un tri.** Sinon le socle grossit sans fin. Les trois critères de la règle 2 servent de filtre, et une revue régulière (par exemple tous les 100 dossiers) décide des promotions.
- **Le socle doit aussi pouvoir maigrir.** Une requête qui ne trouve presque jamais rien coûte sans rien apporter. On la retire ou on la rend conditionnelle.
