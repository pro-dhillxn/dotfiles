#!/usr/bin/env bash
# Called on startup and palette changes only. Keep generated files out of Stow.
set -eu
theme_dir=${XDG_CONFIG_HOME:-"$HOME/.config"}/quickshell-theme
mkdir -p "$theme_dir"
cd "$theme_dir"

# Replace complete files atomically; don't touch unchanged files on shell reload.
write_if_changed() {
    local file=$1 text=$2
    changed=false
    if [[ -f $file && $(<"$file") == "$text" ]]; then
        return
    fi
    local tmp
    tmp=$(mktemp ".$file.XXXXXX")
    printf '%s\n' "$text" > "$tmp"
    mv -f "$tmp" "$file"
    changed=true
}

printf -v colors '$qsBg = rgb(%s)\n$qsFg = rgb(%s)\n$qsAccent = rgb(%s)\n$qsSurface = rgb(%s)\n$qsError = rgb(%s)' \
    "${2#\#}" "${3#\#}" "${4#\#}" "${5#\#}" "${6#\#}"
write_if_changed hyprlock.conf "$colors"
write_if_changed ghostty "theme = $1"
if $changed; then
    # Use the GTK action without launching Ghostty if it's closed.
    busctl --user --auto-start=no call com.mitchellh.ghostty /com/mitchellh/ghostty \
        org.gtk.Actions Activate 'sava{sv}' reload-config 0 0 2>/dev/null || true
fi
