# Principes de recherche et de vérification

Ces principes guident toute évolution de la collecte d'informations (APIs publiques, recherche web Exa, agents IA).

## 1. Un socle prédéfini, plus une part de découverte

- Un **socle de recherches prédéfinies** est utile : il couvre ce qui revient sur presque toutes les parcelles (document d'urbanisme, risques, patrimoine, permis, prix, études locales…).
- Mais le socle ne doit **jamais** être la seule source. Il faut toujours garder une part de recherche **non prédéfinie**, capable de trouver l'inconnu : un sujet qu'on n'avait pas prévu (écologie, contentieux, projet communal…) peut être celui qui fait perdre l'affaire.
- On évite le cas par cas : on n'ajoute pas une requête codée en dur pour combler un seul exemple. Une requête n'entre dans le socle que si elle couvre une large part des cas.

## 2. Construire le socle par itération

- On observe ce que la recherche ouverte (Exa, puis un agent Claude avec recherche web) fait remonter.
- Dès qu'un **type de document** utile apparaît, même une seule fois (étude de ruissellement d'une intercommunalité, porter à connaissance, OAP, délibération…), il devient candidat au socle.
- Une recherche du socle peut alors passer en mode moins cher et plus précis (par exemple le mode *answer* d'Exa, ou une requête ciblée) plutôt qu'en mode agent.
- À terme, le socle bouge peu, mais la part de découverte reste.

## 3. Maîtriser le coût

- Pas d'empilement de modes agent les uns sur les autres : au total, cela ne doit pas coûter plus qu'un seul agent Claude (Claude Platform) qui fait ses propres recherches web.
- Toute recherche payante doit avoir un plafond (nombre de requêtes) et être déclenchée par une action volontaire de l'utilisateur.

## 4. Les rapports concurrents ne sont pas la vérité codée

- Un rapport externe (par exemple ELI SCAN) sert de **point de comparaison**, pas de source de vérité intégrée au code.
- On ne code jamais une règle pour retrouver un chiffre précis d'un rapport sur une parcelle donnée.
- En cas d'écart, on vérifie **qui a raison par les sources** (règlement, cadastre, base publique), éventuellement avec un agent de vérification. Si l'écart vient de nous, on corrige la méthode générale, pas le cas.
- Un résultat obtenu par une démarche de recherche bien pensée, qui raisonne par elle-même, est préférable à un résultat qui « colle » parce qu'on l'a forcé.
