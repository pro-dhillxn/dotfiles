import QtQuick
import qs.services

MouseArea {
    id: button
    required property string text
    required property string description
    required property BarTooltip tooltip
    property string menu: ""
    property string hint: description
    property bool dimmed: false
    property bool icon: true
    property int horizontalPadding: 8
    signal activated()
    signal secondaryActivated()

    implicitWidth: icon ? Theme.barIconSlot : Math.max(20, label.implicitWidth + 2 * horizontalPadding)
    implicitHeight: Theme.barHeight
    hoverEnabled: true
    cursorShape: Qt.PointingHandCursor
    Accessible.role: Accessible.Button
    Accessible.name: description
    Accessible.onPressAction: activated()
    onEntered: tooltip.request(button)
    onExited: tooltip.dismiss(button)
    onPressed: tooltip.dismiss(button)
    onClicked: mouse => {
        if (mouse.button === Qt.RightButton)
            secondaryActivated();
        else
            activated();
    }

    Text {
        id: label
        anchors.centerIn: parent
        text: button.text
        textFormat: Text.PlainText
        font.family: Theme.font
        font.pixelSize: button.icon ? Theme.barIconSize : Theme.fontSize
        color: button.containsMouse ? Theme.accent : Theme.fg
        opacity: button.dimmed && !button.containsMouse ? 0.5 : 1
        Behavior on color { ColorAnimation { duration: 110 } }
    }
}
