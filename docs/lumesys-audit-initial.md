# Corrections de la section Informations

## Corrections apportées

- Les pages d’accueil et Informations lancent maintenant la récupération du fil sans attendre la localisation ni les préférences du visiteur. La personnalisation réordonne les articles quand ses données deviennent disponibles.
- Une panne du service de traduction ne vide plus les cartes déjà récupérées : les titres et résumés originaux restent affichés.
- La requête des articles du jour réessaie les erreurs Firestore transitoires, puis utilise uniquement les articles du jour présents dans le cache ; elle ne réintroduit pas d’anciens articles.
- La sélection géographique ne classe plus un article comme local uniquement parce que son média est établi dans le pays du visiteur.
- Les collecteurs Firebase, CLI, local et Cloudflare utilisent le catalogue de sources du code ; `info_sources` sert au suivi, pas à retrouver ni remplacer les URL du catalogue.
- Le mode `collect:public` consulte les 300 sources et produit `feed.json` et `sources-status.json` sans initialiser Firebase Admin ; le modèle de workflow destiné au dépôt Pages séparé prévoit le cron `7,37 * * * *`, `workflow_dispatch` et `cancel-in-progress: false`.
- Les deux pages lisent le flux publié par URL absolue en mode CORS normal, contrôlent `generatedAt` et chaque `publishedAt` sur 24 heures glissantes, et ne conservent pas le flux dans le cache du service worker. La copie locale n’est utilisée qu’en repli et son état indique maintenant l’indisponibilité du flux publié.
- Les images absentes ou invalides utilisent un visuel neutre ; les articles sans géographie d’événement explicite sont désormais marqués comme « inconnus », sans être présentés comme internationaux à partir du seul pays du média.
- Pour un compte connecté, la personnalisation lit son profil et ses événements/sessions Firestore avec un filtre `visitorId == uid` et des limites de résultats ; les erreurs de lecture sont signalées et les préférences locales restent disponibles en repli.
- Le collecteur Firebase crée ou actualise `info_feed_state/current` dès le début d’un cycle, partage le verrou `info_feed_state/collector_lock` et écrit les sources et articles en lots compatibles avec les limites Firestore.
- L’extraction RSS prend en charge les images `media:thumbnail` et celles intégrées au contenu, ainsi que les catégories et lieux d’événement explicites ; les images non HTTP(S) sont rejetées.
- La date de publication reste séparée de la date de collecte et de synchronisation. La classification politique reconnaît aussi les formes dérivées de « diplomatie ».
- Les trois cartes d’exemple codées en dur ont été supprimées de l’accueil ; la grille n’affiche plus que les articles issus du fil.
- Les sélections visent les répartitions géographiques et d’intérêts 70/30 selon les articles disponibles, sans utiliser le pays du média comme lieu de l’événement. Aucune règle Firestore n’a été modifiée.

## Vérification locale — 7 décembre 2026

- `npm --prefix .\firebase\functions test` : 16/16 tests réussis. Les vérifications Node des fichiers modifiés et `git diff --check` sont passées.
- `npm --prefix .\firebase\functions run collect:public` a consulté les 300 sources sans identifiants ni écritures Firestore : 160 sources avec articles, 3 sans article et 137 en échec ; 3 824 articles acceptés avant déduplication et filtre de fraîcheur, 2 497 disponibles dans la fenêtre de 24 heures et 500 conservés dans le flux (478 794 octets). `sources-status.json` contient le statut par source.
- Les pages locales `index.html` et `informations.html` ont rendu chacune 12 cartes initiales distinctes. Les titres, sources, liens originaux, images (ou visuel neutre) et dates de publication ont été comparés aux documents correspondants du JSON ; les 12 cartes de chaque page étaient récentes et cohérentes. Une image absente est affichée avec le visuel neutre.
- Le chargement progressif d’`informations.html` a ajouté 12 cartes supplémentaires après défilement, puis 12 autres avec « Voir plus » ; les identifiants affichés sont restés distincts.
- Le flux a été généré à `2026-12-07T15:00:02Z`. Les cartes ont été filtrées à nouveau au moment de leur affichage ; à mesure que le flux vieillissait, les articles sortis de la fenêtre glissante de 24 heures n’étaient plus proposés.

## Limites non levées

