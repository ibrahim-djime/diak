# Page Concours — Lumesys

Cette section est indépendante du reste du site et alimente la plateforme universitaire à partir de données vérifiables.

## Structure

- `concours.html` : interface principale.
- `concours.css` : styles spécifiques de la page.
- `concours.js` : navigation, recherche, fiches universitaires et rendu des données locales.
- `frontend/assets/bourses/` : image locale du bandeau de bourses et provenance.
- `data/universities/universities.json` : universités et structures documentées.
- `data/published/announcements.json` : annonces vérifiées seulement.
- `data/sources.json` : catalogue des sources institutionnelles.
- `collector/core/collector.mjs` : fonctions communes de normalisation, dédoublonnage et validation.
- `collector/scripts/collect.mjs` : script de collecte sans dépendance externe.
- `collector/tests/collector.test.mjs` : tests unitaires du noyau.
- `schemas/announcement.schema.json` : schéma des annonces.

## Limites

Les contenus WhatsApp ne sont pas utilisés comme preuves officielles. Cette première version ne publie aucune annonce ouverte ou montant non vérifié. Les universités présentes dans l’annuaire doivent être complétées progressivement lorsque leurs facultés, formations et liens officiels sont confirmés.

## Exécution du collecteur

Depuis la racine du dépôt :

```powershell
node concours/collector/scripts/collect.mjs
```

Le collecteur produit `concours/reports/collector-report.json` et conserve les réponses HTML brutes dans `concours/data/raw/`.

## Tests

```powershell
node --test concours/collector/tests/collector.test.mjs
```
