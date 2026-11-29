# Messagerie Lumesys — Documentation technique et mise à jour

## Architecture et fonctionnement

### 1. Fichiers du module
- `messagerie.html` : Interface responsive avec navigation à trois volets (Tous les utilisateurs, Conversations récentes, Demandes de messages), modale pour le premier message et retours visuels.
- `messagerie.css` : Thème fidèle à l'identité Lumesys (ciel/nature), badges non lus et compteurs dynamiques, boutons d'action d'état et modale fluide.
- `messagerie.js` : Logique client Firebase Auth & Firestore v12.3.0, gestion d'état réactive, synchronisation des profils, écoute temps réel des demandes envoyées/reçues, envoi et pagination des messages.
- `../firebase-init.js` : Façade de compatibilité vers l'initialisation client rangée dans `../firebase/client/firebase-init.js`.
- `../firebase/firestore.rules` : Règles de sécurité Firestore pour les opérations de messagerie et les autres collections.

---

### 2. Collections Firestore

#### `public_profiles/{email}`
- Profils publics visibles par tous les utilisateurs connectés.
- Champs : `uid`, `email`, `prenom`, `nom`, `photo`, `ville`, `pays`, `updatedAt`.
- Permet de contacter n'importe quel utilisateur inscrit, même s'il est déconnecté depuis plusieurs jours.

#### `contact_requests/{requestId}`
- Demandes de discussion et d'ajout de contact.
- Champs :
  - `senderUid` : UID Firebase de l'expéditeur.
  - `senderEmail` : adresse e-mail normalisée en minuscules.
  - `senderName` : nom d'affichage de l'expéditeur.
  - `senderPhoto` : URL de la photo de l'expéditeur.
  - `recipientUid` : UID du destinataire (ou identifiant de profil).
  - `recipientEmail` : adresse e-mail normalisée en minuscules.
  - `recipientName` : nom d'affichage du destinataire.
  - `recipientPhoto` : photo du destinataire.
  - `status` : `'pending'` | `'accepted'` | `'declined'` | `'cancelled'`.
  - `initialMessage` : premier message d'introduction rédigé par l'expéditeur.
  - `createdAt`, `updatedAt` : `serverTimestamp()`.

