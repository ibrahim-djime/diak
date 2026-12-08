"use strict";

const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const outputPath = path.join(root, "ARBORESCENCE.md");
const excludedDirectories = new Set([
  ".git",
  ".cache",
  ".next",
  ".nuxt",
  ".parcel-cache",
  ".pytest_cache",
  ".ruff_cache",
  ".turbo",
  "__pycache__",
  "cache",
  "caches",
  "coverage",
  "node_modules",
  "playwright-report",
  "temp",
  "test-results",
  "tmp",
]);
const excludedFiles = new Set([".DS_Store", "Thumbs.db", "desktop.ini"]);

const directoryRoles = {
  ".github": "Workflows et configuration GitHub.",
  ".github/workflows": "Workflows GitHub Actions.",
  ".kilo": "Configuration des outils de développement.",
  about: "Page et styles de présentation du projet.",
  art: "Page et ressources de la rubrique artistique.",
  article: "Ressources de catalogue liées aux articles.",
  Articles: "Images des catégories du catalogue.",
  assets: "Ressources partagées du site, dont les styles communs.",
  "assets/css": "Feuilles de style partagées.",
  bourses: "Page, styles et scripts de la rubrique des bourses.",
  "cloudflare-phone-lookup": "Worker Cloudflare de recherche par téléphone.",
  "cloudflare-phone-lookup/src": "Code source du worker de recherche par téléphone.",
  "cloudflare-worker": "Worker Cloudflare et tests du flux public.",
  "cloudflare-worker/src": "Code source du worker du flux public.",
  "cloudflare-worker/test": "Tests du worker Cloudflare.",
  concours: "Page, styles et scripts de la rubrique des concours.",
  data: "Données partagées du site.",
  dataconnect: "Schéma et configuration Firebase Data Connect.",
  "dataconnect/connector": "Définitions des connecteurs Data Connect.",
  "dataconnect/schema": "Schémas de données Data Connect.",
  docs: "Documents et rapports du projet.",
  download: "Pages et styles des ressources téléchargeables.",
  firebase: "Configuration Firebase, fonctions et règles backend.",
  "firebase/client": "Initialisation et modules Firebase côté client.",
  "firebase/functions": "Fonctions backend de collecte et publication.",
  "firebase/functions/scripts": "Scripts de maintenance des fonctions backend.",
  functions: "Projet de fonctions serverless Firebase.",
  "functions/src": "Code source du projet de fonctions serverless.",
  ico: "Icônes SVG de navigation et de fonctionnalités.",
  icone: "Icônes et images des réseaux sociaux.",
  images: "Images partagées, illustrations et icônes du site.",
  Img: "Ressources d’images du site.",
  information: "Pages, scripts, styles et données de la rubrique Informations.",
  "information/data": "Données sources propres à la rubrique Informations.",
  "Img/img": "Sous-dossier de ressources d’images.",
  Lang: "Moteur de langue et dictionnaires de traduction.",
  language: "Pages d’accès aux langues.",
  legal: "Pages et ressources juridiques.",
  logo: "Logos et variantes de marque.",
  maison: "Images de la rubrique Maison.",
  message: "Interface de messagerie avec ses scripts et sa documentation.",
  messagerie: "Page et ressources de l’autre interface de messagerie.",
  noms: "Photos et vignettes associées aux noms/profils.",
  pol: "Polices et ressources graphiques.",
  pop: "Images de produits ou de présentation.",
  profile: "Scripts et styles de profil, téléphone et avatar.",
  scripts: "Scripts partagés et utilitaires du site.",
  suggestion: "Pages de suggestions chargées par la page d’accueil.",
  tapc: "Fichiers de données JSON de la rubrique TAPC.",
  tools: "Outils locaux de développement et de maintenance.",
  y: "Application web distincte dans le dépôt.",
  Z: "Interfaces et données des rubriques vidéo, films et jeux.",
  "Z/tests": "Tests de l’application vidéo et jeux.",
};

const importantFiles = [
  ["index.html", "Page d’accueil du site."],
  ["style4.css", "Feuille de style principale partagée."],
  ["scripts.js", "Interactions de la page d’accueil et chargement des suggestions."],
  ["scripts2.js", "Script partagé par les pages de ressources téléchargeables."],
  ["manifest.json", "Métadonnées de l’application web progressive."],
  ["service-worker.js", "Cache hors ligne et ressources précachées."],
  ["robots.txt", "Directives destinées aux robots d’indexation."],
  ["sitemap.xml", "Pages publiques déclarées pour l’indexation."],
  [".gitignore", "Règles Git pour les fichiers exclus du suivi."],
  [".firebaserc", "Association locale du dépôt avec le projet Firebase."],
  ["firestore.indexes.json", "Définition des index Firestore."],
  ["firestore.rules", "Règles Firestore à la racine."],
  ["firebase/firebase.json", "Configuration Firebase du dépôt."],
  ["firebase/firestore.rules", "Règles Firestore du sous-projet Firebase."],
  ["Lang/language.js", "Moteur de traduction partagé."],
  ["information/info-feed.mjs", "Chargement et normalisation du flux d’actualités."],
  ["scripts/generate-sitemap.js", "Générateur du sitemap public."],
  ["profile/firebase-init.js", "Façade d’initialisation Firebase utilisée par le site."],
  ["message/messagerie.html", "Page de messagerie référencée par l’accueil."],
  ["messagerie/messagerie.html", "Autre page de messagerie, conservée séparément."],
  ["data/index.json", "Jeu de données JSON volumineux."],
  ["tools/update-arborescence.js", "Générateur de la présente documentation."],
  ["9196044ab3d05f7cd53d177ed4541896.txt", "Fichier de validation de domaine."],
  ["BingSiteAuth.xml", "Fichier de validation Bing."],
  ["googlef3c159762bae25e5.html", "Fichier de validation Google."],
  ["yandex_983e7a3b50a4c1c3.html", "Fichier de validation Yandex."],
  ["workflows", "Ancien workflow YAML de déploiement, conservé tel quel à la racine."],
];

