import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.services

PanelWindow {
    id: popup
    enum View { AudioView, WifiView }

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

    function toggleFor(targetScreen, view) {
        if (visible && screen === targetScreen && tabs.currentIndex === view) {
            visible = false;
        } else {
            screen = targetScreen;
            tabs.setCurrentIndex(view);
            visible = true;
        }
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
                sequences: ["Ctrl+Tab", "Ctrl+Shift+Tab"]
                enabled: popup.visible
                onActivated: tabs.setCurrentIndex((tabs.currentIndex + 1) % tabs.count)
            }

            ColumnLayout {
                id: panel
                width: parent.width
                spacing: 12

                TabBar {
                    id: tabs
                    Layout.fillWidth: true
                    spacing: 4
                    background: Item {}

                    Repeater {
                        model: ["Audio", "Wi-Fi"]

                        TabButton {
                            id: tab
                            required property string modelData
                            text: modelData
                            font.family: Theme.font
                            font.pixelSize: 13

                            contentItem: Text {
                                text: tab.text
                                font: tab.font
                                color: tab.checked ? Theme.accent : Theme.fg
                                horizontalAlignment: Text.AlignHCenter
                                verticalAlignment: Text.AlignVCenter
                            }

                            background: Rectangle {
                                implicitHeight: 32
                                radius: 6
                                color: tab.checked || tab.hovered ? "#24283b" : "transparent"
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
                    sourceComponent: tabs.currentIndex === SettingsPopup.AudioView ? audioView : wifiView
                    onLoaded: item.focusInitialControl()
                }
            }
        }
    }

    Component { id: audioView; AudioControls {} }
    Component { id: wifiView; WifiControls {} }
}
