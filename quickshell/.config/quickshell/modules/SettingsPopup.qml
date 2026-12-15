import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import qs.services

PanelWindow {
    id: popup
    required property list<PanelWindow> barWindows
    readonly property var views: ({
        audio: audioView,
        display: displayView,
        wifi: wifiView,
        bluetooth: bluetoothView
    })
    readonly property var order: Object.keys(views)
    property string view: "audio"
    readonly property bool systemMenu: view === "system"
    readonly property int inset: Theme.padding + frame.border.width + (systemMenu ? 4 : 0)

    visible: false
    WlrLayershell.namespace: "qs-settings"
    WlrLayershell.layer: WlrLayer.Overlay
    anchors { top: !popup.systemMenu; right: !popup.systemMenu }
    margins { top: popup.systemMenu ? 0 : Theme.barHeight + 8; right: popup.systemMenu ? 0 : 8 }
    exclusionMode: ExclusionMode.Ignore
    focusable: true
    color: "transparent"
    implicitWidth: Math.max(1, Math.min(systemMenu ? 360 : 380, (screen?.width ?? 396) - 16))
    implicitHeight: Math.max(1, Math.min(content.implicitHeight + inset * 2,
        (screen?.height ?? 600) - Theme.barHeight - 16))

    function toggleFor(targetScreen, viewName) {
        if (viewName !== "system" && !order.includes(viewName))
            return;
        if (visible && screen === targetScreen && view === viewName) {
            visible = false;
        } else {
            screen = targetScreen;
            view = viewName;
            visible = true;
        }
    }

    function cycleView(step) {
        const index = order.indexOf(view);
        view = order[(index + step + order.length) % order.length];
    }

    HyprlandFocusGrab {
        // Keep bar buttons clickable without dismissing the current view first.
        windows: [popup, ...popup.barWindows]
        active: popup.visible
        onCleared: popup.visible = false
    }

    Rectangle {
        id: frame
        anchors.fill: parent
        color: Theme.popupBackground
        radius: Theme.popupRadius
        border.width: Theme.borderWidth
        border.color: Theme.accent

        FocusScope {
            anchors.fill: parent
            anchors.margins: popup.inset
            focus: true
            Keys.onEscapePressed: popup.visible = false

            Shortcut {
                sequence: "Ctrl+Tab"
                enabled: popup.visible && !popup.systemMenu && !content.item?.prompting
                onActivated: popup.cycleView(1)
            }
            Shortcut {
                sequence: "Ctrl+Shift+Tab"
                enabled: popup.visible && !popup.systemMenu && !content.item?.prompting
                onActivated: popup.cycleView(-1)
            }

            Flickable {
                id: viewport
                anchors.fill: parent
                contentWidth: width
                contentHeight: content.implicitHeight
                clip: true
                interactive: contentHeight > height
                boundsBehavior: Flickable.StopAtBounds

                // Only this view exists. Switching away also releases its scan/session.
                PopupLoader {
                    id: content
                    width: viewport.width
                    active: popup.visible
                    sourceComponent: popup.systemMenu ? systemView : popup.views[popup.view]
                    onLoaded: {
                        viewport.contentY = 0;
                        item.focusInitialControl();
                    }
                }
            }
        }
    }

    Component { id: audioView; AudioControls {} }
    Component { id: displayView; DisplayControls { output: popup.screen?.name ?? "" } }
    Component { id: wifiView; WifiControls {} }
    Component { id: bluetoothView; BluetoothControls {} }
    Component { id: systemView; SystemMenu { onDismissed: popup.visible = false } }
}
