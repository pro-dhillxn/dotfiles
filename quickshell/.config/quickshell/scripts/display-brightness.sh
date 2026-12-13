#!/usr/bin/env bash
# On-demand DDC/CI read or write, addressed by the Wayland output name.
set -eu
export LC_ALL=C

fail() { printf '%s\n' "$*" >&2; exit 1; }
output=${1:?missing output name}
percent=${2-}
if [[ $percent == --adjust ]]; then
    delta=${3-}
    [[ $delta =~ ^-?([1-9][0-9]?|100)$ ]] || fail 'Invalid brightness adjustment.'
elif [[ -n $percent && ! $percent =~ ^([1-9][0-9]?|100)$ ]]; then
    fail 'Brightness must be between 1% and 100%.'
fi
case $output in
    eDP-*|LVDS-*|DSI-*) fail 'Built-in panel brightness is not configured yet.' ;;
esac
command -v ddcutil >/dev/null || fail 'Install ddcutil to control external display brightness.'
compgen -G '/dev/i2c-*' >/dev/null || fail 'No I²C devices found. Check that i2c-dev is loaded.'

# On some GPUs the connector's ddc symlink is not the usable DDC/CI bus.
displays=$(ddcutil detect --terse 2>/dev/null) || fail 'Could not detect DDC/CI displays.'
bus=$(awk -v output="$output" '
    /I2C bus:/ { bus = $NF; sub(/^\/dev\/i2c-/, "", bus) }
    /DRM[ _]connector:/ {
        connector = $NF; sub(/^card[0-9]+-/, "", connector)
        if (connector == output && bus ~ /^[0-9]+$/) { found = bus; count++ }
        bus = ""
    }
    END { if (count == 1) print found }
' <<< "$displays")
[[ -n $bus ]] || fail "No accessible DDC/CI monitor found for $output."

read_brightness() {
    local reading
    reading=$(ddcutil --bus "$bus" --terse getvcp 10 2>/dev/null) || fail "Could not read brightness on $output."
    if [[ $reading =~ ^VCP[[:space:]]+10[[:space:]]+C[[:space:]]+([0-9]+)[[:space:]]+([1-9][0-9]*)$ ]]; then
        current=${BASH_REMATCH[1]}
        maximum=${BASH_REMATCH[2]}
    else
        fail "Brightness control is not supported on $output."
    fi
}

read_brightness
# Apply wheel changes to this display's current reading, never a cached value.
if [[ $percent == --adjust ]]; then
    percent=$(( (current * 100 + maximum / 2) / maximum + delta ))
    (( percent >= 1 )) || percent=1
    (( percent <= 100 )) || percent=100
fi
if [[ -n $percent ]]; then
    raw=$(( (percent * maximum + 50) / 100 ))
    (( raw > 0 )) || raw=1
    if (( raw != current )); then
        ddcutil --bus "$bus" setvcp 10 "$raw" >/dev/null 2>&1 || fail "Could not set brightness on $output."
        read_brightness
    fi
fi
printf '%d\n' "$(( (current * 100 + maximum / 2) / maximum ))"
