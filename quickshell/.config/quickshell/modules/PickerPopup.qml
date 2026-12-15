import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import qs.services

PanelWindow {
    id: popup

    required property string popupNamespace
    required property Component picker
    property int preferredWidth: 520
    property int preferredHeight: 501 // Header, padding and eight 50px rows.

    visible: false
    WlrLayershell.namespace: popupNamespace
    WlrLayershell.layer: WlrLayer.Overlay
    exclusionMode: ExclusionMode.Ignore
    focusable: true
    implicitWidth: Math.min(preferredWidth, Math.max(1, (screen?.width ?? preferredWidth + 32) - 32))
    implicitHeight: Math.min(preferredHeight, Math.max(1, (screen?.height ?? preferredHeight + 32) - 32))
    color: "transparent"

    HyprlandFocusGrab {
        windows: [popup]
        active: popup.visible
        onCleared: popup.visible = false
    }

    Rectangle {
        id: frame
        anchors.fill: parent
        color: Theme.popupBackground
        radius: Theme.popupRadius
        border.width: Theme.borderWidth
        border.color: Theme.fg
    }

    PopupLoader {
        id: contentLoader
        anchors.fill: parent
        anchors.margins: Theme.padding + 4 + frame.border.width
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
