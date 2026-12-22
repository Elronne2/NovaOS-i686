#!/bin/bash
# Construit l'ISO NovaOS i686 32 bits (Debian 12 i386 + bureau NovaOS en mode kiosque).
# À lancer en root sur Debian/Ubuntu, ou via le workflow GitHub Actions « Construire l'ISO ».
set -euo pipefail
cd "$(dirname "$0")"
ROOT="$(cd .. && pwd)"
VERSION="${NOVA_VERSION:-1.0.0}"

apt-get update
apt-get install -y live-build debootstrap squashfs-tools xorriso isolinux syslinux-common grub-pc-bin grub-efi-ia32-bin mtools dosfstools ca-certificates npm

# Copie de NovaOS dans l'image
rm -rf config/includes.chroot/opt/novaos
mkdir -p config/includes.chroot/opt/novaos
cp -r "$ROOT/shell" "$ROOT/novad" config/includes.chroot/opt/novaos/
rm -rf config/includes.chroot/opt/novaos/novad/node_modules
echo "$VERSION" > config/includes.chroot/opt/novaos/VERSION
# Modules de novad installés ici et non dans l'image : npm (et ses centaines de paquets) n'a pas à y entrer puis à en
# être retiré. Ils sont en JavaScript pur, donc valables pour toute architecture ; versions figées par package-lock.json.
( cd config/includes.chroot/opt/novaos/novad && npm ci --omit=dev --omit=optional --ignore-scripts --no-audit --no-fund )

# Un envoi par le site de GitHub enregistre les fichiers en 0644 : rendre leur bit d'exécution aux scripts
chmod 0755 config/hooks/live/*.hook.chroot config/includes.chroot/usr/local/bin/* config/includes.chroot/usr/local/sbin/* \
  config/includes.chroot/usr/lib/live/config/*

lb clean --purge || true
lb config \
  --distribution bookworm \
  --architectures i386 \
  --linux-flavours 686 \
  --binary-images iso-hybrid \
  --archive-areas "main contrib non-free non-free-firmware" \
  --debian-installer live \
  --debian-installer-gui true \
  --iso-application "NovaOS" \
  --iso-volume "NovaOS $VERSION i686" \
  --iso-publisher "NovaOS" \
  --memtest none \
  --apt-indices false \
  --bootappend-live "boot=live components quiet splash hostname=novaos username=nova locales=fr_FR.UTF-8 keyboard-layouts=fr timezone=Europe/Paris"
# Compression plus forte (blocs de 1 Mio, filtre x86) : live-build ajoute ses options à cette variable
export MKSQUASHFS_OPTIONS="${MKSQUASHFS_OPTIONS:-} -b 1M -Xbcj x86"
lb build
mkdir -p "$ROOT/dist"
mv -f live-image-i386.hybrid.iso "$ROOT/dist/NovaOS-$VERSION-i686.iso"
( cd "$ROOT/dist" && sha256sum "NovaOS-$VERSION-i686.iso" > "NovaOS-$VERSION-i686.iso.sha256" )
echo "ISO prête : dist/NovaOS-$VERSION-i686.iso"
