import QtQuick
import QtQuick.Layouts
import qs.services

SettingsPage {
    title: "Theme"
    glyph: "󰔎"
    status: Appearance.light ? "Light mode" : "Dark mode"
    themeAction: "‹ Back"

    function focusInitialControl() {
        const selected = Appearance.light ? lightButton : darkButton;
        selected.forceActiveFocus(Qt.TabFocusReason);
    }

    RowLayout {
        Layout.fillWidth: true
        spacing: 8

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
        color: Theme.yellow
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }
}
