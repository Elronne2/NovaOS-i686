# ✦ NovaOS i686 (32 bits)

Édition Linux 32 bits de [NovaOS](https://github.com/Elronne2/NovaOS) pour les PC anciens (processeurs i686, y compris sans PAE). L'ISO utilise Debian 12 i386 avec le noyau `686` et Firefox ESR en mode kiosque.

**NovaOS** est un bureau (barre de menus, Dock, fenêtres, Lanceur, recherche rapide) pensé pour les **administrateurs de serveurs**. Il réunit des outils Proxmox, serveurs dédiés, VPS, SSH et réseau, ainsi que **Nova**, un assistant propulsé par **Gemini**.

**[Site et téléchargements](https://elronne2.github.io/NovaOS/)** · [Toutes les versions 32 bits](https://github.com/Elronne2/NovaOS-i686/releases)

> Ton processeur est 64 bits, ou tu veux la version Windows ? Prends-les dans le [dépôt principal](https://github.com/Elronne2/NovaOS). Ce dépôt ne propose que l'ISO Linux : la version Windows 32 bits est abandonnée.

---

## Fonctionnalités

**Bureau**
- Écran de démarrage, écran de connexion avec horloge, verrouillage (Ctrl+L)
- Barre de menus, centre de contrôle, état des serveurs, Dock avec grossissement et masquage automatique
- Fenêtres déplaçables et redimensionnables, réduction, agrandissement
- Lanceur (F4), recherche rapide (Alt+Espace) : applications, serveurs, calculs, fichiers de l'espace NovaOS
- Mode clair ou sombre, 5 fonds d'écran, 7 couleurs d'accentuation

**Applications**
- **Navigateur** : ouvre Firefox ESR.
- **Réseau** : cartes, Wi-Fi, IP automatique (DHCP) ou fixe, passerelle et DNS (NetworkManager)
- **Boutique** : Kdenlive, OBS Studio, GIMP, VLC, LibreOffice, FileZilla… installés depuis les paquets Debian. VS Code, Blender et Discord n'y sont pas proposés en 32 bits.
- **Mode Jeux / Travail** : Jeux coupe les animations et les flous de NovaOS et demande au processeur ses performances maximales ; Travail revient aux réglages équilibrés. L'effet dépend du matériel, il est souvent nul dans une VM.
- **Notes, Calculatrice, Moniteur, Réglages**
- **Fichiers** et **Terminal** (novash) travaillent dans un espace propre à NovaOS, pas sur le disque de la machine. Pour un vrai terminal, utilise la Console SSH.

**Outils serveur**
- **Proxmox** : nœuds, VM, conteneurs LXC et stockage via l'API Proxmox VE (jeton API). Démarrer, arrêter et redémarrer les invités, sur un ou plusieurs datacenters
- **Serveurs** : inventaire des dédiés, VPS et hyperviseurs. Le port SSH de chacun est testé chaque minute tant que NovaOS est ouvert, avec une alerte s'il ne répond plus
- **Console SSH** : vrai terminal (xterm.js + ssh2), par mot de passe ou clé privée
- **Outils réseau** : ping TCP, test de port, DNS (A, AAAA, MX, TXT, NS, CNAME, SOA, PTR), calcul de sous-réseau, test des ports courants

**Nova, l'assistant (Gemini)**
- S'ouvre avec Ctrl+Espace ou l'orbe de la barre de menus
- Peut agir : ouvrir des applications, lire l'état de la machine, lister et piloter les VM Proxmox, tester un port, résoudre un nom DNS
- Il faut ta propre clé API, créée sur [Google AI Studio](https://aistudio.google.com), à coller dans Réglages › Assistant Nova
- La dictée vocale n'est pas disponible dans Firefox : on écrit à Nova au clavier. La lecture à voix haute demande une voix française installée sur le système, l'ISO n'en ajoute pas.

---

## Installer

### ISO
1. Télécharge `NovaOS-x.y.z-i686.iso` depuis les [Releases](https://github.com/Elronne2/NovaOS-i686/releases).
2. Écris-le sur une clé USB (Rufus, balenaEtcher, Ventoy) ou monte-le comme CD dans une VM.
3. Démarre dessus : NovaOS s'ouvre en session live, sans toucher au disque, et te fait choisir le mot de passe de son écran de verrouillage.
4. Pour l'installer, double-clique sur « Installer NovaOS » sur le bureau, ou choisis l'installation dans le menu de démarrage. Sauvegarde tes fichiers avant.

Sans installation, la session utilise le compte `nova`, mot de passe `nova`. Ce compte n'est pas copié sur le disque : une fois installé, NovaOS utilise le compte que tu crées dans l'assistant. Le mot de passe de l'écran de verrouillage NovaOS est distinct.

> **⚠️ Installé avec la version 1.4.0 ou plus ancienne ?** Le compte administrateur `nova`, au mot de passe connu de tous, est resté sur ton disque. Ctrl+Alt+F2, connecte-toi avec `nova`, tape `passwd`, puis reviens avec Ctrl+Alt+F1.

### Serveur ou conteneur LXC
En root, sur Debian ou Ubuntu :
```bash
curl -fsSL https://raw.githubusercontent.com/Elronne2/NovaOS-i686/main/deploy/install-serveur.sh | bash
```
NovaOS répond ensuite sur le port 7070, par défaut en **mode démo** (`NOVA_DEMO=1`) : SSH, réglages et actions Proxmox sont coupés. Garde-le malgré tout sur un réseau de confiance.

Avec `NOVA_DEMO=0`, les outils réels sont actifs. Ne l'expose que derrière un VPN ou un reverse proxy authentifié, et ouvre-le tout de suite : le premier visiteur choisit le mot de passe.

---

## Architecture

```
shell/            Interface (HTML/CSS/JS, sans framework)
novad/            Service local Node.js : sert l'interface et fournit l'API
  server.js       système, serveurs, Proxmox, SSH, Nova, Boutique, performances
  netcfg.js       Wi-Fi, Ethernet et adresse IP
iso/              Configuration live-build de l'ISO (Debian 12 i386, cage + Firefox ESR en kiosque)
deploy/           Installation sur un serveur ou un conteneur LXC
windows/          Ancienne version Windows 32 bits, abandonnée
```

Les secrets (clé Gemini, jetons Proxmox, mots de passe SSH enregistrés) restent sur la machine, dans le dossier `.novaos` de l'utilisateur. Ils n'y sont pas chiffrés : sur Linux, seul ce compte peut lire les fichiers (droits 600). Ils ne sont jamais renvoyés à l'interface.

Quand tu utilises Nova, Google reçoit tes messages et ce que Nova consulte pour y répondre : état de la machine, inventaire des serveurs, liste des VM. Les mots de passe et les jetons n'en font pas partie.

## Développer

```bash
cd novad && npm install && npm start      # http://127.0.0.1:7070
sudo bash iso/build.sh                    # ISO (Debian/Ubuntu, root)
```

## Publier une version
Crée un tag `vX.Y.Z` : GitHub Actions construit l'ISO et le joint à la Release.

## Licence
[MIT](LICENSE)
