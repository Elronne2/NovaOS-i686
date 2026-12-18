#!/bin/bash
# Fabrique Windows10-NovaOS-i686.iso à partir de TON ISO officiel de Windows 10 (Linux, ex. Proxmox).
# Usage : bash build-iso-windows.sh /chemin/Win10.iso [/chemin/sortie.iso]
# L'ISO produit contient des fichiers Microsoft : garde-le pour ton usage, ne le publie pas.
set -euo pipefail
SRC="$1"
OUT="${2:-$(dirname "$SRC")/Windows10-NovaOS-i686.iso}"
HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${NOVA_REPO_API:-https://api.github.com/repos/Elronne2/NovaOS-i686/releases/latest}"
WORK="$(mktemp -d /var/tmp/novaos-iso.XXXX)"
cleanup() { umount "$WORK/mnt" 2>/dev/null || true; rm -rf "$WORK"; }
trap cleanup EXIT

command -v xorriso >/dev/null || { apt-get update && apt-get install -y xorriso; }
command -v curl >/dev/null || apt-get install -y curl

echo "> Extraction de $SRC"
mkdir -p "$WORK/mnt" "$WORK/iso"
mount -o loop,ro "$SRC" "$WORK/mnt"
cp -a "$WORK/mnt/." "$WORK/iso/"
umount "$WORK/mnt"
chmod -R u+w "$WORK/iso"
if [ ! -f "$WORK/iso/sources/install.wim" ] && [ ! -f "$WORK/iso/sources/install.esd" ]; then
  echo "Ce n'est pas un ISO d'installation Windows."; exit 1
fi

echo "> Ajout de l'installation automatique NovaOS"
cp "$HERE/autounattend.xml" "$WORK/iso/autounattend.xml"
DEST="$WORK/iso/sources/\$OEM\$/\$\$/Setup/NovaOS"
mkdir -p "$DEST"
cp "$HERE"/setup/* "$DEST/"

if [ -n "${NOVA_SETUP_EXE:-}" ]; then
  cp "$NOVA_SETUP_EXE" "$DEST/"
else
  echo "> Téléchargement de l'installeur NovaOS (dernière Release GitHub)"
  URL="$(curl -fsSL "$REPO" | tr ',' '\n' | grep browser_download_url | grep nsis | head -1 | cut -d '"' -f 4 || true)"
  if [ -n "$URL" ]; then
    curl -fL "$URL" -o "$DEST/$(basename "$URL")"
  else
    echo "Attention : aucune Release avec installeur. Windows sera installé, NovaOS sera à ajouter ensuite (ou relance avec NOVA_SETUP_EXE=chemin)."
  fi
fi

echo "> Création de $OUT (démarrage BIOS + UEFI)"
xorriso -as mkisofs -iso-level 3 -udf -J -joliet-long -D -N -relaxed-filenames \
  -V "WIN10_NOVAOS_X86" \
  -b boot/etfsboot.com -no-emul-boot -boot-load-size 8 -boot-info-table \
  -eltorito-alt-boot -e efi/microsoft/boot/efisys.bin -no-emul-boot \
  -o "$OUT" "$WORK/iso"
echo "OK : ISO prêt : $OUT ($(du -h "$OUT" | cut -f1))"
