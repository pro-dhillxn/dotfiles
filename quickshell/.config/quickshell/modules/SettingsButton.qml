import QtQuick
import QtQuick.Controls
import qs.services

Button {
    id: button
    property bool selected: false

    focusPolicy: Qt.StrongFocus
    font.family: Theme.font
    font.pixelSize: 12
    horizontalPadding: 12
    verticalPadding: 7
    Keys.onReturnPressed: clicked()
    Keys.onEnterPressed: clicked()

    contentItem: Text {
        text: button.text
        font: button.font
        color: !button.enabled ? Theme.muted : button.selected ? Theme.accent : Theme.fg
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
    }

    background: Rectangle {
        radius: 6
        color: button.selected || (button.enabled && (button.down || button.hovered))
            ? Theme.selection : Theme.surface
        border.width: button.visualFocus ? 1 : 0
        border.color: Theme.accent
    }
}
