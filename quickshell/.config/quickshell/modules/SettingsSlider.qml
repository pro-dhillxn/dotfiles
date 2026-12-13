import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

Slider {
    id: slider
    Layout.fillWidth: true
    implicitHeight: 28
    horizontalPadding: 6
    focusPolicy: Qt.StrongFocus

    background: Rectangle {
        x: 0
        y: 0
        width: slider.width
        height: slider.height
        color: slider.hovered || slider.visualFocus ? Theme.surface : "transparent"
        border.width: slider.visualFocus ? 1 : 0
        border.color: Theme.outline

        Rectangle {
            x: slider.leftPadding + slider.handle.width / 2
            anchors.verticalCenter: parent.verticalCenter
            width: slider.availableWidth - slider.handle.width
            height: 4
            radius: 2
            color: Theme.outline

            Rectangle {
                width: slider.visualPosition * parent.width
                height: parent.height
                radius: parent.radius
                color: Theme.fg
            }
        }
    }

    handle: Rectangle {
        x: slider.leftPadding + slider.visualPosition * (slider.availableWidth - width)
        anchors.verticalCenter: parent.verticalCenter
        implicitWidth: 16
        implicitHeight: 16
        radius: 8
        color: Theme.fg
        border.width: 2
        border.color: Theme.bg
    }
}
