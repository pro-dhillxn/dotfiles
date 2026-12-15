import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

// Each page appends its controls below this shared header and divider.
ColumnLayout {
    id: page
    required property string glyph
    required property string title
    required property string status
    property string themeAction: ""
    property bool prompting: false
    property alias power: powerSwitch
    property bool switchedOn: false
    signal powerRequested()
    signal themeRequested()

    spacing: Theme.spacing

    RowLayout {
        Layout.fillWidth: true
        Layout.bottomMargin: 6
        spacing: 12

        Text {
            Layout.preferredWidth: 28
            horizontalAlignment: Text.AlignHCenter
            text: page.glyph
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: 24
            opacity: powerSwitch.visible && !page.switchedOn ? 0.5 : 1
        }

        ColumnLayout {
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            spacing: 2

            Text {
                Layout.fillWidth: true
                text: page.title
                color: Theme.fg
                font.family: Theme.font
                font.pixelSize: Theme.fontSize + 2
                font.bold: true
                elide: Text.ElideRight
            }
            Text {
                Layout.fillWidth: true
                text: page.status.toUpperCase()
                textFormat: Text.PlainText
                elide: Text.ElideRight
                color: Theme.secondary
                font.family: Theme.font
                font.pixelSize: Theme.fontSize - 2
                font.bold: true
                font.letterSpacing: 1.2
            }
        }

        SettingsButton {
            visible: page.themeAction.length > 0
            text: page.themeAction
            flat: true
            onClicked: page.themeRequested()
        }

        // State comes from the device, not the last click (power changes can fail).
        AbstractButton {
            id: powerSwitch
            visible: false
            implicitWidth: 38
            implicitHeight: 28
            focusPolicy: Qt.StrongFocus
            Accessible.role: Accessible.CheckBox
            Accessible.name: page.title
            Accessible.checked: page.switchedOn
            opacity: enabled ? 1 : 0.45
            onClicked: page.powerRequested()
            Keys.onReturnPressed: page.powerRequested()
            Keys.onEnterPressed: page.powerRequested()

            Rectangle {
                anchors.centerIn: parent
                width: 34
                height: 18
                radius: 9
                color: page.switchedOn ? Theme.fg : Theme.surface
                border.color: powerSwitch.hovered ? Theme.accent : Theme.secondary
                border.width: page.switchedOn && !powerSwitch.hovered ? 0 : 1

                Rectangle {
                    x: page.switchedOn ? parent.width - width - 3 : 3
                    anchors.verticalCenter: parent.verticalCenter
                    width: 12
                    height: 12
                    radius: 6
                    color: page.switchedOn ? Theme.bg : Theme.fg
                    Behavior on x { NumberAnimation { duration: 120; easing.type: Easing.OutCubic } }
                }
            }

            background: Rectangle {
                color: "transparent"
                border.width: powerSwitch.visualFocus ? 1 : 0
                border.color: Theme.accent
            }
        }
    }

    Rectangle {
        Layout.fillWidth: true
        Layout.bottomMargin: 6
        implicitHeight: 1
        color: Theme.fg
        opacity: 0.2
    }
}
