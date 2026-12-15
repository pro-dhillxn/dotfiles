import QtQuick
import QtQuick.Layouts
import qs.services

SettingsPage {
    title: "Theme"
    glyph: "󰔎"
    status: Theme.current.name + (Appearance.light ? " · Light" : " · Dark")
    themeAction: "‹ Back"

    function focusInitialControl() {
        const selected = Appearance.light ? lightButton : darkButton;
        selected.forceActiveFocus(Qt.TabFocusReason);
    }

    GridLayout {
        Layout.fillWidth: true
        columns: 2
        columnSpacing: Theme.spacing
        rowSpacing: Theme.spacing

        Repeater {
            model: Theme.themes
            SettingsButton {
                required property var modelData
                Layout.fillWidth: true
                text: modelData.name
                selected: Theme.current.id === modelData.id
                Accessible.selected: selected
                onClicked: Theme.select(modelData.id)
            }
        }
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
            Keys.onRightPressed: darkButton.forceActiveFocus(Qt.TabFocusReason)
        }

        SettingsButton {
            id: darkButton
            Layout.fillWidth: true
            text: "󰖔  Dark"
            selected: !Appearance.light
            Accessible.selected: selected
            onClicked: Appearance.setLight(false)
            Keys.onLeftPressed: lightButton.forceActiveFocus(Qt.TabFocusReason)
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
}
