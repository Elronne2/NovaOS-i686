[ -f ~/.profile ] && . ~/.profile
# Sur tty1, démarre automatiquement le bureau NovaOS. Ctrl+Alt+F2 ouvre une console texte.
if [ -z "$WAYLAND_DISPLAY" ] && [ "$(tty)" = "/dev/tty1" ]; then
  exec bash /usr/local/bin/novaos-session
fi
