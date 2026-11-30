import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import qs.services

PanelWindow {
    id: popup

    required property string popupNamespace
    required property Component picker

    visible: false
    WlrLayershell.namespace: popupNamespace
    WlrLayershell.layer: WlrLayer.Overlay
    exclusionMode: ExclusionMode.Ignore
    focusable: true
    implicitWidth: 520
    implicitHeight: 460
    color: Theme.bg

    HyprlandFocusGrab {
        windows: [popup]
        active: popup.visible
        onCleared: popup.visible = false
    }

    Loader {
        id: contentLoader
        anchors.fill: parent
        anchors.margins: 16
        active: popup.visible
        sourceComponent: popup.picker
        onLoaded: item.focusSearch()
    }

    Connections {
        target: contentLoader.item
        function onDismissed() {
            popup.visible = false;
        }
    }
}
