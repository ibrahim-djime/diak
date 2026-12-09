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

Les rapports horodatés sont écrits dans `dry-run/` (ignoré par Git).

L'ancien dossier `Test\bourse\scholarship-collector` est conservé comme référence
et n'est plus le point d'entrée officiel. `collector.py` est un ancien script RSS
abandonné et ne doit pas être exécuté.
