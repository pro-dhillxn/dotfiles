import QtQuick
import QtQuick.Layouts
import qs.services

RowLayout {
    id: section
    required property string title
    property string value: ""
    Layout.fillWidth: true
    spacing: Theme.spacing

    Text {
        Layout.fillWidth: true
        text: section.title.toUpperCase()
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
        font.bold: true
        font.letterSpacing: 1.2
        color: Theme.secondary
        elide: Text.ElideRight
    }

    Text {
        visible: text.length > 0
        text: section.value
        font.family: Theme.font
        font.pixelSize: 10
        font.bold: true
        color: Theme.secondary
    }
}
