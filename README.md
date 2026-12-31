# MAEL Scan — port web

Port navigateur du périmètre métier MAEL, à partir des sources Python fournies et du script Alpha. Interface `index.html` et feuille `style.css` reprises byte pour byte de l’Alpha d’origine (le CSS est identique); les images de l’Alpha sont à la racine pour conserver les chemins d’origine. Domaine JS sans dépendance Python; tables source exportées dans `tables.js`.

## Lancement

Servir le dossier sur localhost/HTTPS (nécessaire aux modules ES et à l’accès caméra). À la racine du dossier:

```sh
python3 -m http.server 8000
```

Ouvrir `http://localhost:8000` (ou l’URL HTTPS hébergée). Autoriser la caméra arrière et scanner. QR scanner `qr-scanner@1.4.2` et son worker restent chargés depuis jsDelivr conformément à l’Alpha; l’accès internet est requis. La caméra demande un contexte sécurisé, généralement HTTPS ou localhost.

## Tests de parité

Sans installation de dépendances:

```sh
node tests/parity.test.js
```

La suite teste encodage/décodage (`hello → pmimf`), règles parser, modes lire/cacher/dicter/épeler, fallback emoji/langue, GDS français, forme `toDict`, ordre non spatial, routage des URLs cloud, téléchargement simulé et erreurs HTTP.

## Périmètre porté

- Le scanner, ses options Nimiq, l’overlay caméra, le déverrouillage vocal sur clic iOS, la voix `fr-FR`, paramètres pitch/volume, débit normal `1`, lent `0.7`, annulation préalable et délai `50ms` reprennent le JavaScript Alpha.
- La chaîne métier intègre déobfuscation Unicode et parsing textuel, tables exactes de langues/messages/épellation, préparation `TtsSetup`, GDS et URLs cloud. Les résultats sont traités un à un, dans l’ordre du callback du scanner, sans tri géométrique.
- Les téléchargements d’audio Google Drive passent par le Worker Cloudflare indiqué dans `dico_url.js` (`https://mael-gdrive-audio.mael-phrase.workers.dev/audio/{id}`, identifiant URL-encodé), puis le `Blob` est lu par `Audio`/Object URL. La route Worker est fournie comme configuration côté client; aucun code Worker ni garantie de CORS, streaming, authentification Google ou disponibilité n’est fourni/validé. Aucun contournement d’authentification, fallback `gdown` ou téléchargement MP3 persistant n’est ajouté.
- Wi-Fi, `ImageScanner`, `VirtualScanner`, les trois scripts `verif_pdf` exclus et tri spatial ne sont pas portés. Aucune détection par clavier wedge / scan séquentiel n’a été ajoutée: le scanner Alpha utilise la caméra.

## Limites / validation

La référence Alpha et ses fichiers HTML/CSS sont repris; CSS vérifié identique SHA-256. Pas de navigateur automatisable installé ici, donc pas de test caméra/DOM navigateur. Les tests Node ne valident ni un appareil iOS réel ni la disponibilité effective des voix iOS. Web Speech varie selon iOS/Safari, voix installées, geste utilisateur et état de la page; le déverrouillage silencieux et le délai Alpha ne garantissent pas le comportement sur toutes versions. Tester sur iPhone réel, Safari HTTPS, accorder la caméra, et vérifier l’annonce segmentée.

Le test local valide le routage et le flux `fetch` avec des réponses simulées uniquement. Aucune requête au Worker, validation en direct, ni test navigateur/MP3 réel n’a été exécuté. `fetch` peut toujours échouer pour CORS, authentification/redirect, CSP, MIME ou politiques du fournisseur; le Worker n’est qu’un relais configuré et n’est pas un mécanisme de contournement d’authentification. NextCloud ne possède pas d’URL générique (erreur explicite). Ne pas interpréter un échec cloud comme une absence de QR.
