// Quickshell — top bar (one per monitor).
// Core set: workspaces, active window title, clock, volume.
// (Battery was in scope but this box has no battery / UPower, so it's omitted.)
import Quickshell
import Quickshell.Bluetooth
import QtQuick
import Quickshell.Hyprland
import QtQuick.Layouts
import qs.services

Variants {
    id: bar
    signal audioRequested(var screen)
    signal wifiRequested(var screen)
    signal bluetoothRequested(var screen)
    signal displayRequested(var screen)
    signal calendarRequested(var screen)

    model: Quickshell.screens
    PanelWindow {
        required property var modelData
        screen: modelData
        anchors {
            top: true
            left: true
            right: true
        }
        implicitHeight: Theme.barHeight
        color: "transparent"

        Rectangle {
            anchors.fill: parent
            color: Theme.bgTranslucent
        }

        // --- Left: workspaces + title ---
        RowLayout {
            anchors.left: parent.left
            anchors.leftMargin: 8
            anchors.right: clockLabel.left
            anchors.rightMargin: 50
            anchors.verticalCenter: parent.verticalCenter
            spacing: 12
            clip: true

            Repeater {
                model: Hyprland.workspaces.values
                Rectangle {
                    required property var modelData
                    visible: !String(modelData.name).startsWith("special")
                    implicitWidth: 26
                    implicitHeight: 20
                    radius: 5
                    Layout.alignment: Qt.AlignVCenter
                    color: modelData.focused ? Theme.accent : modelData.active ? Theme.activeWorkspace : "transparent"
                    Text {
                        anchors.centerIn: parent
                        text: modelData.name
                        color: modelData.focused ? Theme.bg : Theme.fg
                        font.family: Theme.barFont
                        font.pixelSize: Theme.fontSize
                        font.bold: true
                    }
                    MouseArea {
                        anchors.fill: parent
                        onClicked: Hypr.focusWorkspace(modelData.name)
                    }
                }
            }

            Text {
                Layout.fillWidth: true
                Layout.minimumWidth: 0
                Layout.alignment: Qt.AlignVCenter
                elide: Text.ElideRight
                text: Hyprland.activeToplevel?.title ?? ""
                color: Theme.fg
                font.family: Theme.barFont
                font.pixelSize: Theme.fontSize
            }
        }

        // --- Center: clock ---
        Text {
            id: clockLabel
            anchors.horizontalCenter: parent.horizontalCenter
            anchors.verticalCenter: parent.verticalCenter
            text: Clock.time
            color: clockHitArea.containsMouse ? Theme.fg : Theme.accent
            font.family: Theme.barFont
            font.pixelSize: Theme.fontSize
            font.weight: Font.DemiBold
        }

        MouseArea {
            id: clockHitArea
            anchors.left: clockLabel.left
            anchors.leftMargin: -8
            anchors.right: clockLabel.right
            anchors.rightMargin: -8
            anchors.top: parent.top
            anchors.bottom: parent.bottom
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            Accessible.role: Accessible.Button
            Accessible.name: "Calendar"
            onClicked: bar.calendarRequested(modelData)
        }

        // --- Right: volume ---
        RowLayout {
            id: volRow
            anchors.right: parent.right
            anchors.rightMargin: 8
            anchors.verticalCenter: parent.verticalCenter
            spacing: 3
            property real _vol: Audio.volume
            property bool _mute: Audio.muted
            Text {
                text: (volRow._mute || volRow._vol <= 0) ? "\uf06c" : (volRow._vol < 0.5 ? "\uf027" : "\uf028")
                color: audioHitArea.containsMouse ? Theme.accent : Theme.fg
                font.family: Theme.font
                font.pixelSize: Theme.fontSize
            }
            Text {
                text: Math.round(volRow._vol * 100) + "%"
                color: audioHitArea.containsMouse ? Theme.accent : Theme.fg
                font.family: Theme.barFont
                font.pixelSize: Theme.fontSize
            }
        }

        MouseArea {
            id: audioHitArea
            anchors.left: volRow.left
            anchors.leftMargin: -8
            anchors.right: parent.right
            anchors.top: parent.top
            anchors.bottom: parent.bottom
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            onClicked: bar.audioRequested(modelData)
        }

        MouseArea {
            id: wifiHitArea
            anchors.right: audioHitArea.left
            anchors.top: parent.top
            anchors.bottom: parent.bottom
            width: 32
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            Accessible.role: Accessible.Button
            Accessible.name: "Wi-Fi settings"
            onClicked: bar.wifiRequested(modelData)

            Text {
                anchors.centerIn: parent
                text: "\uf1eb"
                color: wifiHitArea.containsMouse ? Theme.accent : Wifi.connected ? Theme.fg : Theme.muted
                font.family: Theme.font
                font.pixelSize: Theme.fontSize
            }
        }

        MouseArea {
            id: bluetoothHitArea
            anchors.right: wifiHitArea.left
            anchors.top: parent.top
            anchors.bottom: parent.bottom
            width: 32
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            Accessible.role: Accessible.Button
            Accessible.name: "Bluetooth settings"
            onClicked: bar.bluetoothRequested(modelData)

            Text {
                anchors.centerIn: parent
                text: "\uf293"
                color: bluetoothHitArea.containsMouse ? Theme.accent
                    : Bluetooth.defaultAdapter?.enabled ? Theme.fg : Theme.muted
                font.family: Theme.font
                font.pixelSize: Theme.fontSize
            }
        }

        MouseArea {
            id: displayHitArea
            anchors.right: bluetoothHitArea.left
            anchors.top: parent.top
            anchors.bottom: parent.bottom
            width: 32
            hoverEnabled: true
            cursorShape: Qt.PointingHandCursor
            Accessible.role: Accessible.Button
            Accessible.name: "Display brightness"
            onClicked: bar.displayRequested(modelData)

            Text {
                anchors.centerIn: parent
                text: "\uf185"
                color: displayHitArea.containsMouse ? Theme.accent : Theme.fg
                font.family: Theme.font
                font.pixelSize: Theme.fontSize
            }
        }
    }
}
