# Prototype PLU : que peut-on construire ici ?

Site statique (GitHub Pages) : https://vinstelp.github.io/prototype-plu/

Une adresse, une référence cadastrale ou un clic sur la carte, et l'outil enchaîne :

1. **Collecte** : parcelle et voisines (cadastre IGN), PLU, zone, servitudes et prescriptions (Géoportail de l'Urbanisme), risques (Géorisques), relief (RGE ALTI), cours d'eau (BD TOPO), prix (DVF Cerema).
2. **Règlement** : le PDF de la zone est lu dans le navigateur (pdf.js). Sans clé, extraction par mots-clés ; avec une clé Claude, lecture complète avec article, page et citation pour chaque règle.
3. **Gabarit et implantations** : reculs, exclusions (EBC, emplacements réservés, berges), puis bâtiments testés à 18 orientations. Trois scénarios : surface maximale, moins de terrassement, laisse passer l'eau.
4. **Croisements** : eau et pente, eau et parking enterré, emprise non atteinte, etc., chaque constat avec une parade.
5. **Bilan promoteur** par compte à rebours (prix DVF, hypothèses modifiables).
6. **Rapport** imprimable : Découverte, Scan ou Pro, avec sources.

La clé Claude reste dans le navigateur (localStorage) et n'est envoyée qu'à api.anthropic.com.

Pas de build : modules ES dans `js/`. Après une modification, lancer `./bump.sh` pour changer la version des modules (contourne le cache de GitHub Pages), puis pousser sur `main`.
