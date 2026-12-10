---
title: Installation bureau
sidebar_position: 3
---

# Installation bureau

L'application de bureau est la façon « pas d'installation, pas de Docker » de faire tourner Hoopoe. C'est une application unique sur macOS, Windows ou Linux — vous double-cliquez, une fenêtre s'ouvre, et tout (base de données, backend, interface) tourne dans ce processus, sur votre propre machine. Pas de LAN, pas d'autres utilisateurs, pas de cloud.

Si vous voulez un serveur familial auquel tout le foyer se connecte, sautez cette page et lisez plutôt **[Démarrage avec Docker](getting-started.md)**.

## Télécharger

Choisissez le fichier correspondant à votre OS dans la dernière release :

- **[Dernière release sur GitHub](https://github.com/Gekkotron/Hoopoe/releases/latest)**

| OS | Fichier |
|----|---------|
| macOS (Apple Silicon) | `Hoopoe_<version>_aarch64.dmg` |
| Windows 10 / 11 (x64) | `Hoopoe_<version>_x64-setup.exe` |
| Linux (x64, Debian / Ubuntu) | `Hoopoe_<version>_amd64.deb` |

Chaque artefact est construit par le workflow GitHub Actions `Release` directement depuis un commit tagué sur `main` — la même release `vX.Y.Z` porte aussi les images Docker pour le serveur familial.

### Vérifier le téléchargement

Chaque release joint un fichier `SHA256SUMS` à côté des installateurs. Téléchargez-le dans le même dossier que l'installateur, puis vérifiez :

```sh
sha256sum -c SHA256SUMS --ignore-missing          # Linux
shasum -a 256 -c SHA256SUMS --ignore-missing      # macOS
```

Sous Windows, comparez `Get-FileHash .\Hoopoe_<version>_x64-setup.exe` (PowerShell) avec la ligne correspondante de `SHA256SUMS`.

Chaque installateur porte aussi une attestation de provenance de build signée, qui prouve qu'il a été construit par le workflow `Release` de ce dépôt à partir du commit tagué. Avec la [CLI GitHub](https://cli.github.com/) :

```sh
gh attestation verify Hoopoe_<version>_x64-setup.exe --repo Gekkotron/Hoopoe
```

## Premier lancement

### macOS

1. Ouvrez le `.dmg` et glissez **Hoopoe** dans `Applications`.
2. Au premier lancement, macOS affiche *« Hoopoe can't be opened because Apple cannot check it for malicious software »* — l'application n'est pas encore signée avec un certificat Apple Developer. Fermez la boîte de dialogue, puis clic droit sur l'app dans le Finder → **Ouvrir** → **Ouvrir** dans la nouvelle boîte de dialogue. macOS mémorise votre choix ; les lancements suivants se font par un double-clic normal.
3. Si Gatekeeper refuse malgré le clic droit → Ouvrir, exécutez une fois depuis un terminal : `xattr -dr com.apple.quarantine "/Applications/Hoopoe.app"`.

### Windows

1. Lancez l'installateur `.exe`. SmartScreen affiche *« Windows a protégé votre PC »* parce que le binaire n'est pas signé. Cliquez sur **Informations complémentaires** → **Exécuter quand même**.
2. L'installateur crée une entrée dans le menu Démarrer et un raccourci sur le bureau.

### Linux

1. Installez le `.deb` : `sudo apt install ./Hoopoe_*_amd64.deb` (apt installe les bibliothèques manquantes ; `sudo dpkg -i` fonctionne aussi).
2. Lancez **Hoopoe** depuis le menu des applications, ou `hoopoe-desktop` depuis un terminal.

### Une fois la fenêtre ouverte

Vous verrez le même **écran d'onboarding** que l'installation Docker : choisissez un nom d'utilisateur et un mot de passe. En mode bureau, il n'y a qu'un seul utilisateur, donc c'est simplement votre mot de passe local pour déverrouiller l'application — mais il est quand même haché avec argon2id avant de toucher la base locale.

À partir de là, le reste de la documentation s'applique tel quel : créer un compte, importer un relevé, catégoriser les transactions. Voir **[Vos dix premières minutes](getting-started.md#vos-dix-premières-minutes)**.

## Où vivent vos données

L'application écrit tout — le fichier PGlite, les relevés importés, les exports de sauvegarde — dans un **dossier de données** par OS. Rien ne sort de ce dossier ; il n'y a aucun trafic réseau au-delà de localhost.

| OS | Chemin |
|----|--------|
| macOS | `~/Library/Application Support/Hoopoe/` |
| Windows | `%APPDATA%\Hoopoe\` (typiquement `C:\Users\<vous>\AppData\Roaming\Hoopoe\`) |
| Linux | `~/.local/share/Hoopoe/` (ou `$XDG_DATA_HOME/Hoopoe/` si défini) |

À l'intérieur, vous trouverez :

- `athena.db` — la base PGlite (tous vos comptes, transactions, règles, budgets).
- `uploads/` — copies des fichiers de relevés que vous avez importés.
- `backups/` — exports de sauvegarde déclenchés depuis l'interface ou via l'endpoint MCP.

Vous pouvez outrepasser l'emplacement en définissant la variable d'environnement `DATA_DIR` avant de lancer l'application (utile si vous gardez la base sur un disque externe).

## Comment sauvegarder

Deux méthodes, utilisez les deux :

**1. Export de sauvegarde depuis l'interface.** *Réglages → Sauvegarde → Exporter*. Écrit un unique fichier JSON contenant chaque compte, transaction, point de contrôle, split, règle, catégorie et budget. C'est le même format que l'installation Docker, vous pouvez donc déplacer une base entre les deux distributions à tout moment.

**2. Copier le dossier de données.** Quittez l'application, puis copiez le dossier de données ci-dessus (ou juste `athena.db`) vers votre destination de sauvegarde — un autre disque, un NAS, un dossier de synchro cloud. Le fichier PGlite est un fichier unique ; un simple `cp`/`copy` suffit. Pour restaurer, remettez le fichier en place avant de lancer l'application.

La métrique Prometheus `hoopoe_backup_last_success_timestamp_seconds` que le mode Docker expose n'est pas remontée en mode bureau — rien ne la scrape. Utilisez un rappel de calendrier à la place.

## Désinstaller

- **macOS** — glissez l'application dans la corbeille, puis supprimez `~/Library/Application Support/Hoopoe/` si vous voulez aussi effacer vos données.
- **Windows** — *Paramètres → Applications → Hoopoe → Désinstaller*, puis supprimez `%APPDATA%\Hoopoe\` pour les données.
- **Linux** — `sudo apt remove hoopoe`, puis supprimez `~/.local/share/Hoopoe/`.

## MCP depuis l'application bureau

Le serveur MCP est également disponible en mode bureau : l'application écrit son port courant dans `${DATA_DIR}/.mcp-port` au démarrage, et l'écran *Réglages → MCP* propose un bouton **Copier la config MCP** qui produit un extrait prêt à coller pour Claude Desktop / Cursor / n'importe quel autre client MCP. Voir **[Accès MCP](mcp.md)** pour la marche à suivre complète.

## Limites connues

- **Un seul utilisateur.** Le mode bureau tourne en interne avec `AUTH_MODE=none`. Si plusieurs personnes doivent partager la même instance, passez par le chemin Docker.
- **Pas d'accès LAN.** Le backend écoute sur `127.0.0.1` sur un port assigné par le système. Les autres appareils du réseau ne peuvent pas l'atteindre, par conception.
- **Binaires non signés** sur macOS et Windows. Cela changera une fois que le projet aura un compte Apple Developer ; en attendant, le contournement clic droit → Ouvrir / *Exécuter quand même* est un coût unique.
- **Taille du bundle** de 50 à 80 Mo par plateforme. Le sidecar embarque un runtime Node complet plus quelques modules natifs (sharp, canvas, argon2, PGlite, pdfjs, tesseract) ; un bundle plus fin ne vaudrait pas la fragilité.

← [Retour aux docs utilisateur](README.md)
