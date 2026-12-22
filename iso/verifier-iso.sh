#!/bin/bash
# Contrôle une ISO NovaOS avant publication : échoue si un fichier essentiel manque ou a de mauvais droits.
# Usage : iso/verifier-iso.sh dist/NovaOS-x.y.z-i686.iso   (paquets nécessaires : xorriso, squashfs-tools)
set -euo pipefail
ISO="${1:?usage : verifier-iso.sh fichier.iso}"
T="$(mktemp -d "${RUNNER_TEMP:-/tmp}/verifier-iso.XXXXXX")"
echo "Fichiers de travail : $T"
ERREURS=0
erreur() { echo "::error::$1"; ERREURS=$((ERREURS + 1)); }

echo "== Contenu de l'ISO"
xorriso -indev "$ISO" -find / -type f > "$T/iso.txt" 2>/dev/null || { echo "::error::$ISO est illisible"; exit 1; }
for motif in '/live/filesystem\.squashfs' '/live/vmlinuz.*' '/live/initrd.*' '/isolinux/isolinux\.bin' '/boot/grub/.*'; do
  grep -Eq "^'?$motif'?\$" "$T/iso.txt" || erreur "absent de l'ISO : $motif"
done
grep -Eq "^'?/install.*/vmlinuz'?\$" "$T/iso.txt" || echo "::warning::l'installeur du menu de démarrage est absent de l'ISO"
xorriso -osirrox on -indev "$ISO" -extract /live/filesystem.squashfs "$T/fs.squashfs" 2>/dev/null || { echo "::error::système de fichiers introuvable dans l'ISO"; exit 1; }
unsquashfs -lln "$T/fs.squashfs" | sed -n 's|^\([-dl][^ ]*\) *\([0-9]*/[0-9]*\) .* squashfs-root/\(.*\)$|\1 \2 \3|p' | sed 's| -> .*||' > "$T/fs.txt"
echo "$(wc -l < "$T/fs.txt") entrées dans le système"

# exige DROITS CHEMIN… : DROITS est une expression régulière sur « -rwxr-xr-x » ; tout doit appartenir à root
exige() {
  local droits="$1" f ligne; shift
  for f in "$@"; do
    ligne="$(grep -E "^[^ ]+ [^ ]+ $f\$" "$T/fs.txt" | sed -n 1p || true)"
    if [ -z "$ligne" ]; then erreur "absent du système : /$f"
    elif [[ ! "$ligne" =~ ^$droits\ 0/0\  ]]; then erreur "droits inattendus : $ligne"; fi
  done
}
PROG='(l.*|-..x..x..x)'; LISIBLE='-r..r..r..'
echo "== Système"
exige '(l.*|-.*)' 'boot/vmlinuz-[^/]+' 'boot/initrd\.img-[^/]+'
exige "$PROG" usr/bin/node usr/bin/cage usr/bin/curl usr/bin/nmcli usr/bin/calamares usr/bin/Xwayland \
  usr/bin/dbus-update-activation-environment usr/lib/user-setup/user-setup-apply \
  usr/bin/firefox-esr
exige '-rws..x..x' usr/bin/sudo
exige "$LISIBLE" 'usr/lib/.*/security/pam_systemd\.so' 'usr/lib/.*/qt5/plugins/platforms/libqwayland-[^/]+\.so'
echo "== NovaOS"
exige "$LISIBLE" opt/novaos/VERSION opt/novaos/shell/index.html opt/novaos/shell/os.js opt/novaos/novad/server.js opt/novaos/novad/netcfg.js \
  opt/novaos/novad/node_modules/ws/package.json opt/novaos/novad/node_modules/ssh2/package.json opt/novaos/novad/node_modules/@xterm/xterm/lib/xterm.js \
  etc/systemd/user/novad.service 'etc/systemd/system/getty@tty1\.service\.d/autologin\.conf' etc/skel/.bash_profile \
  etc/live/config.conf.d/novaos.conf etc/polkit-1/rules.d/50-novaos-network.rules
exige '-..x..x..x' usr/local/bin/novaos-session usr/local/bin/novaos-kiosque usr/local/bin/novaos-perf usr/local/bin/novaos-installer-paquet \
  usr/local/sbin/novaos-getty usr/lib/live/config/0035-novaos
exige '-r--r-----' etc/sudoers.d/novaos

lire() { unsquashfs -cat "$T/fs.squashfs" "$1"; }
# Un compte présent dans l'image serait copié sur le disque de chaque utilisateur, mot de passe compris
COMPTES="$(lire etc/passwd | awk -F: '$3 >= 1000 && $3 < 60000 {print $1}')"
[ -z "$COMPTES" ] || erreur "compte(s) présent(s) dans l'image : $COMPTES"
lire etc/group | grep '^autologin:' >/dev/null || erreur "groupe autologin absent"
lire etc/calamares/modules/users.conf | grep '^doAutologin: true' >/dev/null || erreur "connexion automatique non réglée dans l'installeur"

[ "$ERREURS" -eq 0 ] || { echo "$ERREURS problème(s) : l'ISO ne doit pas être publiée."; exit 1; }
echo "ISO conforme."
