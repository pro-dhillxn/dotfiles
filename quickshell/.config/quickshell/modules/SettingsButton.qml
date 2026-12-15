import QtQuick
import QtQuick.Controls
import qs.services

Button {
    id: button
    property bool selected: false

    focusPolicy: Qt.StrongFocus
    font.family: Theme.font
    font.pixelSize: Theme.fontSize
    horizontalPadding: flat ? 6 : 10
    verticalPadding: 6
    Keys.onReturnPressed: clicked()
    Keys.onEnterPressed: clicked()

    contentItem: Text {
        text: button.text
        font: button.font
        color: !button.enabled || (button.flat && !button.hovered && !button.visualFocus)
            ? Theme.secondary : Theme.fg
        opacity: button.enabled ? 1 : 0.5
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
    }

    background: Rectangle {
        implicitHeight: 28
        radius: Theme.radius
        color: button.selected || button.down ? Theme.selection
            : button.hovered || button.visualFocus || !button.flat ? Theme.surface : "transparent"
        border.width: button.flat && !button.visualFocus && !button.hovered ? 0 : 1
        border.color: button.visualFocus ? Theme.accent : Theme.outline
        Behavior on color { ColorAnimation { duration: Theme.animationDuration } }
    }
}