- L’URL publiée `https://ibrahim-djime.github.io/lumesys-feed/feed.json` répond actuellement HTTP 404. La lecture depuis Vercel et son CORS ne peuvent donc pas être validés : aucune réponse JSON publiée n’existe à lire. Le navigateur a utilisé la copie locale fraîche, en affichant explicitement que le flux publié était indisponible. Le dépôt Pages distinct et son workflow doivent être créés/activés puis publiés avant le test réel depuis Vercel ; si la lecture cross-origin échoue alors, une réécriture de même origine sera nécessaire.
- Le JSON généré contient 500 articles avec pays du média, mais aucun pays, région, ville ou lieu d’événement explicite (`0/500`). La sélection ne peut donc pas prouver ni garantir une répartition géographique locale/internationale de 70/30 sans inventer la géographie ; le code garde ces lieux inconnus distincts des pays des médias.
- Le navigateur de validation était anonyme, sans localisation de profil, préférences ni échantillon de comportements. Les répartitions personnalisées 70/30 ne peuvent pas être certifiées sur cet utilisateur local ; elles s’appliqueront à partir d’un profil authentifié et des signaux réellement disponibles.
- La collecte publique locale ne remplit pas les collections Firestore. Le mode Admin existant n’a pas été exécuté, faute d’identifiants. Aucune règle Firestore n’a été modifiée par cette correction.
- Aucun commit, push ni déploiement n’a été effectué. Les changements préexistants dans `firestore.rules` et `firebase/firestore.rules` sont restés intacts.

## Mise à jour locale — 8 décembre 2026

### Opérations réellement réalisées

- Le collecteur public a été relancé localement sans Firebase Admin, sans écriture Firestore et sans secret.
- `firebase/functions/publication/feed.json`, `home-feed.json` et `sources-status.json` ont été régénérés dans le dossier de publication.
- Les tests Node ont été relancés : 18/18 tests réussis.
- Le chargement navigateur a été préparé pour utiliser `home-feed.json` sur l’accueil et `feed.json` sur Informations.
- Une course 250 ms a été ajoutée entre le flux publié et le repli local.
- Le cache du service worker prend maintenant en compte `feed.json`, `home-feed.json` et `sources-status.json`, rejette les données générées de plus de 24 heures et n’utilise une copie locale que pour un flux encore récent.
- Une extraction vérifiable de lieux d’événement à partir du titre, du résumé et des catégories a été ajoutée pour les pays, régions et villes connus. Une détection seulement explicite reste marquée avec un niveau de confiance.
- Le dossier hors dépôt `C:\Users\Mr DIAKITE\Desktop\Code\lumesys-feed-prepared\` a été préparé avec `README.md` et `.github/workflows/collect-feed.yml`.

### Résultats de la collecte réelle du 8 décembre 2026

- Sources prévues : 300.
- Sources consultées : 300.
- Sources ayant fourni des articles : 157.
- Sources consultées sans article : 3.
- Sources en échec : 140.
- Articles extraits acceptés avant déduplication/fenêtre : 3 760.
- Articles dédupliqués : 6.
- Articles rejetés avant fenêtre : 61.
- Motifs de rejet avant fenêtre : 1 date absente, 45 dates futures, 15 dates invalides.
- Articles hors fenêtre ou futurs rejetés lors du filtrage public : 1 185 hors 24 heures et 1 futur.
- Articles récents disponibles : 2 569.
- Articles conservés dans `feed.json` : 500.
- Articles conservés dans `home-feed.json` : 80.
- Taille réelle de `feed.json` : 488 815 octets.
- Taille réelle de `home-feed.json` : 80 158 octets.
- Taille réelle de `sources-status.json` : 136 743 octets.
- `generatedAt` du flux : `2026-12-08T08:36:55.610Z`.
- `generatedAt` du flux accueil : `2026-12-08T08:36:59.561Z`.
- Lieux identifiés dans la collection réelle : 247 articles sur 500; 253 restent inconnus.

### Répartition géographique observée dans le fichier complet

L'extraction a produit des valeurs vérifiables pour Mali, Sénégal, Burkina Faso, Niger, Bénin, Côte d’Ivoire, Ghana, Nigeria, Kenya, Tanzanie, RDC, Cameroun, Maroc, Algérie, Égypte, Gambie, Gabon, Togo, Guinée, Tchad, Afrique du Sud, France, États-Unis et Chine. 253 articles sur 500 restent inconnus. Il n'est donc pas validé que 70 % des articles d'une sélection finale soient locaux pour tous les visiteurs.

### Vérifications HTTP et profil utilisateur

- `https://ibrahim-djime.github.io/lumesys-feed/feed.json` répond actuellement HTTP 404.
- `https://ibrahim-djime.github.io/lumesys-feed/home-feed.json` répond actuellement HTTP 404.
- Ces résultats confirment l’absence du dépôt Pages/publié, pas une erreur CORS.
- Aucun navigateur Chromium/Chrome/Edge disponible n’a été détecté dans cet environnement. Aucun profil Chrome DevTools, Lighthouse ou Playwright n’a pu être exécuté.
- Les mesures avant/après demandées ne peuvent donc pas être annoncées comme réalisées.
- Aucun profil authentifié réel n'était disponible pour tester les intérêts, la localisation et les signaux comportementaux.

### Dépôt `lumesys-feed-prepared`

Chemin complet : `C:\Users\Mr DIAKITE\Desktop\Code\lumesys-feed-prepared\`

Fichiers contenus :

- `README.md`
- `.github/workflows/collect-feed.yml`

Le dossier ne contient aucun JSON généré et aucun secret.
