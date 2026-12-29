# TrueGlide Configurator

Configurateur du firmware **TrueGlide** (Talk True FPV), dérivé du **Betaflight App / Configurator 2026.6.2**
(GPL v3, fichier `LICENSE`), modifié par TalkTrueFPV depuis octobre 2026 et fourni **sans aucune garantie**. Il
garde tous les onglets de Betaflight et y ajoute les réglages TrueGlide. Contact : signalement GitHub, https://github.com/Jschmiedd/TrueGlide-Configurator/issues.

- Marque TrueGlide : logo, nom, couleurs vert fluo (mode sombre) et vert foncé (mode clair).
- Compatible avec les firmwares TrueGlide STANDARD et TRUENAV (MSP API 1.48), et avec Betaflight 2025.12 / 2026.6.

Lancer en local : `npm ci`, puis `npm run build` et `npx vite preview` (Chrome ou Edge, connexion USB par Web Serial).

Le logo Talk True FPV / TrueGlide (`src/images/tf_logo_*.png`, `src/images/pwa/*`) est la marque de Johann
(TalkTrueFPV) : il n'est pas sous GPL et ne doit pas être réutilisé pour un autre produit sans son accord.
Betaflight et les autres marques citées appartiennent à leurs titulaires ; TrueGlide n'est ni affilié au projet
Betaflight ni approuvé par lui. Les licences des composants tiers sont dans `resources/THIRD_PARTY_NOTICES.txt`
(à régénérer après tout changement de dépendance : `node scripts/third-party-notices.mjs`).

## Utiliser le logiciel sur le terrain, sans Internet

