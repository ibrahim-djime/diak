# Arborescence du projet Lumesys

> **Règle obligatoire pour toute intervention future :** après toute création, suppression, modification ou tout déplacement de fichier ou dossier, exécuter `node tools/update-arborescence.js` et inclure la mise à jour de `ARBORESCENCE.md` dans la même intervention.

Ce document est la référence de l’organisation locale du dépôt. Son inventaire est généré depuis les fichiers réellement présents; ne le modifiez pas manuellement. Pour le régénérer, lancer `node tools/update-arborescence.js` depuis n’importe quel répertoire.

## Fichiers principaux

- `index.html` — Page d’accueil du site.
- `style4.css` — Feuille de style principale partagée.
- `scripts.js` — Interactions de la page d’accueil et chargement des suggestions.
- `scripts2.js` — Script partagé par les pages de ressources téléchargeables.
- `manifest.json` — Métadonnées de l’application web progressive.
- `service-worker.js` — Cache hors ligne et ressources précachées.
- `robots.txt` — Directives destinées aux robots d’indexation.
- `sitemap.xml` — Pages publiques déclarées pour l’indexation.
- `.gitignore` — Règles Git pour les fichiers exclus du suivi.
- `.firebaserc` — Association locale du dépôt avec le projet Firebase.
- `firestore.indexes.json` — Définition des index Firestore.
- `firestore.rules` — Règles Firestore à la racine.
- `firebase/firebase.json` — Configuration Firebase du dépôt.
- `firebase/firestore.rules` — Règles Firestore du sous-projet Firebase.
- `Lang/language.js` — Moteur de traduction partagé.
- `information/info-feed.mjs` — Chargement et normalisation du flux d’actualités.
- `scripts/generate-sitemap.js` — Générateur du sitemap public.
- `profile/firebase-init.js` — Façade d’initialisation Firebase utilisée par le site.
- `message/messagerie.html` — Page de messagerie référencée par l’accueil.
- `messagerie/messagerie.html` — Autre page de messagerie, conservée séparément.
- `data/index.json` — Jeu de données JSON volumineux.
- `tools/update-arborescence.js` — Générateur de la présente documentation.
- `9196044ab3d05f7cd53d177ed4541896.txt` — Fichier de validation de domaine.
- `BingSiteAuth.xml` — Fichier de validation Bing.
- `googlef3c159762bae25e5.html` — Fichier de validation Google.
- `yandex_983e7a3b50a4c1c3.html` — Fichier de validation Yandex.
- `workflows` — Ancien workflow YAML de déploiement, conservé tel quel à la racine.

## Rôle des dossiers à la racine

- `.github/` — Workflows et configuration GitHub.
- `.github/workflows/` — Workflows GitHub Actions.
- `.kilo/` — Configuration des outils de développement.
- `about/` — Page et styles de présentation du projet.
- `art/` — Page et ressources de la rubrique artistique.
- `article/` — Ressources de catalogue liées aux articles.
- `article/Chaussures1/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/Chaussures2/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/Chaussures3/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/Chaussures4/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/Chaussures_01/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/chemise/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/lacoste/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/pantalons/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `article/tissu_01/` — Sous-dossier de `article/`; contenu détaillé dans l’inventaire complet.
- `Articles/` — Images des catégories du catalogue.
- `Articles/bazin/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/cafePresse/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/Chaussures/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/chemise/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/lacoste2/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/maillot/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/pantalons/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/parfum/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/sac/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/survet2p/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/survet3p/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/tissu/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/tissu_brode/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `Articles/veste/` — Sous-dossier de `Articles/`; contenu détaillé dans l’inventaire complet.
- `assets/` — Ressources partagées du site, dont les styles communs.
- `assets/css/` — Feuilles de style partagées.
- `bourses/` — Page, styles et scripts de la rubrique des bourses.
- `cloudflare-phone-lookup/` — Worker Cloudflare de recherche par téléphone.
- `cloudflare-phone-lookup/src/` — Code source du worker de recherche par téléphone.
- `cloudflare-worker/` — Worker Cloudflare et tests du flux public.
- `cloudflare-worker/src/` — Code source du worker du flux public.
- `cloudflare-worker/test/` — Tests du worker Cloudflare.
- `concours/` — Page, styles et scripts de la rubrique des concours.
- `data/` — Données partagées du site.
- `dataconnect/` — Schéma et configuration Firebase Data Connect.
- `dataconnect/connector/` — Définitions des connecteurs Data Connect.
- `dataconnect/schema/` — Schémas de données Data Connect.
- `docs/` — Documents et rapports du projet.
- `download/` — Pages et styles des ressources téléchargeables.
- `firebase/` — Configuration Firebase, fonctions et règles backend.
- `firebase/client/` — Initialisation et modules Firebase côté client.
- `firebase/functions/` — Fonctions backend de collecte et publication.
- `firebase/functions/publication/` — Sous-dossier de `firebase/functions/`; contenu détaillé dans l’inventaire complet.
- `firebase/functions/scripts/` — Scripts de maintenance des fonctions backend.
- `firebase/functions/templates/` — Sous-dossier de `firebase/functions/`; contenu détaillé dans l’inventaire complet.
- `firebase/functions/templates/lumesys-feed/` — Sous-dossier de `firebase/functions/templates/`; contenu détaillé dans l’inventaire complet.
- `functions/` — Projet de fonctions serverless Firebase.
- `functions/src/` — Code source du projet de fonctions serverless.
- `ico/` — Icônes SVG de navigation et de fonctionnalités.
- `icone/` — Icônes et images des réseaux sociaux.
- `images/` — Images partagées, illustrations et icônes du site.
- `Img/` — Ressources d’images du site.
- `Img/img/` — Sous-dossier de ressources d’images.
- `information/` — Pages, scripts, styles et données de la rubrique Informations.
- `information/data/` — Données sources propres à la rubrique Informations.
- `Lang/` — Moteur de langue et dictionnaires de traduction.
- `language/` — Pages d’accès aux langues.
- `legal/` — Pages et ressources juridiques.
- `logo/` — Logos et variantes de marque.
- `maison/` — Images de la rubrique Maison.
- `message/` — Interface de messagerie avec ses scripts et sa documentation.
- `messagerie/` — Page et ressources de l’autre interface de messagerie.
- `noms/` — Photos et vignettes associées aux noms/profils.
- `pol/` — Polices et ressources graphiques.
- `pop/` — Images de produits ou de présentation.
- `profile/` — Scripts et styles de profil, téléphone et avatar.
- `scripts/` — Scripts partagés et utilitaires du site.
- `suggestion/` — Pages de suggestions chargées par la page d’accueil.
- `tapc/` — Fichiers de données JSON de la rubrique TAPC.
- `tools/` — Outils locaux de développement et de maintenance.
- `y/` — Application web distincte dans le dépôt.
- `Z/` — Interfaces et données des rubriques vidéo, films et jeux.
- `Z/tests/` — Tests de l’application vidéo et jeux.

