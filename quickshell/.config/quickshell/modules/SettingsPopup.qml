import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.services

PanelWindow {
    id: popup
    readonly property var views: [
        { name: "audio", title: "Audio", component: audioView },
        { name: "display", title: "Display", component: displayView },
        { name: "wifi", title: "Wi-Fi", component: wifiView },
        { name: "bluetooth", title: "Bluetooth", component: bluetoothView },
        { name: "theme", title: "Theme", component: themeView }
    ]
    property int viewIndex: 0

    visible: false
    WlrLayershell.namespace: "qs-settings"
    WlrLayershell.layer: WlrLayer.Overlay
    anchors { top: true; right: true }
    margins { top: Theme.barHeight + 8; right: 8 }
    exclusionMode: ExclusionMode.Ignore
    focusable: true
    color: "transparent"
    implicitWidth: Math.min(340, Math.max(1, (screen?.width ?? 356) - 16))
    implicitHeight: panel.implicitHeight + 32

    function toggleFor(targetScreen, viewName) {
        const index = views.findIndex(view => view.name === viewName);
        if (index < 0)
            return;
        if (visible && screen === targetScreen && viewIndex === index) {
            visible = false;
        } else {
            screen = targetScreen;
            viewIndex = index;
            visible = true;
        }
    }

    function cycleView(step) {
        viewIndex = (viewIndex + step + views.length) % views.length;
    }

    HyprlandFocusGrab {
        windows: [popup]
        active: popup.visible
        onCleared: popup.visible = false
    }

    Rectangle {
        anchors.fill: parent
        radius: 10
        color: Theme.bg
        border.width: 1
        border.color: Theme.muted

        FocusScope {
            anchors.fill: parent
            anchors.margins: 16
            Keys.onEscapePressed: popup.visible = false

            Shortcut {
                sequence: "Ctrl+Tab"
                enabled: popup.visible
                onActivated: popup.cycleView(1)
            }

            Shortcut {
                sequence: "Ctrl+Shift+Tab"
                enabled: popup.visible
                onActivated: popup.cycleView(-1)
            }

            ColumnLayout {
                id: panel
                width: parent.width
                spacing: 12

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 4

                    Repeater {
                        model: popup.views

                        Button {
                            id: tab
                            required property int index
                            required property var modelData
                            readonly property bool selected: popup.viewIndex === index

                            Layout.fillWidth: true
                            Layout.preferredWidth: 1
                            focusPolicy: Qt.StrongFocus
                            Accessible.role: Accessible.PageTab
                            Accessible.selected: selected
                            text: modelData.title
                            font.family: Theme.font
                            font.pixelSize: 12
                            horizontalPadding: 4
                            onClicked: popup.viewIndex = index
                            Keys.onReturnPressed: clicked()
                            Keys.onLeftPressed: popup.cycleView(-1)
                            Keys.onRightPressed: popup.cycleView(1)

                            contentItem: Text {
                                text: tab.text
                                font: tab.font
                                color: tab.selected ? Theme.accent : Theme.fg
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }

                            background: Rectangle {
                                implicitHeight: 32
                                radius: 6
                                color: tab.selected || tab.hovered ? Theme.surface : "transparent"
                                border.width: tab.visualFocus ? 1 : 0
                                border.color: Theme.accent
                            }
                        }
                    }
                }

                Loader {
                    id: content
                    Layout.fillWidth: true
                    Layout.preferredHeight: item?.implicitHeight ?? 0
                    active: popup.visible
                    sourceComponent: popup.views[popup.viewIndex].component
                    onLoaded: item.focusInitialControl()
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
