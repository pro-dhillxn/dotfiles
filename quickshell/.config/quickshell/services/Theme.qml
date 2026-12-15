pragma Singleton
import Quickshell
import QtQuick
import QtCore
import "../themes/TokyoNight.js" as TokyoNight
import "../themes/Catppuccin.js" as Catppuccin
import "../themes/Gruvbox.js" as Gruvbox
import "../themes/Nord.js" as Nord

Singleton {
    // First entry is the fallback for a missing or retired theme ID.
    readonly property var themes: [TokyoNight.theme, Catppuccin.theme, Gruvbox.theme, Nord.theme]
    readonly property var ids: themes.map(t => t.id)
    readonly property int index: Math.max(0, ids.indexOf(preferences.themeId))
    readonly property var current: themes[index]
    readonly property bool light: Appearance.light
    readonly property var palette: light ? current.light : current.dark

    Settings {
        id: preferences
        location: StandardPaths.writableLocation(StandardPaths.GenericStateLocation) + "/quickshell/theme.ini"
        property string themeId: "tokyo-night"
    }

    function select(id: string): bool {
        if (!ids.includes(id))
            return false;
        preferences.themeId = id;
        return true;
    }

    function next(): string {
        const id = ids[(index + 1) % ids.length];
        select(id);
        return id;
    }

    readonly property color bg: palette.bg
    readonly property color fg: palette.fg
    readonly property color secondary: Qt.rgba(fg.r, fg.g, fg.b, 0.78)
    readonly property color outline: Qt.rgba(fg.r, fg.g, fg.b, 0.35)
    readonly property color muted: palette.muted
    readonly property color accent: palette.accent
    readonly property color surface: palette.surface
    readonly property color selection: palette.selection
    readonly property color info: palette.info
    readonly property color warning: palette.warning
    readonly property color error: palette.error
    readonly property color success: palette.success
    readonly property color yellow: warning
    readonly property color cyan: info

    // Optional style overrides belong alongside the two palettes, not inside them.
    readonly property string font: current.font ?? "JetBrainsMono Nerd Font"
    readonly property int fontSize: current.fontSize ?? 12
    readonly property int barHeight: current.barHeight ?? 26
    readonly property int barIconSlot: current.barIconSlot ?? 27
    readonly property int barIconSize: current.barIconSize ?? 14
    readonly property int radius: current.radius ?? 0
    readonly property int popupRadius: current.popupRadius ?? 0
    readonly property int notificationRadius: current.notificationRadius ?? 8
    readonly property int osdRadius: current.osdRadius ?? 10
    readonly property int borderWidth: current.borderWidth ?? 2
    readonly property int padding: current.padding ?? 14
    readonly property int spacing: current.spacing ?? 8
    readonly property int animationDuration: current.animationDuration ?? 100
    readonly property color popupBackground: Qt.rgba(bg.r, bg.g, bg.b, current.popupOpacity ?? 1)
}
