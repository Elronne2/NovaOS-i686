# ✦ NovaOS i686 (32 bits)

> Édition 32 bits de [NovaOS](https://github.com/Elronne2/NovaOS) pour les PC anciens (processeurs i686, y compris sans PAE) et Windows 10 32 bits. L'ISO utilise Debian 12 i386 avec le noyau `686` et Firefox ESR en mode kiosque. La dictée vocale de Nova n'est pas disponible dans Firefox : on écrit à Nova au clavier, et la lecture à voix haute fonctionne.

**NovaOS** est un bureau de type Mac (barre de menus, Dock, fenêtres, Lanceur, recherche rapide) pensé pour les **administrateurs de serveurs**. Il intègre des outils Proxmox, serveurs dédiés, VPS, SSH et réseau, ainsi que **Nova**, un assistant vocal propulsé par **Gemini**.

Le design est original : nom, logo, icônes, couleurs et fonds d'écran sont propres à NovaOS.

| Édition | Ce que c'est | Où la trouver |
|---|---|---|
| **ISO NovaOS** | Système complet bootable (Debian 12 i386 + bureau NovaOS en plein écran) | Releases › `NovaOS-x.y.z-i686.iso` |
| **NovaOS pour Windows 10** | Remplace l'interface de Windows (explorer.exe) par NovaOS, sur le noyau Windows NT | Releases › `NovaOS-x.y.z-ia32-nsis.exe` |
| **NovaOS Serveur / maquette** | L'interface servie par `novad`, à ouvrir dans un navigateur (ex. conteneur LXC sur Proxmox) | `deploy/install-serveur.sh` |

> **Pourquoi pas un ISO de Windows 10 modifié ?** Le noyau et les fichiers de Windows appartiennent à Microsoft, et leur licence interdit de redistribuer un ISO retouché. *NovaOS pour Windows 10* obtient le même résultat légalement : on installe Windows 10 normalement, puis NovaOS remplace son interface.

---

## Fonctionnalités

**Bureau**
- Écran de démarrage, écran de connexion avec horloge, verrouillage (Ctrl+L)
- Barre de menus avec menus d'application, centre de contrôle, horloge, état des serveurs
- Dock avec grossissement, indicateurs d'apps ouvertes, masquage automatique
- Fenêtres déplaçables, redimensionnables, réduction et plein écran
- Lanceur (F4), recherche rapide (Alt+Espace) : apps, fichiers, serveurs, calculs
- Mode clair/sombre, 5 fonds d'écran, 7 couleurs d'accentuation

**Applications** : Fichiers, Terminal (novash), Notes, Calculatrice, Navigateur, Réglages, Moniteur d'activité

**Outils serveur**
- **Proxmox** : nœuds, VM, conteneurs LXC et stockage via l'API Proxmox VE (jeton API). Démarrer, arrêter et redémarrer les invités, avec plusieurs datacenters (ex. *lune* et *jupiter*)
- **Serveurs** : inventaire des dédiés, VPS et hyperviseurs, avec surveillance de disponibilité (alerte si un serveur ne répond plus)
- **Console SSH** : vrai terminal (xterm.js + ssh2), par mot de passe ou clé privée
- **Outils réseau** : ping TCP, test de port, DNS (A, AAAA, MX, TXT, NS, CNAME, SOA, PTR), calcul de sous-réseau, scan des ports courants

**Nova, l'assistant (Gemini)**
- Ctrl+Espace ou l'orbe de la barre de menus ; dictée vocale et réponses lues à voix haute (français)
- Peut agir : ouvrir des apps, lire l'état de la machine, lister et piloter les VM Proxmox, tester un port, résoudre un DNS
- Configuration : Réglages › Assistant Nova, puis coller une clé API créée sur [Google AI Studio](https://aistudio.google.com)

---

## Architecture

```
shell/            Interface (HTML/CSS/JS, sans framework)
novad/            Service local Node.js : sert l'interface et fournit l'API
  server.js       /api/sys, /api/net/*, /api/servers, /api/pve/*, /api/assistant, ws /ws/ssh
windows/          NovaOS pour Windows 10 (Electron) + scripts de remplacement du shell
iso/              Configuration live-build de l'ISO (Debian 12, cage + Firefox ESR en kiosque)
deploy/           Installation sur un serveur / conteneur LXC
.github/workflows Construction automatique de l'ISO et de l'installeur Windows
```

Les secrets (clé Gemini, jetons Proxmox, mots de passe SSH) restent sur la machine, dans `~/.novaos/` (droits 600). Ils ne sont jamais renvoyés à l'interface.

---

## Installer

### ISO
1. Télécharge `NovaOS-x.y.z-i686.iso` depuis les Releases.
2. Écris-le sur une clé USB (Rufus, balenaEtcher, Ventoy) ou monte-le dans une VM Proxmox.
3. Démarre : NovaOS s'ouvre en session live. Le menu de démarrage propose aussi l'installation sur disque.
   Utilisateur `nova`, mot de passe `nova` (à changer). Ctrl+Alt+F2 ouvre une console texte.

### Windows 10
1. Installe `NovaOS-x.y.z-ia32-nsis.exe` (ou lance la version portable pour essayer en fenêtre).
2. Pour remplacer l'interface Windows : `scripts\installer-shell.ps1` (dans le dossier d'installation), puis ferme ta session.
3. Retour arrière : `scripts\desinstaller-shell.ps1`. En secours, Ctrl+Alt+E relance l'Explorateur, ou Ctrl+Alt+Suppr › Gestionnaire des tâches › `explorer.exe`.

### Serveur / conteneur LXC (maquette)
```bash
curl -fsSL https://raw.githubusercontent.com/Elronne2/NovaOS-i686/main/deploy/install-serveur.sh | bash
```
Par défaut en **mode démo** (`NOVA_DEMO=1`) : rien de sensible n'est exposé. Avec `NOVA_DEMO=0`, les outils réels (SSH, Proxmox) sont actifs, à n'exposer que derrière un VPN ou un reverse proxy authentifié.

---

## Développer

```bash
cd novad && npm install && npm start      # http://127.0.0.1:7070
cd windows && npm install && npm start    # version Windows en fenêtre
sudo bash iso/build.sh                    # ISO (Debian/Ubuntu, root)
```

## Publier une version
Crée un tag `v1.0.0` : GitHub Actions construit l'ISO et l'installeur Windows, puis les joint à la Release.

## Licence
MIT © PrivaHost
