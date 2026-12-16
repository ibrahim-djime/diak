# Rapport initial — Page Concours

## Organisation réalisée

- Page remaniée avec sept onglets principaux et sous-rubriques.
- Dix universités publiques enregistrées.
- Structures documentées pour USTTB, UYOB, USSGB, UKB et l’Université de Ségou.
- Aucun logo ni campus fictif n’a été créé.
- Aucune annonce ouverte ni montant non vérifié n’a été publié.

## Sources configurées

DGESRS, ministère de l’Enseignement supérieur, Campus Mali, CENOU, USTTB, USSGB, UKB, UYOB et Université de Ségou.

## Vérification

- Interface responsive prévue pour ordinateur et téléphone.
- Recherche locale sur universités, sigles, structures et annonces.
- Collecteur Node.js indépendant sans dépendance externe.
- Les données brutes restent séparées des données publiées.
- Page ouverte localement dans le navigateur : chargement réussi, indicateurs réels affichés, dix universités chargées et sous-rubriques visibles.
- Recherche testée avec `USTTB` : résultat universitaire correct affiché dans une modale.
- Rectification supplémentaire vérifiée : les trois onglets principaux sont `Concours`, `Orientation` et `Informations`.
- Deux rangées d’onglets d’Orientation vérifiées : universités sur la première rangée, rubriques de l’université sur la seconde.
- Bandeau de bourses vérifié avec les opportunités du catalogue Bourses déjà existant ; le lien pointe vers `bourses/bourses.html`.
- Image locale du bandeau téléchargée dans `concours/frontend/assets/bourses/students-campus.jpg`, avec fichier de provenance.
- Recherche testée avec `FLLSL` : résultat de la faculté retourné correctement.
- Correction finale vérifiée dans le navigateur : ancien bloc titre/recherche supprimé, bandeau visible, trois onglets principaux visibles, sous-onglets Concours limités à SUJETS, OUVERTS et RÉSULTATS.
- Orientation vérifiée sur ordinateur : deux rangées de facultés, fiche FST avec bloc dossier pratique, liste d’actions et statut de vérification.
- Informations vérifié : cartes universitaires compactes sans sous-onglets, liens officiels directs pour les adresses confirmées.
- Rendu mobile non automatisé dans cette session : seule la mise en œuvre responsive est disponible, les captures téléphones restent à effectuer sur appareil réel.
- Syntaxe JavaScript vérifiée avec `node --check`.
- Six tests du noyau du collecteur exécutés avec succès.

## Résultats du premier passage du collecteur

- 8 sources accessibles ou examinées ; 3 sources indisponibles ou en erreur.
- Aucun élément brut publié automatiquement.
- 0 annonce normalisée ou rejetée.
- 1 lien PDF institutionnel détecté sur UKB.

## À compléter

- Facultés et structures des universités Gao, Kayes, Sikasso, Tombouctou et Bandiagara.
- Photos et logos officiels lorsque leur réutilisation est confirmée.
- Formations, conditions d’accès, frais, dates et listes d’admis.
- Collecte automatisée des annonces en fonction des pages institutionnelles réellement observées.
