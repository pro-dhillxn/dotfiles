// Quickshell — shared theme.
// Shared light and Tokyo Night dark palettes.
pragma Singleton
import Quickshell
import QtQuick

Singleton {
    readonly property bool light: Appearance.light
    readonly property color bg: light ? "#eef1f8" : "#1a1b26"
    readonly property color fg: light ? "#343b58" : "#a9b1d6"
    readonly property color secondary: Qt.rgba(fg.r, fg.g, fg.b, 0.78)
    readonly property color outline: Qt.rgba(fg.r, fg.g, fg.b, 0.35)
    readonly property color muted: light ? "#69748e" : "#444b6a"
    readonly property color accent: light ? "#2f56a6" : "#7aa2f7"
    readonly property color cyan: light ? "#00677f" : "#0db9d7"
    readonly property color yellow: light ? "#805016" : "#e0af68"
    readonly property color surface: light ? "#e2e7f2" : "#24283b"
    readonly property color selection: light ? "#d6e0f7" : "#343e61"

    readonly property string font: "JetBrainsMono Nerd Font"
    readonly property int fontSize: 12
    readonly property int barHeight: 26
    readonly property int barIconSlot: 27
    readonly property int barIconSize: 14
}
