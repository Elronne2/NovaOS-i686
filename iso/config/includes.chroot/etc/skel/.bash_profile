# Sur tty1, démarre automatiquement le bureau NovaOS. Ctrl+Alt+F2 ouvre une console texte.
if [ -z "$WAYLAND_DISPLAY" ] && [ "$(tty)" = "/dev/tty1" ]; then
  exec /usr/local/bin/novaos-session
fi
