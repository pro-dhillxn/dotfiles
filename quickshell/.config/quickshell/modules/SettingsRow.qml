import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

Button {
    id: row
    required property int index
    required property bool selected
    property string detail: ""
    readonly property SettingsList list: ListView.view
    readonly property bool cursor: ListView.isCurrentItem && list.activeFocus

    width: list.width
    height: 32
    horizontalPadding: 8
    focusPolicy: Qt.NoFocus
    Accessible.selected: selected
    Accessible.description: detail
    onClicked: {
        list.currentIndex = index;
        list.activateCurrent();
    }

    contentItem: RowLayout {
        spacing: Theme.spacing
        Text {
            Layout.preferredWidth: 12
            text: row.selected ? "✓" : ""
            font.family: Theme.font
            font.pixelSize: Theme.fontSize
            color: Theme.fg
        }
        Text {
            Layout.fillWidth: true
            text: row.text
            textFormat: Text.PlainText
            elide: Text.ElideRight
            font.family: Theme.font
            font.pixelSize: Theme.fontSize
            color: Theme.fg
        }
        Text {
            visible: text.length > 0
            text: row.detail
            textFormat: Text.PlainText
            font.family: Theme.font
            font.pixelSize: 11
            color: Theme.secondary
        }
    }

    background: Rectangle {
        color: row.down || row.selected ? Theme.selection
            : row.hovered || row.cursor ? Theme.surface : "transparent"
        radius: Theme.radius
        border.width: row.cursor || row.hovered ? 1 : 0
        border.color: Theme.outline
    }
}
