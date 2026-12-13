import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

TextField {
    id: field
    Layout.fillWidth: true
    echoMode: TextInput.Password
    inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
    font.family: Theme.font
    font.pixelSize: Theme.fontSize
    padding: 8
    color: Theme.fg
    placeholderTextColor: Theme.secondary
    selectionColor: Theme.accent
    selectedTextColor: Theme.bg
    background: Rectangle {
        color: Theme.surface
        border.color: field.activeFocus ? Theme.accent : Theme.outline
    }
}
