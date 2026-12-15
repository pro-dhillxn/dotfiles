import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import qs.services

PanelWindow {
    id: popup
    readonly property var views: ({
        audio: audioView,
        display: displayView,
        wifi: wifiView,
        bluetooth: bluetoothView,
        theme: themeView
    })
    readonly property var order: Object.keys(views)
    property string view: "audio"
    property string returnView: "audio"
    readonly property int inset: Theme.padding + frame.border.width

    visible: false
    WlrLayershell.namespace: "qs-settings"
    WlrLayershell.layer: WlrLayer.Overlay
    anchors { top: true; right: true }
    margins { top: Theme.barHeight + 8; right: 8 }
    exclusionMode: ExclusionMode.Ignore
    focusable: true
    color: "transparent"
    implicitWidth: Math.max(1, Math.min(380, (screen?.width ?? 396) - 16))
    implicitHeight: Math.max(1, Math.min(content.implicitHeight + inset * 2,
        (screen?.height ?? 600) - Theme.barHeight - 16))

    function toggleFor(targetScreen, viewName) {
        if (!order.includes(viewName))
            return;
        if (visible && screen === targetScreen && view === viewName) {
            visible = false;
        } else {
            screen = targetScreen;
            view = viewName;
            visible = true;
        }
    }

    function showView(name) {
        if (name === "theme")
            returnView = view;
        view = name;
    }

    function cycleView(step) {
        const index = order.indexOf(view);
        showView(order[(index + step + order.length) % order.length]);
    }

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
        border.color: Theme.accent

        FocusScope {
            anchors.fill: parent
            anchors.margins: popup.inset
            focus: true
            Keys.onEscapePressed: popup.visible = false

            Shortcut {
                sequence: "Ctrl+Tab"
                enabled: popup.visible && !content.item?.prompting
                onActivated: popup.cycleView(1)
            }
            Shortcut {
                sequence: "Ctrl+Shift+Tab"
                enabled: popup.visible && !content.item?.prompting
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
                    sourceComponent: popup.views[popup.view]
                    onLoaded: {
                        viewport.contentY = 0;
                        item.focusInitialControl();
                    }
                }
            }

            Connections {
                target: content.item
                function onThemeRequested() {
                    popup.showView(popup.view === "theme" ? popup.returnView : "theme");
                }
            }
        }
    }

    Component { id: audioView; AudioControls {} }
    Component { id: displayView; DisplayControls { output: popup.screen?.name ?? "" } }
    Component { id: wifiView; WifiControls {} }
    Component { id: bluetoothView; BluetoothControls {} }
    Component { id: themeView; AppearanceControls {} }
}