TrueGlide Configurator est une application web installable, comme celle de Betaflight : on l'ouvre une fois avec
Internet dans **Chrome ou Edge**, on clique sur **« Installer »** (icône dans la barre d'adresse), puis elle s'ouvre
comme un logiciel et fonctionne **sans Internet**, connexion USB à la carte comprise. Tout est gardé sur l'ordinateur :
onglets, Mémo & Wiki, flasheur (fichiers .hex locaux), icônes et polices. Ont besoin d'Internet : Preset, les fonds de
carte (GPS, Plan de vol) et la météo / l'espace aérien de Pré-vol.

Vérifié : application servie dans un sous-dossier (comme GitHub Pages), réseau coupé puis rechargée : accueil, wiki,
flasheur et icônes s'affichent (398 fichiers gardés hors ligne).

### Mise en ligne (GitHub Pages, gratuit avec un dépôt public)

1. Construire : `npm run build` (résultat dans `src/dist`).
2. Copier le contenu de `src/dist` à la racine d'un dépôt GitHub **public**, ajouter un fichier vide `.nojekyll`,
   pousser sur la branche `main`.
3. Dans ce dépôt : Settings → Pages → Source « Deploy from a branch », branche `main`, dossier `/ (root)`.
4. L'adresse sera `https://<compte>.github.io/<dépôt>/`. Les chemins sont relatifs : un sous-dossier ne pose pas de
   problème.

Mise à jour du firmware en ligne : le flasheur et le tableau de bord lisent `firmware/index.json` à l'adresse
`TRUEGLIDE_FIRMWARE_URL` (`src/js/trueglide/firmware_source.js`, GitHub Pages), seulement sur clic du pilote.
Fichiers préparés par `trueglide/outils/publier_firmware.py` dans le dépôt du firmware. Pour un essai avec un autre
serveur : `localStorage.tf_update_url = "http://…/firmware/"` (le serveur doit envoyer `Access-Control-Allow-Origin`).

Licence : le logiciel est sous GPL-3.0 ; une version publique doit aussi donner accès à son code source (par exemple
en rendant public ce dépôt ou en publiant le code source à côté).

## Régler une carte hors ligne (version d'essai)

1. Carte branchée (même vierge) : tableau de bord, « Récolter cette carte ». Le logiciel ouvre chaque onglet tout seul et
   garde tout ce que la carte lui répond (rien n'est écrit dans la carte). Le Plan de vol n'est pas ouvert (il peut
   demander la position du navigateur à un service tiers).
2. Carte débranchée : dans la liste des ports, « Carte hors ligne : NOM ». Les mêmes onglets s'ouvrent, avec le même
   visuel ; les réglages se font et s'enregistrent comme d'habitude, mais restent dans le navigateur. Un bandeau
   rappelle qu'on est hors ligne et compte les changements préparés.
3. Carte rebranchée : tableau de bord, « Envoyer les changements préparés ». Seulement vers la carte récoltée (même
   numéro unique) et le même firmware ; après confirmation, les écritures partent dans l'ordre ; à la première refusée,
   rien n'est enregistré (la carte redémarre sans sauvegarder), sinon `save`.

« Enregistrer le fichier carte » / « Ouvrir un fichier carte… » (liste des ports) : format `trueglide-carte` v1.
Hors ligne, le changement, la copie ou la remise à zéro d'un profil sont refusés (la récolte ne connaît que le profil
actif), de même que les commandes immédiates (moteurs, étalonnage, passerelle ESC). Code : `src/js/trueglide/offline/`,
`src/js/protocols/OfflineBoardSerial.js`. Vérifié au SITL : cinq changements faits hors ligne (zone morte, nom, failsafe,
ralenti, protection TrueGlide), relus hors ligne, envoyés au firmware, puis récoltés à nouveau : réponses identiques
octet pour octet à celles prévues par la carte hors ligne. Pas encore essayé sur une vraie carte.

Avant chaque envoi, la carte redémarre sans rien enregistrer, puis elle est relue : sa mémoire est alors celle qu'elle
a enregistrée (rien de laissé par l'onglet ESC, le CLI ou un onglet). On clique ensuite de nouveau sur « Envoyer ».

Carte et ESC du même drone : quand l'envoi change un réglage lié aux ESC (sens, 3D, protocole, DShot bidirectionnel,
mélangeur, câblage ou ordre des sorties moteur), il faut une lecture récente des ESC de ce drone, gardée par l'onglet
ESC. L'accord est vérifié sur la carte relue, avant `save` ; mélangeur ou firmware d'ESC inconnu : refus.
Remise de la sauvegarde : après un envoi enregistré qui ne se relit pas comme prévu, la sauvegarde faite juste avant
l'envoi peut être remise (question à part, « Hélices retirées »). Seulement celle lue sur la carte par cet envoi, sur
la même carte ; arrêt à la première ligne refusée ; relue et comparée profil par profil après `save`.
« defaults nosave » n'est envoyé par le mode hors ligne que pour cette remise. Il reste aussi, comme dans Betaflight,
dans les onglets Sauvegardes (restauration d'un fichier) et Flasher (après un flash) : code d'origine, pas une voie
hors ligne.

Limite : cette lecture est dans le stockage du navigateur, partagé par tout le site. Elle protège contre les erreurs,
pas contre une attaque : une fausse lecture écrite par un script du même site passerait ces règles.

### Carte simulée : le vrai firmware dans le navigateur (essai, SPEEDYBEE F405 MINI)

Pour les cartes de `simulee/cartes.json`, la carte hors ligne n'est plus une récolte rejouée : c'est le firmware
exact de la carte, TrueGlide ou Betaflight (compilé pour le navigateur dans le dépôt du firmware TrueGlide :
`trueglide/essai_navigateur/vraie_carte.py`, et `trueglide/betaflight/` pour Betaflight ; copié dans
`simulee/<CARTE>/<FIRMWARE>/` par `node scripts/sync-trueglide-simulee.mjs <dossier wasm>`) qui
tourne dans un Web Worker. Seulement si la carte récoltée a le même nom, le même firmware et la même version d'API.

- Préparation (une fois par récolte, environ 15 s) : la carte simulée reçoit l'état des fonctions (`feature`) du
  `dump all` récolté, puis le `diff all` récolté, et enregistre ; son
  `dump all` doit être celui de la vraie carte, sinon elle n'est pas utilisée (raison affichée dans le bandeau) et la
  récolte est rejouée comme avant.
- Tous les onglets marchent comme carte branchée, profils compris. Refusés : étalonnages des capteurs ; sans effet :
  moteurs, passerelle ESC, commandes DShot.
- Changements : comptés à chaque enregistrement ; ce sont les lignes du `dump all` de la carte simulée qui diffèrent
  du départ (`src/js/trueglide/offline/delta.js`), précédées de leur profil. Jamais envoyés : identifiant de la puce,
  étalonnages, compteurs de vol.
- Envoi : comme avant, commandes du CLI une par une, arrêt sans sauvegarde à la première refusée.

Vérifié le 26/10/2026 : vraie carte = firmware F405 Mini sur l'ordinateur avec la configuration d'un drone d'essai ; récolte,
préparation en 16 s, nom, ralenti et profil PID changés hors ligne, 2 changements envoyés et relus sur la vraie carte,
aucune erreur ; 30 onglets ouverts sur la carte simulée sans erreur. Même parcours le 26/10/2026 avec Betaflight
2025.12.2 (firmware de la vraie carte d'essai, mêmes options de construction) : préparation en 16 s, 2 changements
envoyés et relus, aucune erreur ; carte simulée identique à la vraie (`dump all` : 992 réglages sur 992).