**À ne pas confondre :** `message/` contient l’interface de messagerie référencée par l’accueil et ses fonctions associées; `messagerie/` contient une autre page autonome déplacée séparément.

## Inventaire complet

L’arborescence ci-dessous inclut les dossiers, sous-dossiers et fichiers locaux. Les dossiers techniques ou temporaires suivants sont exclus : `.cache/`, `.git/`, `.next/`, `.nuxt/`, `.parcel-cache/`, `.pytest_cache/`, `.ruff_cache/`, `.turbo/`, `__pycache__/`, `cache/`, `caches/`, `coverage/`, `node_modules/`, `playwright-report/`, `temp/`, `test-results/`, `tmp/`. Les liens symboliques sont marqués par `@`.

<details>
<summary>Afficher l’arborescence complète</summary>

```text
diak-github/
├── .github/
│   └── workflows/
│       ├── indexnow.yml
│       └── seo-sitemap.yml
├── .kilo/
│   ├── .gitignore
│   └── kilo.jsonc
├── about/
│   ├── about-page.css
│   ├── about.css
│   └── page5.html
├── art/
│   └── Page7.html
├── article/
│   ├── Chaussures1/
│   │   ├── IMG-20250109-WA0110.jpg
│   │   ├── IMG-20250109-WA0111.jpg
│   │   ├── IMG-20250109-WA0112.jpg
│   │   ├── IMG-20250109-WA0113.jpg
│   │   ├── IMG-20250109-WA0114.jpg
│   │   ├── IMG-20250109-WA0115.jpg
│   │   ├── IMG-20250109-WA0116.jpg
│   │   ├── IMG-20250109-WA0117.jpg
│   │   ├── IMG-20250109-WA0118.jpg
│   │   ├── IMG-20250109-WA0119.jpg
│   │   ├── IMG-20250109-WA0120.jpg
│   │   ├── IMG-20250109-WA0121.jpg
│   │   ├── IMG-20250109-WA0122.jpg
│   │   ├── IMG-20250109-WA0123.jpg
│   │   ├── IMG-20250109-WA0124.jpg
│   │   ├── IMG-20250109-WA0125.jpg
│   │   └── IMG-20250109-WA0126.jpg
│   ├── Chaussures2/
│   │   ├── IMG-20250108-WA0138.jpg
│   │   ├── IMG-20250109-WA0014.jpg
│   │   ├── IMG-20250109-WA0015.jpg
│   │   ├── IMG-20250109-WA0016.jpg
│   │   ├── IMG-20250109-WA0017.jpg
│   │   ├── IMG-20250109-WA0018.jpg
│   │   └── IMG-20250109-WA0019.jpg
│   ├── Chaussures3/
│   │   ├── IMG-20250109-WA0146.jpg
│   │   ├── IMG-20250109-WA0147.jpg
│   │   ├── IMG-20250109-WA0148.jpg
│   │   ├── IMG-20250109-WA0149.jpg
│   │   ├── IMG-20250109-WA0150.jpg
│   │   ├── IMG-20250109-WA0151.jpg
│   │   ├── IMG-20250109-WA0165.jpg
│   │   ├── IMG-20250109-WA0166.jpg
│   │   ├── IMG-20250109-WA0167.jpg
│   │   ├── IMG-20250109-WA0168.jpg
│   │   └── IMG-20250109-WA0169.jpg
│   ├── Chaussures4/
│   │   ├── IMG-20250108-WA0193.jpg
│   │   ├── IMG-20250108-WA0194.jpg
│   │   ├── IMG-20250108-WA0196.jpg
│   │   ├── IMG-20250108-WA0197.jpg
│   │   ├── IMG-20250108-WA0198.jpg
│   │   ├── IMG-20250108-WA0199.jpg
│   │   ├── IMG-20250108-WA0201.jpg
│   │   └── IMG-20250108-WA0202.jpg
│   ├── Chaussures_01/
│   │   ├── IMG-20250125-WA0000.jpg
│   │   ├── IMG-20250125-WA0001.jpg
│   │   ├── IMG-20250125-WA0002.jpg
│   │   ├── IMG-20250125-WA0003.jpg
│   │   ├── IMG-20250125-WA0004.jpg
│   │   ├── IMG-20250125-WA0005.jpg
│   │   ├── IMG-20250125-WA0006.jpg
│   │   ├── IMG-20250125-WA0007.jpg
│   │   ├── IMG-20250125-WA0008.jpg
│   │   ├── IMG-20250125-WA0009.jpg
│   │   ├── IMG-20250125-WA0010.jpg
│   │   ├── IMG-20250125-WA0011.jpg
│   │   ├── IMG-20250125-WA0012.jpg
│   │   └── IMG-20250125-WA0013.jpg
│   ├── chemise/
│   │   ├── IMG-20250109-WA0004.jpg
│   │   ├── IMG-20250109-WA0005.jpg
│   │   ├── IMG-20250109-WA0006.jpg
│   │   ├── IMG-20250109-WA0007.jpg
│   │   ├── IMG-20250109-WA0008.jpg
│   │   ├── IMG-20250109-WA0009.jpg
│   │   ├── IMG-20250109-WA0010.jpg
│   │   ├── IMG-20250109-WA0011.jpg
│   │   ├── IMG-20250109-WA0012.jpg
│   │   └── IMG-20250109-WA0013.jpg
│   ├── lacoste/
│   │   ├── IMG-20250109-WA0056.jpg
│   │   ├── IMG-20250109-WA0057.jpg
│   │   ├── IMG-20250109-WA0058.jpg
│   │   ├── IMG-20250109-WA0059.jpg
│   │   ├── IMG-20250109-WA0060.jpg
│   │   ├── IMG-20250109-WA0061.jpg
│   │   ├── IMG-20250109-WA0062.jpg
│   │   ├── IMG-20250109-WA0063.jpg
│   │   ├── IMG-20250109-WA0064.jpg
│   │   ├── IMG-20250109-WA0065.jpg
│   │   ├── IMG-20250109-WA0066.jpg
│   │   ├── IMG-20250109-WA0067.jpg
│   │   ├── IMG-20250109-WA0069.jpg
│   │   └── IMG-20250109-WA0071.jpg
│   ├── pantalons/
│   │   ├── IMG-20250109-WA0109.jpg
│   │   └── IMG-20250109-WA0128.jpg
│   └── tissu_01/
│       ├── IMG-20250125-WA0014.jpg
│       ├── IMG-20250125-WA0015.jpg
│       ├── IMG-20250125-WA0016.jpg
│       ├── IMG-20250125-WA0017.jpg
│       ├── IMG-20250125-WA0018.jpg
│       ├── IMG-20250125-WA0019.jpg
│       ├── IMG-20250125-WA0020.jpg
│       ├── IMG-20250125-WA0021.jpg
│       ├── IMG-20250125-WA0022.jpg
│       ├── IMG-20250125-WA0023.jpg
│       ├── IMG-20250125-WA0024.jpg
│       ├── IMG-20250125-WA0025.jpg
│       ├── IMG-20250125-WA0026.jpg
│       ├── IMG-20250125-WA0027.jpg
│       ├── IMG-20250125-WA0028.jpg
│       ├── IMG-20250125-WA0029.jpg
│       ├── IMG-20250125-WA0030.jpg
│       ├── IMG-20250125-WA0031.jpg
│       ├── IMG-20250125-WA0032.jpg
│       ├── IMG-20250125-WA0033.jpg
│       └── IMG-20250125-WA0034.jpg
├── Articles/
│   ├── bazin/
│   │   ├── IMG-20250110-WA0027.jpg
│   │   ├── IMG-20250110-WA0028.jpg
│   │   ├── IMG-20250110-WA0029.jpg
│   │   ├── IMG-20250110-WA0030.jpg
│   │   ├── IMG-20250110-WA0031.jpg
│   │   ├── IMG-20250110-WA0032.jpg
│   │   ├── IMG-20250110-WA0033.jpg
│   │   ├── IMG-20250110-WA0034.jpg
│   │   ├── IMG-20250110-WA0035.jpg
│   │   ├── IMG-20250110-WA0036.jpg
│   │   ├── IMG-20250110-WA0037.jpg
│   │   ├── IMG-20250110-WA0038.jpg
│   │   ├── IMG-20250110-WA0039.jpg
│   │   ├── IMG-20250110-WA0040.jpg
│   │   ├── IMG-20250110-WA0041.jpg
│   │   ├── IMG-20250110-WA0042.jpg
│   │   ├── IMG-20250110-WA0043.jpg
│   │   ├── IMG-20250110-WA0044.jpg
│   │   ├── IMG-20250110-WA0045.jpg
│   │   ├── IMG-20250110-WA0046.jpg
│   │   └── IMG-20250110-WA0047.jpg
│   ├── cafePresse/
│   │   ├── IMG-20250108-WA0142.jpg
│   │   ├── IMG-20250108-WA0145.jpg
│   │   ├── IMG-20250108-WA0147.jpg
│   │   ├── IMG-20250108-WA0150.jpg
│   │   ├── IMG-20250108-WA0152.jpg
│   │   ├── IMG-20250108-WA0155.jpg
│   │   ├── IMG-20250108-WA0158.jpg
│   │   └── IMG-20250108-WA0160.jpg
│   ├── Chaussures/
│   │   ├── IMG-20250108-WA0000.jpg
│   │   ├── IMG-20250108-WA0002.jpg
│   │   ├── IMG-20250108-WA0003.jpg
│   │   ├── IMG-20250108-WA0004.jpg
│   │   ├── IMG-20250108-WA0005.jpg
│   │   ├── IMG-20250108-WA0006.jpg
│   │   ├── IMG-20250108-WA0007.jpg
│   │   ├── IMG-20250108-WA0008.jpg
│   │   ├── IMG-20250108-WA0009.jpg
│   │   ├── IMG-20250108-WA0010.jpg
│   │   ├── IMG-20250108-WA0011.jpg
│   │   ├── IMG-20250108-WA0012.jpg
│   │   ├── IMG-20250108-WA0013.jpg
│   │   ├── IMG-20250108-WA0014.jpg
│   │   ├── IMG-20250108-WA0015.jpg
│   │   ├── IMG-20250108-WA0016.jpg
│   │   ├── IMG-20250108-WA0019.jpg
│   │   ├── IMG-20250108-WA0020.jpg
│   │   ├── IMG-20250108-WA0021.jpg
│   │   ├── IMG-20250108-WA0022.jpg
│   │   ├── IMG-20250108-WA0023.jpg
│   │   ├── IMG-20250108-WA0024.jpg
│   │   ├── IMG-20250108-WA0025.jpg
│   │   ├── IMG-20250108-WA0026.jpg
│   │   ├── IMG-20250108-WA0027.jpg
│   │   ├── IMG-20250108-WA0028.jpg
│   │   ├── IMG-20250108-WA0029.jpg
│   │   ├── IMG-20250108-WA0030.jpg
│   │   ├── IMG-20250108-WA0031.jpg
│   │   ├── IMG-20250108-WA0032.jpg
│   │   ├── IMG-20250108-WA0033.jpg
│   │   ├── IMG-20250108-WA0034.jpg
│   │   ├── IMG-20250108-WA0035.jpg
│   │   ├── IMG-20250108-WA0036.jpg
│   │   ├── IMG-20250108-WA0037.jpg
│   │   ├── IMG-20250108-WA0038.jpg
│   │   ├── IMG-20250108-WA0039.jpg
│   │   ├── IMG-20250108-WA0040.jpg
│   │   ├── IMG-20250108-WA0041.jpg
│   │   ├── IMG-20250108-WA0042.jpg
│   │   ├── IMG-20250108-WA0043.jpg
│   │   ├── IMG-20250108-WA0044.jpg
│   │   ├── IMG-20250108-WA0045.jpg
│   │   ├── IMG-20250108-WA0046.jpg
│   │   ├── IMG-20250108-WA0047.jpg
│   │   ├── IMG-20250108-WA0048.jpg
│   │   ├── IMG-20250108-WA0049.jpg
│   │   ├── IMG-20250108-WA0050.jpg
│   │   ├── IMG-20250108-WA0051.jpg
│   │   ├── IMG-20250108-WA0052.jpg
│   │   ├── IMG-20250108-WA0053.jpg
│   │   ├── IMG-20250108-WA0054.jpg
│   │   ├── IMG-20250108-WA0055.jpg
│   │   ├── IMG-20250108-WA0056.jpg
│   │   ├── IMG-20250108-WA0057.jpg
│   │   ├── IMG-20250108-WA0058.jpg
│   │   ├── IMG-20250108-WA0059.jpg
│   │   ├── IMG-20250108-WA0061.jpg
│   │   ├── IMG-20250108-WA0062.jpg
│   │   ├── IMG-20250108-WA0064.jpg
│   │   ├── IMG-20250108-WA0065.jpg
│   │   ├── IMG-20250108-WA0066.jpg
│   │   ├── IMG-20250108-WA0067.jpg
│   │   ├── IMG-20250108-WA0068.jpg
│   │   ├── IMG-20250108-WA0069.jpg
│   │   ├── IMG-20250108-WA0070.jpg
│   │   ├── IMG-20250108-WA0072.jpg
│   │   ├── IMG-20250108-WA0074.jpg
│   │   └── IMG-20250108-WA0077.jpg
│   ├── chemise/
│   │   ├── IMG-20250108-WA0075.jpg
│   │   ├── IMG-20250108-WA0076.jpg
│   │   ├── IMG-20250108-WA0078.jpg
│   │   ├── IMG-20250108-WA0079.jpg
│   │   ├── IMG-20250108-WA0080.jpg
│   │   ├── IMG-20250108-WA0081.jpg
│   │   ├── IMG-20250108-WA0082.jpg
│   │   ├── IMG-20250108-WA0093.jpg
│   │   ├── IMG-20250108-WA0094.jpg
│   │   ├── IMG-20250108-WA0095.jpg
│   │   ├── IMG-20250108-WA0096.jpg
│   │   ├── IMG-20250108-WA0097.jpg
│   │   ├── IMG-20250108-WA0098.jpg
│   │   ├── IMG-20250108-WA0099.jpg
│   │   ├── IMG-20250108-WA0100.jpg
│   │   ├── IMG-20250108-WA0101.jpg
│   │   ├── IMG-20250108-WA0102.jpg
│   │   ├── IMG-20250108-WA0103.jpg
│   │   ├── IMG-20250108-WA0104.jpg
│   │   ├── IMG-20250108-WA0105.jpg
│   │   ├── IMG-20250108-WA0106.jpg
│   │   ├── IMG-20250108-WA0107.jpg
│   │   ├── IMG-20250108-WA0108.jpg
│   │   ├── IMG-20250108-WA0109.jpg
│   │   ├── IMG-20250108-WA0110.jpg
│   │   ├── IMG-20250108-WA0111.jpg
│   │   ├── IMG-20250108-WA0112.jpg
│   │   ├── IMG-20250108-WA0113.jpg
│   │   ├── IMG-20250108-WA0114.jpg
│   │   ├── IMG-20250108-WA0115.jpg
│   │   ├── IMG-20250108-WA0116.jpg
│   │   └── IMG-20250108-WA0117.jpg
│   ├── lacoste2/
│   │   ├── IMG-20250109-WA0092.jpg
│   │   ├── IMG-20250109-WA0093.jpg
│   │   ├── IMG-20250109-WA0094.jpg
│   │   ├── IMG-20250109-WA0095.jpg
│   │   ├── IMG-20250109-WA0096.jpg
│   │   ├── IMG-20250109-WA0097.jpg
│   │   ├── IMG-20250109-WA0098.jpg
│   │   ├── IMG-20250109-WA0099.jpg
│   │   ├── IMG-20250109-WA0100.jpg
│   │   ├── IMG-20250109-WA0101.jpg
│   │   ├── IMG-20250109-WA0102.jpg
│   │   ├── IMG-20250109-WA0103.jpg
│   │   ├── IMG-20250109-WA0104.jpg
│   │   ├── IMG-20250109-WA0105.jpg
│   │   └── IMG-20250109-WA0106.jpg
│   ├── maillot/
│   │   ├── IMG-20250109-WA0072.jpg
│   │   ├── IMG-20250109-WA0073.jpg
│   │   ├── IMG-20250109-WA0074.jpg
│   │   ├── IMG-20250109-WA0075.jpg
│   │   ├── IMG-20250109-WA0076.jpg
│   │   ├── IMG-20250109-WA0077.jpg
│   │   ├── IMG-20250109-WA0078.jpg
│   │   ├── IMG-20250109-WA0079.jpg
│   │   ├── IMG-20250109-WA0080.jpg
│   │   ├── IMG-20250109-WA0081.jpg
│   │   ├── IMG-20250109-WA0082.jpg
│   │   ├── IMG-20250109-WA0085.jpg
│   │   ├── IMG-20250109-WA0087.jpg
│   │   ├── IMG-20250109-WA0088.jpg
│   │   ├── IMG-20250109-WA0089.jpg
│   │   ├── IMG-20250109-WA0090.jpg
│   │   └── IMG-20250109-WA0091.jpg
│   ├── pantalons/
│   │   ├── IMG-20250108-WA0083.jpg
│   │   ├── IMG-20250108-WA0084.jpg
│   │   ├── IMG-20250108-WA0085.jpg
│   │   ├── IMG-20250108-WA0086.jpg
│   │   ├── IMG-20250108-WA0087.jpg
│   │   ├── IMG-20250108-WA0088.jpg
│   │   ├── IMG-20250108-WA0089.jpg
│   │   ├── IMG-20250108-WA0090.jpg
│   │   ├── IMG-20250108-WA0091.jpg
│   │   └── IMG-20250108-WA0092.jpg
│   ├── parfum/
│   │   ├── IMG-20250115-WA0001.jpg
│   │   ├── IMG-20250115-WA0002.jpg
│   │   ├── IMG-20250115-WA0003.jpg
│   │   ├── IMG-20250115-WA0004.jpg
│   │   ├── IMG-20250115-WA0005.jpg
│   │   ├── IMG-20250115-WA0006.jpg
│   │   ├── IMG-20250115-WA0007.jpg
│   │   ├── IMG-20250115-WA0008.jpg
│   │   ├── IMG-20250115-WA0009.jpg
│   │   ├── IMG-20250115-WA0010.jpg
│   │   ├── IMG-20250115-WA0011.jpg
│   │   ├── IMG-20250115-WA0012.jpg
│   │   ├── IMG-20250115-WA0013.jpg
│   │   ├── IMG-20250115-WA0014.jpg
│   │   ├── IMG-20250115-WA0015.jpg
│   │   ├── IMG-20250115-WA0016.jpg
│   │   ├── IMG-20250115-WA0017.jpg
│   │   └── IMG-20250115-WA0018.jpg
│   ├── sac/
│   │   ├── IMG-20250109-WA0130.jpg
│   │   └── IMG-20250109-WA0131.jpg
│   ├── survet2p/
│   │   ├── IMG-20250109-WA0033.jpg
│   │   ├── IMG-20250109-WA0034.jpg
│   │   └── IMG-20250109-WA0043.jpg
│   ├── survet3p/
│   │   ├── IMG-20250109-WA0029.jpg
│   │   ├── IMG-20250109-WA0030.jpg
│   │   ├── IMG-20250109-WA0031.jpg
│   │   ├── IMG-20250109-WA0032.jpg
│   │   ├── IMG-20250109-WA0037.jpg
│   │   ├── IMG-20250109-WA0038.jpg
│   │   ├── IMG-20250109-WA0039.jpg
│   │   ├── IMG-20250109-WA0042.jpg
│   │   ├── IMG-20250109-WA0044.jpg
│   │   ├── IMG-20250109-WA0045.jpg
│   │   └── IMG-20250109-WA0108.jpg
│   ├── tissu/
│   │   ├── IMG-20250108-WA0125.jpg
│   │   ├── IMG-20250108-WA0126.jpg
│   │   ├── IMG-20250108-WA0127.jpg
│   │   ├── IMG-20250108-WA0128.jpg
│   │   ├── IMG-20250108-WA0129.jpg
│   │   ├── IMG-20250108-WA0130.jpg
│   │   ├── IMG-20250108-WA0131.jpg
│   │   ├── IMG-20250108-WA0132.jpg
│   │   ├── IMG-20250108-WA0133.jpg
│   │   ├── IMG-20250108-WA0134.jpg
│   │   ├── IMG-20250108-WA0135.jpg
│   │   ├── IMG-20250108-WA0136.jpg
│   │   ├── IMG-20250108-WA0137.jpg
│   │   ├── IMG-20250108-WA0140.jpg
│   │   ├── IMG-20250108-WA0141.jpg
│   │   ├── IMG-20250108-WA0143.jpg
│   │   ├── IMG-20250108-WA0144.jpg
│   │   ├── IMG-20250108-WA0146.jpg
│   │   ├── IMG-20250108-WA0148.jpg
│   │   ├── IMG-20250108-WA0149.jpg
│   │   ├── IMG-20250108-WA0151.jpg
│   │   ├── IMG-20250108-WA0153.jpg
│   │   ├── IMG-20250108-WA0154.jpg
│   │   ├── IMG-20250108-WA0156.jpg
│   │   ├── IMG-20250108-WA0157.jpg
│   │   ├── IMG-20250108-WA0159.jpg
│   │   ├── IMG-20250108-WA0161.jpg
│   │   ├── IMG-20250108-WA0163.jpg
│   │   ├── IMG-20250108-WA0165.jpg
│   │   ├── IMG-20250108-WA0166.jpg
│   │   ├── IMG-20250108-WA0168.jpg
│   │   ├── IMG-20250108-WA0171.jpg
│   │   ├── IMG-20250108-WA0172.jpg
│   │   ├── IMG-20250108-WA0174.jpg
│   │   ├── IMG-20250108-WA0175.jpg
│   │   ├── IMG-20250108-WA0177.jpg
│   │   ├── IMG-20250108-WA0178.jpg
│   │   ├── IMG-20250108-WA0179.jpg
│   │   ├── IMG-20250108-WA0181.jpg
│   │   ├── IMG-20250108-WA0182.jpg
│   │   ├── IMG-20250108-WA0183.jpg
│   │   ├── IMG-20250108-WA0184.jpg
│   │   ├── IMG-20250108-WA0185.jpg
│   │   ├── IMG-20250108-WA0186.jpg
│   │   ├── IMG-20250108-WA0187.jpg
│   │   ├── IMG-20250108-WA0188.jpg
│   │   ├── IMG-20250108-WA0189.jpg
│   │   ├── IMG-20250108-WA0203.jpg
│   │   ├── IMG-20250108-WA0204.jpg
│   │   ├── IMG-20250108-WA0205.jpg
│   │   ├── IMG-20250108-WA0206.jpg
│   │   ├── IMG-20250108-WA0207.jpg
│   │   ├── IMG-20250108-WA0208.jpg
│   │   ├── IMG-20250108-WA0209.jpg
│   │   ├── IMG-20250108-WA0210.jpg
│   │   ├── IMG-20250108-WA0211.jpg
│   │   ├── IMG-20250108-WA0212.jpg
│   │   ├── IMG-20250108-WA0213.jpg
│   │   ├── IMG-20250108-WA0214.jpg
│   │   ├── IMG-20250108-WA0215.jpg
│   │   ├── IMG-20250108-WA0216.jpg
│   │   ├── IMG-20250108-WA0217.jpg
│   │   ├── IMG-20250108-WA0218.jpg
│   │   ├── IMG-20250108-WA0219.jpg
│   │   ├── IMG-20250108-WA0220.jpg
│   │   ├── IMG-20250108-WA0221.jpg
│   │   └── IMG-20250108-WA0222.jpg
│   ├── tissu_brode/
│   │   ├── IMG-20250110-WA0015.jpg
│   │   ├── IMG-20250110-WA0016.jpg
│   │   ├── IMG-20250110-WA0017.jpg
│   │   ├── IMG-20250110-WA0018.jpg
│   │   ├── IMG-20250110-WA0019.jpg
│   │   ├── IMG-20250110-WA0020.jpg
│   │   ├── IMG-20250110-WA0021.jpg
│   │   ├── IMG-20250110-WA0022.jpg
│   │   ├── IMG-20250110-WA0023.jpg
│   │   ├── IMG-20250110-WA0024.jpg
│   │   └── IMG-20250110-WA0025.jpg
│   └── veste/
│       ├── IMG-20250109-WA0025.jpg
│       ├── IMG-20250109-WA0026.jpg
│       └── IMG-20250109-WA0028.jpg
├── assets/
│   └── css/
│       └── index.css
├── bourses/
│   ├── bourses.css
│   ├── bourses.html
│   └── bourses.js
├── cloudflare-phone-lookup/
│   ├── src/
│   │   └── index.js
│   ├── README.md
│   ├── schema.sql
│   └── wrangler.toml
├── cloudflare-worker/
│   ├── src/
│   │   ├── feed-parser.js
│   │   ├── firestore-write.js
│   │   ├── index.js
│   │   └── sources.js
│   ├── test/
│   │   ├── firestore-write.test.js
│   │   └── sources.test.js
│   ├── package.json
│   ├── worker-configuration.d.ts
│   └── wrangler.toml
├── concours/
│   ├── concours.css
│   ├── concours.html
│   └── concours.js
├── data/
│   └── index.json
├── dataconnect/
│   ├── connector/
│   │   ├── connector.yaml
│   │   ├── mutations.gql
│   │   └── queries.gql
│   ├── schema/
│   │   └── schema.gql
│   └── dataconnect.yaml
├── docs/
│   ├── listing.txt
│   └── lumesys-audit-initial.md
├── download/
│   ├── ibra.css
│   ├── Ibra.html
│   ├── Ibra1_1.html
│   ├── Ibra2_1.html
│   ├── Ibra2_10.html
│   ├── Ibra2_11.html
│   ├── Ibra2_12.html
│   ├── Ibra2_2.html
│   ├── Ibra2_3.html
│   ├── Ibra2_4.html
│   ├── Ibra2_5.html
│   ├── Ibra2_6.html
│   ├── Ibra2_7.html
│   ├── Ibra2_8.html
│   ├── Ibra2_8_1.html
│   ├── Ibra2_8_2.html
│   ├── Ibra2_8_3.html
│   ├── Ibra2_9.html
│   ├── Ibra3_1.html
│   ├── Ibra4_1.html
│   ├── Ibra4_2.html
│   ├── Ibra5_1.html
│   ├── Ibra6_1.html
│   ├── Ibra6_2.html
│   ├── Ibra6_2_1.html
│   ├── Ibra6_2_2.html
│   ├── Ibra6_2_3.html
│   ├── Ibra6_2_4.html
│   ├── Ibra6_2_5.html
│   ├── Ibra6_2_6.html
│   ├── Ibra7_1.html
│   ├── Ibra8_1.html
│   ├── Ibra9_1.html
│   └── Ibra9_2.html
├── firebase/
│   ├── client/
│   │   └── firebase-init.js
│   ├── functions/
│   │   ├── publication/
│   │   │   ├── .nojekyll
│   │   │   ├── feed.json
│   │   │   ├── home-feed.json
│   │   │   └── sources-status.json
│   │   ├── scripts/
│   │   │   ├── migrate-private-profiles.js
│   │   │   └── README.md
│   │   ├── templates/
│   │   │   └── lumesys-feed/
│   │   │       └── rss-feed.yml
│   │   ├── collector-cli.js
│   │   ├── feed-utils.js
│   │   ├── index.js
│   │   ├── index.test.js
│   │   ├── info_sources_seed.json
│   │   ├── local-feed-cli.js
│   │   ├── package-lock.json
│   │   ├── package.json
│   │   ├── public-feed.js
│   │   ├── README.md
│   │   └── source-catalog.js
│   ├── database.rules.json
│   ├── firebase.json
│   ├── firestore.indexes.json
│   ├── firestore.rules
│   ├── INFO-FIRESTORE-REPORT.md
│   ├── info-firestore.mjs
│   ├── info-local-feed.json
│   └── storage.rules
├── functions/
│   ├── src/
│   │   └── index.ts
│   ├── .eslintrc.js
│   ├── .gitignore
│   ├── package-lock.json
│   ├── package.json
│   ├── tsconfig.dev.json
│   └── tsconfig.json
├── ico/
│   ├── chap.svg
│   ├── concours.svg
│   ├── Copie de f.svg
│   ├── download.svg
│   ├── face.svg
│   ├── home.svg
│   ├── info.svg
│   ├── message.svg
│   ├── phone.svg
│   ├── store.svg
│   ├── user.svg
│   ├── user1.svg
│   ├── yeux.svg
│   └── z.svg
├── icone/
│   ├── en.png
│   ├── facebook.png
│   ├── fr.png
│   ├── insta.png
│   ├── linkedin.png
│   ├── snap.png
│   ├── tiktok.png
│   ├── wa.png
│   └── x.png
├── images/
│   ├── ChatGPT Image 27 oct. 2025, 16_59_22.png
│   ├── ChatGPT Image 27 oct. 2025, 17_04_44.png
│   ├── chaussure1.jpg
│   ├── chaussure2.jpg
│   ├── chaussure3.jpg
│   ├── download.jpg
│   ├── folder.png
│   ├── icon-192x192-fotor-bg-remover-20251115115044.png
│   ├── icon-192x192.png
│   ├── icon-512x512.png
│   ├── icon-96x96-removebg-preview.png
│   ├── icon-96x96.png
│   ├── IMG_20250109_184815.jpg
│   ├── IMG_20250109_185345.jpg
│   ├── lumesys.png
│   ├── Lumesys1.png
│   ├── lumesysa.png
│   ├── Lumina.png
│   ├── p0.png
│   ├── p01.jpg
│   ├── p02.jpg
│   ├── p1.jpg
│   ├── p2.jpg
│   ├── p3.jpg
│   ├── p4.jpg
│   ├── P5.jpg
│   ├── p6.jpg
│   ├── p61.jpg
│   ├── p62.jpg
│   ├── p7.jpg
│   ├── p8.jpg
│   ├── p9.jpg
│   ├── phone1.jpg
│   ├── phone2.jpg
│   ├── phone3.jpg
│   ├── search.png
│   └── tn_download.jpg
├── Img/
│   ├── img/
│   │   ├── imgrc0071559106.webp
│   │   ├── p1.jpg
│   │   ├── p2.jpg
│   │   ├── p3.jpg
│   │   └── p4.jpg
│   ├── IMG-20230823-WA0011.jpg
│   └── tn_IMG-20230823-WA0011.jpg
├── information/
│   ├── data/
│   │   └── info_sources_seed.json
│   ├── info-analytics.js
│   ├── info-article-translation.js
│   ├── info-feed.mjs
│   ├── info-geo.js
│   ├── info.css
│   ├── info.js
│   ├── informations.css
│   ├── informations.html
│   ├── informations.js
│   ├── news-collector.js
│   ├── news-storage.js
│   └── news-viewer.js
├── Lang/
│   ├── ar-pages.json
│   ├── ar.json
│   ├── bm-pages.json
│   ├── bm.json
│   ├── check-translations.js
│   ├── en-pages.json
│   ├── en.json
│   ├── es-pages.json
│   ├── es.json
│   ├── fr-pages.json
│   ├── fr.json
│   ├── language.css
│   ├── language.js
│   ├── pt-pages.json
│   ├── pt.json
│   ├── README.md
│   ├── translation-baseline.json
│   ├── translation-review.json
│   ├── zh-CN-pages.json
│   └── zh-CN.json
├── language/
│   └── index_en.html
├── legal/
│   ├── policonf.css
│   ├── policonf.js
│   ├── polisecu.css
│   ├── privacy-policy.html
│   └── terms-of-service.html
├── logo/
│   ├── 1.png
│   ├── 1a.png
│   ├── 1b.png
│   ├── 2.png
│   ├── 2a.png
│   ├── 2b.png
│   ├── g1.png
│   ├── g2.png
│   ├── logo.png
│   ├── logo_transparent.png
│   ├── Ls.png
│   ├── Lumesys.png
│   ├── Lumesys1.png
│   └── Lumina.png
├── maison/
│   ├── A2.png
│   ├── A21.png
│   ├── app.png
│   ├── app3.png
│   ├── app5 - Copie.png
│   ├── app8.png
│   ├── M1.png
│   ├── M11.png
│   ├── Maison 4.png
│   ├── Maison 41.png
│   ├── maison1.png
│   └── Maison2.png
├── message/
│   ├── messagerie.css
│   ├── messagerie.html
│   ├── messagerie.js
│   ├── README.md
│   └── realtime-features.js
├── messagerie/
│   ├── messagerie.css
│   ├── messagerie.html
│   └── messagerie.js
├── noms/
│   ├── IMG-20250219-WA0028.jpg
│   ├── IMG-20250220-WA0000.jpg
│   ├── IMG-20250312-WA0000.jpg
│   ├── IMG-20250502-WA0005_edit_120370207991789.jpg
│   ├── IMG_20250219_175902.jpg
│   ├── moise.jpg
│   ├── moise1.jpg
│   ├── tn_IMG-20250219-WA0028.jpg
│   ├── tn_IMG-20250220-WA0000.jpg
│   ├── tn_IMG-20250312-WA0000.jpg
│   ├── tn_IMG-20250502-WA0005_edit_120370207991789.jpg
│   ├── tn_IMG_20250219_175902.jpg
│   ├── tn_moise.jpg
│   └── tn_moise1.jpg
├── pol/
│   ├── 1.jpg
│   ├── 3.jpg
│   ├── 4.jpg
│   ├── 5.jpg
│   ├── 6.jpg
│   ├── Boul.otf
│   ├── Boul.zip
│   ├── Dafont - Olympia.png
│   ├── DMSerifText-Italic.ttf
│   ├── DMSerifText-Regular.ttf
│   ├── Flokison dafont.otf
│   ├── flokison.zip
│   ├── IMPORTAN!! Readme First.txt
│   ├── INGAME.otf
│   ├── INGAME.ttf
│   ├── ingame.zip
│   ├── license.txt
│   ├── Matemasie-Regular.ttf
│   ├── milestone_brush.zip
│   ├── MilestoneBrush.otf
│   ├── MilestoneBrush.ttf
│   ├── MJTYPE-EULA.pdf
│   ├── Mount Light Free Personal Use.otf
│   ├── Mount Light Free Personal Use.ttf
│   ├── mount_light.zip
│   ├── NerkoOne-Regular.ttf
│   ├── NewAmsterdam-Regula.ttf
│   ├── NOTE  !!!!.txt
│   ├── OFL.txt
│   ├── Olympia Free.otf
│   ├── Olympia Free.ttf
│   ├── olympia.zip
│   ├── PlayfairDisplaySC-Black.ttf
│   ├── PlayfairDisplaySC-BlackItalic.ttf
│   ├── PlayfairDisplaySC-Bold.ttf
│   ├── PlayfairDisplaySC-BoldItalic.ttf
│   ├── PlayfairDisplaySC-Italic.ttf
│   ├── PlayfairDisplaySC-Regular.ttf
│   ├── Pocket Days.ttf
│   ├── pocket_days.zip
│   ├── read me please.txt
│   ├── Read Me!.txt
│   ├── Read Me.txt
│   ├── Reality Scene.otf
│   ├── reality_scene.zip
│   ├── Robot Rebels Italic.otf
│   ├── Robot Rebels Italic.ttf
│   ├── Robot Rebels.otf
│   ├── Robot Rebels.png
│   ├── Robot-Rebels.ttf
│   ├── robot_rebels.zip
│   ├── Roboto-Black.ttf
│   ├── Roboto-BlackItalic.ttf
│   ├── Roboto-Bold.ttf
│   ├── Roboto-BoldItalic.ttf
│   ├── Roboto-Italic.ttf
│   ├── Roboto-Light.ttf
│   ├── Roboto-LightItalic.ttf
│   ├── Roboto-Medium.ttf
│   ├── Roboto-MediumItalic.ttf
│   ├── Roboto-Regular.ttf
│   ├── Roboto-Thin.ttf
│   ├── Roboto-ThinItalic.ttf
│   ├── Rostack.otf
│   ├── rostack.zip
│   ├── Sobatyan-Regular.otf
│   ├── Sobatyan-Regular.ttf
│   └── sobatyan.zip
├── pop/
│   ├── t1.jpg
│   ├── t10.jpg
│   ├── t11.jpg
│   ├── t12.jpg
│   ├── t2.jpg
│   ├── t3.jpg
│   ├── t4.jpg
│   ├── t5.jpg
│   ├── t6.jpg
│   ├── t7.jpg
│   ├── t8.jpg
│   ├── t9.jpg
│   ├── tn_t1.jpg
│   ├── tn_t10.jpg
│   ├── tn_t11.jpg
│   ├── tn_t12.jpg
│   ├── tn_t2.jpg
│   ├── tn_t3.jpg
│   ├── tn_t4.jpg
│   ├── tn_t5.jpg
│   ├── tn_t6.jpg
│   ├── tn_t7.jpg
│   ├── tn_t8.jpg
│   └── tn_t9.jpg
├── profile/
│   ├── avatar-upload.css
│   ├── avatar-upload.js
│   ├── firebase-init.js
│   ├── phone-config.js
│   ├── phone-utils.js
│   └── profile-onboarding.js
├── scripts/
│   ├── carrousel-nouveau.js
│   ├── enseme.js
│   ├── generate-sitemap.js
│   ├── notify-indexnow.js
│   └── script003.js
├── suggestion/
│   ├── suggestions1.html
│   ├── suggestions2.html
│   ├── suggestions3.html
│   ├── suggestions4.html
│   ├── suggestions5.html
│   ├── suggestions6.html
│   ├── suggestions7.html
│   ├── suggestions8.html
│   └── suggestions9.html
├── tapc/
│   ├── index1.json
│   ├── index2.json
│   ├── index3.json
│   └── index4.json
├── tools/
│   ├── serve.js
│   ├── test-write.js
│   └── update-arborescence.js
├── y/
│   ├── .eslintrc.js
│   ├── .gitignore
│   ├── index.html
│   ├── index.js
│   ├── package-lock.json
│   └── package.json
├── Z/
│   ├── tests/
│   │   └── video-catalog.test.js
│   ├── .env.example
│   ├── .gitignore
│   ├── film.css
│   ├── film.html
│   ├── film.js
│   ├── firestore.rules
│   ├── fun.css
│   ├── fun.html
│   ├── fun.js
│   ├── index.html
│   ├── jeux.css
│   ├── jeux.html
│   ├── jeux.js
│   ├── metadata.json
│   ├── nav.css
│   ├── package.json
│   ├── sources-catalog.js
│   ├── tsconfig.json
│   ├── video-catalog.js
│   ├── video1_1.json
│   ├── video1_2.json
│   ├── vite.config.ts
│   ├── z.css
│   └── z.js
├── .firebaserc
├── .gitignore
├── 9196044ab3d05f7cd53d177ed4541896.txt
├── ARBORESCENCE.md
├── BingSiteAuth.xml
├── firestore.indexes.json
├── firestore.rules
├── googlef3c159762bae25e5.html
├── index.html
├── manifest.json
├── robots.txt
├── scripts.js
├── scripts2.js
├── service-worker.js
├── sitemap.xml
├── style4.css
├── workflows
└── yandex_983e7a3b50a4c1c3.html
```

</details>
