#!/bin/sh
# Run detached from the popup so closing it cannot terminate a locker.
case "$1" in
    lock)
        if command -v hyprlock >/dev/null; then
            hyprlock
        elif command -v swaylock >/dev/null; then
            swaylock
        else
            notify-send -u critical 'Cannot lock screen' 'Install hyprlock or swaylock.'
            exit 1
        fi ;;
    logout)
        if command -v hyprshutdown >/dev/null; then
            hyprshutdown
        else
            hyprctl dispatch 'hl.dsp.exit()'
        fi ;;
    suspend|reboot|poweroff) systemctl "$1" ;;
    *) exit 2 ;;
esac || { notify-send -u critical 'Session action failed' "$1"; exit 1; }
