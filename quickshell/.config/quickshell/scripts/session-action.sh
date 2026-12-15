#!/bin/sh
# Run detached from the popup so closing it cannot terminate a locker.
case "$1" in
    lock|suspend)
        if ! command -v hyprlock >/dev/null; then
            notify-send -u critical 'Cannot lock screen' 'Install hyprlock first. Action cancelled.'
            exit 1
        fi
        if [ "$1" = lock ]; then
            exec hyprlock
        fi

        # Starting the locker is not enough: wait for the compositor to confirm.
        hyprlock &
        locker=$!
        attempts=50
        while kill -0 "$locker" 2>/dev/null && [ "$attempts" -gt 0 ]; do
            if [ "$(hyprctl locked)" = true ]; then
                systemctl suspend || { notify-send -u critical 'Suspend failed'; exit 1; }
                exit 0
            fi
            attempts=$((attempts - 1))
            sleep 0.1
        done
        notify-send -u critical 'Suspend cancelled' 'Could not confirm the screen lock.'
        exit 1 ;;
    logout)
        if command -v hyprshutdown >/dev/null; then
            hyprshutdown
        else
            hyprctl dispatch 'hl.dsp.exit()'
        fi ;;
    reboot|poweroff) systemctl "$1" ;;
    *) exit 2 ;;
esac || { notify-send -u critical 'Session action failed' "$1"; exit 1; }