#### `chats/{chatId}`
- Conversations privées actives.
- ID formaté : `email1__email2` (minuscules, triés par ordre alphabétique).
- Champs :
  - `participants` : `[emailA, emailB]` (compatibilité totale avec l'existant).
  - `participantUids` : `[uidA, uidB]` (sécurité basée sur l'UID Firebase Auth).
  - `dernierMessage` : dernier texte échangé.
  - `unreadCount` : map des compteurs non lus par participant.
  - `lastReadAt` : map des horodatages de lecture par participant.
  - `createdAt`, `updatedAt` : `serverTimestamp()`.

#### `chats/{chatId}/messages/{messageId}`
- Messages individuels de la conversation.
- Champs :
  - `senderId` : email de l'expéditeur.
  - `senderUid` : UID de l'expéditeur.
  - `text` : contenu du message (1 à 5000 caractères).
  - `createdAt` : `serverTimestamp()`.

---

### 3. Matrice d'état des boutons d'ajout sur les profils

| Situation | Affichage du bouton | Comportement |
|---|---|---|
| Aucun contact ni demande (ou annulée) | `+ Ajouter` | Ouvre la modale pour rédiger le premier message et envoyer la demande |
| Demande envoyée par moi (en attente) | `Annuler` | Permet à l'expéditeur d'annuler sa demande. Fait disparaître la demande chez le destinataire et réinitialise le bouton à `+ Ajouter` |
| Demande reçue par moi | `Accepter / Refuser` | Redirige ou propose l'acceptation / le refus |
| Demande acceptée | `Message` | Ouvre directement la conversation active |
| Demande refusée | `Refusée` | Affiche l'état refusé |
| Contact / conversation existante | `Message` | Ouvre la conversation active |
| Mon propre profil | Aucun bouton | Masqué automatiquement |

---

### 4. Résolution de l'erreur 403 `permission-denied` sur `chats/{chatId}`

Causes identifiées :
1. **Évaluation sur document inexistant** : dans `firestore.rules`, la règle `allow get: if isChatParticipant()` accédait à `resource.data.participantUids` sans vérifier si `resource == null`. Lors de l'ouverture d'un chat non encore créé, Firestore retournait 403 au lieu de permettre le test d'existence.
   -> **Correction** : `allow get: if isSignedIn() && (resource == null || isChatParticipant(resource.data));`
2. **Exigence stricte de `participantUids` à la création** : l'ancienne règle rejetait toute création omettant `participantUids`, alors que l'ancien code ne passait que `participants`.
   -> **Correction** : Le client transmet désormais `participants` ET `participantUids`, et les règles autorisent la création avec ces deux listes vérifiées.
3. **Casse des e-mails** : Normalisation systématique en minuscules côté client et prise en compte de `.lower()` dans les règles de sécurité.

---

### 5. Limites de facturation et services externes

- Le client de messagerie utilise Firebase Auth et Firestore. Les quotas gratuits Firestore s'appliquent, mais le forfait et l'utilisation réels du projet ne sont pas vérifiables depuis ce dépôt. Sur Spark, les opérations peuvent être bloquées au-delà des quotas; sur Blaze, les dépassements peuvent être facturés.
- Le module d'avatar existant utilise Firebase Storage. Depuis le 3 février 2026, Cloud Storage for Firebase nécessite le forfait Blaze, y compris pour les buckets existants concernés par le changement annoncé par Firebase. La configuration d'un bucket dans le code ne prouve pas que le projet dispose de ce forfait. Voir la [FAQ officielle Firebase](https://firebase.google.com/docs/storage/faqs-storage-changes-announced-sept-2024).
- Aucun fichier audio ou média de conversation n'est actuellement téléversé dans Storage par ce module. Les messages vocaux et pièces jointes restent différés tant que leur stockage ne peut pas être utilisé sans facturation.
- Les appels audio/vidéo WebRTC ne sont pas inclus : un relais TURN est nécessaire pour une connectivité Internet fiable dans certains réseaux. Aucun fournisseur payant ni identifiant TURN n'est configuré.
- Le statut « Lu » réutilise le champ `lastReadAt` déjà présent. Les règles locales autorisent maintenant uniquement chaque utilisateur à mettre à jour son propre marqueur de lecture, sans exiger une modification de `updatedAt`. Les UID des profils doivent correspondre à l'utilisateur authentifié; la création d'un chat vérifie que les deux UID correspondent aux profils participants, puis `participantUids` ne peut plus être modifié. Ces changements n'ont pas été déployés et les règles actives du projet restent à vérifier.

### 6. Realtime Database — présence, saisie et signalisation

- `firebase/client/firebase-init.js` initialise également RTDB à l'URL `lumina-analytics-default-rtdb.firebaseio.com`; `firebase/database.rules.json` est référencé localement par `firebase/firebase.json`.
- Les règles refusent tout accès par défaut. Chaque utilisateur ne peut écrire que sa propre présence et son propre état de saisie. La lecture de présence est accordée par l'utilisateur concerné uniquement aux UID de ses conversations Firestore; les indicateurs de saisie sont adressés à un seul UID destinataire.
- Les clés de conversation Firestore (qui comprennent des e-mails) sont encodées en base64url avant de former un chemin RTDB.
- Les appels sont préparés sous `calls/{calleeUid}/{callId}`. La réception est limitée aux UID que le destinataire autorise dans `callAccess`; les offres et signaux sont limités aux deux participants et à des champs/taille bornés. Le client enregistre un nettoyage `onDisconnect`.
- Cette préparation n'ajoute pas encore d'interface d'appel, de capture micro/caméra ou de transport WebRTC. Aucun relais TURN n'est configuré; les appels réels ne sont donc pas activés.
- La console Firebase confirme que les règles RTDB publiées sont toujours verrouillées (`.read` et `.write` à `false`). Elles n'ont pas été modifiées.
- Les nouvelles règles et le client RTDB restent locaux. Aucun déploiement n'a été exécuté. L'émulateur RTDB n'a pas pu démarrer dans l'environnement de développement, car Java est absent; les nouvelles règles doivent encore être validées dans l'émulateur ou l'espace de test de la console avant tout déploiement autorisé.
