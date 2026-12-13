import QtQuick

// Fade in new content without delaying focus, dismissal or unloading.
Loader {
    id: loader
    onLoaded: reveal.restart()
    onActiveChanged: if (!active) reveal.stop()

    NumberAnimation {
        id: reveal
        target: loader
        property: "opacity"
        from: 0.25
        to: 1
        duration: 140
        easing.type: Easing.OutCubic
    }
}
