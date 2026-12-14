# Collecteur officiel des bourses Lumesys

Point d'entrée :

```powershell
python -m app.main --dry-run
```

Environnement : Python 3.13, dépendances fixes dans `requirements.txt`.

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r requirements.txt
```

Le mode `--dry-run` n'écrit jamais dans Firestore. Un verrou indépendant dans
`app/firebase/firestore.py` bloque aussi toute écriture tant que la variable
`LUMESYS_ALLOW_FIRESTORE_WRITES` n'est pas explicitement autorisée. Aucune
valeur d'activation n'est fournie dans ce dépôt.

Les offres qui passent la validation et la déduplication sont publiées
automatiquement dans Firestore (`published: true`).

Le mode par défaut est local et sans écriture. Les modes `online` et `hybrid`
utilisent encore le même orchestrateur dans le processus courant ; ils ne
fournissent pas de file de tâches distribuée. Pour demander des écritures,
utiliser `--mode online --write` ou `--mode hybrid --write` ; le verrou
`LUMESYS_ALLOW_FIRESTORE_WRITES` reste obligatoire.

Chaque exécution écrit un rapport JSON et Markdown dans `reports/runs/`,
actualise `reports/latest.json` et `reports/latest.md`, et met à jour le
registre interne `reports/registry.json`. Les fichiers `reports/` ne doivent
pas être publiés, car ils peuvent contenir des URL et des extraits de pages.
Un point de contrôle temporaire est sauvegardé après chaque source terminée
et supprimé après la génération du rapport final.
En dry-run, une copie JSON rétrocompatible reste disponible dans `dry-run/`
(ignoré par Git).

## Sources et vérification

Le catalogue des sites surveillés se trouve dans `app/config/sources.py`.
Une source peut définir `seed_urls` pour faire examiner plusieurs pages
officielles du même organisme. Le collecteur suit ensuite les liens pertinents
des annonces, rubriques d'actualités, flux RSS et plans de site XML publiés.
Il respecte `robots.txt`, les délais par domaine et les limites configurées de
profondeur et de pages. Les rapports décrivent les pages et liens examinés,
les erreurs, les PDF lus et les pages rendues par navigateur.

Les sources signalées `requires_browser` ont besoin du rendu JavaScript pour
être consultées complètement. Playwright ne s'ouvre que lorsque le HTML initial
ressemble à une page applicative vide; les échecs de rendu restent des erreurs
explicites. Installer Chromium Playwright et définir `ENABLE_BROWSER=true`.
Le collecteur ne contourne ni CAPTCHA ni refus d'accès.

Les PDF sont téléchargés depuis les liens officiels et lus avec `pypdf`.
Pour les documents sans couche texte, il tente l'OCR avec PyMuPDF, Pillow et
Tesseract. Tesseract est un exécutable système distinct installé par le
workflow GitHub. Sans moteur OCR, le PDF apparaît explicitement dans les
erreurs et compteurs au lieu d'être considéré comme lu.
Le workflow installe aussi les données linguistiques chinoises pour les PDF
des programmes publiés en Chine.

Les fiches distinguent le pays de la source, le pays d'études, le financeur,
les pays ciblés et l'extrait officiel des nationalités admissibles. Les
champs non trouvés restent vides. `mali_eligible` vaut `true` ou `false`
uniquement sur la base d'un élément explicite; sinon il reste inconnu. Les
fenêtres distinctes d'un même appel, y compris les périodes sans bourse,
sont conservées dans `application_windows`. `application_url` utilise le lien officiel
de candidature détecté; `official_source_url` et `source_document_url`
conservent respectivement l'annonce et le PDF. Les contradictions d'année
entre le contenu et le nom du document figurent dans `source_conflicts`.

Les appels à venir sont séparés du flux actif. Les offres ouvertes, valides
et sans conflit critique peuvent être publiées même si `mali_eligible` est
inconnu ou `false` : l'admissibilité au Mali reste distincte du statut de
candidature et le catalogue demeure mondial. Les échéances sont évaluées en
`Africa/Bamako` ou dans le fuseau explicitement extrait. En collecte réelle,
les documents Firestore dont l'échéance est passée sont reclassés et
dépubliés uniquement si le verrou d'écriture Firestore est autorisé.

Les liens externes ne sont suivis que si leur domaine figure dans
`allowed_domains` ou `trusted_domains` pour la source. Les liens externes de
candidature non autorisés restent des candidates de rapport. Les PDF sont
traités page par page (OCR ciblé pour les pages sans texte suffisant) ; les
documents DOCX, XLSX et ICS sont lus sans extraction de fichiers sur disque.

L'ancien dossier `Test\bourse\scholarship-collector` est conservé comme référence
et n'est plus le point d'entrée officiel. `collector.py` est un ancien script RSS
abandonné et ne doit pas être exécuté.