function compareNames(left, right) {
  const leftLower = left.toLowerCase();
  const rightLower = right.toLowerCase();
  if (leftLower < rightLower) return -1;
  if (leftLower > rightLower) return 1;
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function readEntries(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter((entry) => {
      if (entry.isDirectory() && excludedDirectories.has(entry.name)) return false;
      if (entry.isFile() && excludedFiles.has(entry.name)) return false;
      return entry.isDirectory() || entry.isFile() || entry.isSymbolicLink();
    })
    .sort((left, right) => {
      const leftDirectory = left.isDirectory();
      const rightDirectory = right.isDirectory();
      if (leftDirectory !== rightDirectory) return leftDirectory ? -1 : 1;
      return compareNames(left.name, right.name);
    });
}

function appendTree(directory, prefix, lines) {
  const entries = readEntries(directory);

  entries.forEach((entry, index) => {
    const isLast = index === entries.length - 1;
    const branch = isLast ? "└── " : "├── ";
    const nextPrefix = prefix + (isLast ? "    " : "│   ");
    const suffix = entry.isDirectory()
      ? "/"
      : entry.isSymbolicLink()
        ? "@"
        : "";

    lines.push(prefix + branch + entry.name + suffix);
    if (entry.isDirectory()) {
      appendTree(path.join(directory, entry.name), nextPrefix, lines);
    }
  });
}

function renderDirectoryRoles() {
  function collect(directory, relativePath, output) {
    for (const entry of readEntries(directory)) {
      if (!entry.isDirectory()) continue;
      const entryPath = relativePath
        ? `${relativePath}/${entry.name}`
        : entry.name;
      output.push(entryPath);
      collect(path.join(directory, entry.name), entryPath, output);
    }
  }

  const directories = [];
  collect(root, "", directories);
  return directories.map((directoryPath) => {
    const role = directoryRoles[directoryPath] ||
      directoryRoles[path.posix.basename(directoryPath)] ||
      `Sous-dossier de \`${path.posix.dirname(directoryPath)}/\`; contenu détaillé dans l’inventaire complet.`;
    return `- \`${directoryPath}/\` — ${role}`;
  }).join("\n");
}

function renderImportantFiles() {
  return importantFiles
    .filter(([relativePath]) => fs.existsSync(path.join(root, relativePath)))
    .map(([relativePath, description]) => `- \`${relativePath}\` — ${description}`)
    .join("\n");
}

function renderDocument() {
  const tree = [`${path.basename(root)}/`];
  appendTree(root, "", tree);
  const excluded = Array.from(excludedDirectories).sort(compareNames);

  return [
    "# Arborescence du projet Lumesys",
    "",
    "> **Règle obligatoire pour toute intervention future :** après toute création, suppression, modification ou tout déplacement de fichier ou dossier, exécuter `node tools/update-arborescence.js` et inclure la mise à jour de `ARBORESCENCE.md` dans la même intervention.",
    "",
    "Ce document est la référence de l’organisation locale du dépôt. Son inventaire est généré depuis les fichiers réellement présents; ne le modifiez pas manuellement. Pour le régénérer, lancer `node tools/update-arborescence.js` depuis n’importe quel répertoire.",
    "",
    "## Fichiers principaux",
    "",
    renderImportantFiles(),
    "",
    "## Rôle des dossiers à la racine",
    "",
    renderDirectoryRoles(),
    "",
    "**À ne pas confondre :** `message/` contient l’interface de messagerie référencée par l’accueil et ses fonctions associées; `messagerie/` contient une autre page autonome déplacée séparément.",
    "",
    "## Inventaire complet",
    "",
    "L’arborescence ci-dessous inclut les dossiers, sous-dossiers et fichiers locaux. Les dossiers techniques ou temporaires suivants sont exclus : " +
      excluded.map((name) => `\`${name}/\``).join(", ") +
      ". Les liens symboliques sont marqués par `@`.",
    "",
    "<details>",
    "<summary>Afficher l’arborescence complète</summary>",
    "",
    "```text",
    ...tree,
    "```",
    "",
    "</details>",
    "",
  ].join("\n");
}

const document = renderDocument();
const currentDocument = fs.existsSync(outputPath)
  ? fs.readFileSync(outputPath, "utf8")
  : null;

if (currentDocument === document) {
  console.log("ARBORESCENCE.md est déjà à jour.");
} else {
  fs.writeFileSync(outputPath, document, "utf8");
  console.log("ARBORESCENCE.md a été généré ou actualisé.");
}
