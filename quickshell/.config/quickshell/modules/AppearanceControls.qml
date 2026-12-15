import QtQuick
import QtQuick.Layouts
import qs.services

ColumnLayout {
    spacing: Theme.spacing
    function focusInitialControl() {
        const selected = Appearance.light ? lightButton : darkButton;
        selected.forceActiveFocus(Qt.TabFocusReason);
    }

    RowLayout {
        Layout.fillWidth: true
        spacing: Theme.spacing
        SettingsButton {
            id: lightButton
            Layout.fillWidth: true
            text: "󰃠  Light"
            selected: Appearance.light
            Accessible.selected: selected
            onClicked: Appearance.setLight(true)
            KeyNavigation.right: darkButton
            KeyNavigation.down: themes.itemAt(0)
        }
        SettingsButton {
            id: darkButton
            Layout.fillWidth: true
            text: "󰖔  Dark"
            selected: !Appearance.light
            Accessible.selected: selected
            onClicked: Appearance.setLight(false)
            KeyNavigation.down: themes.itemAt(0)
        }
    }

    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: Appearance.error
        wrapMode: Text.WordWrap
        color: Theme.error
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }
    Text {
        Layout.topMargin: 4
        text: "THEME"
        font.family: Theme.font
        font.pixelSize: Theme.fontSize - 2
        font.letterSpacing: 1.2
        color: Theme.secondary
    }
    Repeater {
        id: themes
        model: Theme.themes
        SettingsButton {
            id: option
            required property var modelData
            required property int index
            readonly property var colors: Appearance.light ? modelData.light : modelData.dark
            Layout.fillWidth: true
            flat: true
            text: modelData.name
            selected: Theme.current.id === modelData.id
            Accessible.selected: selected
            onClicked: Theme.select(modelData.id)
            KeyNavigation.up: index ? themes.itemAt(index - 1) : Appearance.light ? lightButton : darkButton
            KeyNavigation.down: themes.itemAt(index + 1)
            contentItem: RowLayout {
                spacing: Theme.spacing
                Row {
                    spacing: 3
                    Repeater {
                        model: [option.colors.accent, option.colors.info, option.colors.warning, option.colors.success]
                        Rectangle {
                            required property color modelData
                            width: 10
                            height: 10
                            radius: Math.min(Theme.radius, 3)
                            color: modelData
                        }
                    }
                }
                Text {
                    Layout.fillWidth: true
                    text: option.text
                    font: option.font
                    color: Theme.fg
                }
                Text {
                    text: option.selected ? "✓" : ""
                    font: option.font
                    color: Theme.accent
                }
            }
        }
    }
}
