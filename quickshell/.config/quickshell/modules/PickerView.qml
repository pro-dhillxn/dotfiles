pragma ComponentBehavior: Bound
import Quickshell
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

ColumnLayout {
    id: picker
    required property string placeholder
    required property string emptyMessage
    required property var results
    required property var titleFor
    property string statusMessage: ""
    property var subtitleFor: () => ""
    property var iconFor: () => ""
    property var removeEntry: null
    property bool wrapNavigation: false
    property int titleSize: 16
    property int iconWidth: 28
    property int iconHeight: 28
    property bool cacheIcons: true
    property alias actions: buttons.data
    property Component preview
    readonly property var selectedEntry: list.model.values[list.currentIndex] ?? null
    readonly property string query: search.text.trim().toLowerCase()

    signal chosen(var entry)
    signal dismissed()

    function focusSearch() {
        search.forceActiveFocus();
        Qt.callLater(list.resetSelection);
    }

    function removeSelection() {
        if (!removeEntry || !selectedEntry)
            return;
        const index = list.currentIndex;
        removeEntry(selectedEntry);
        Qt.callLater(list.selectAfterRemoval, index);
    }

    spacing: 6

    RowLayout {
        Layout.fillWidth: true
        Layout.preferredHeight: 34
        spacing: 4

        TextField {
            id: search
            Layout.fillWidth: true
            Layout.minimumWidth: 0
            background: null
            padding: 0
            color: Theme.fg
            placeholderText: picker.placeholder
            placeholderTextColor: Theme.secondary
            selectionColor: Theme.selection
            selectedTextColor: Theme.fg
            font.family: Theme.font
            font.pixelSize: 16
            Accessible.name: picker.placeholder

            // Let the results update before resetting the selection.
            onTextChanged: Qt.callLater(list.resetSelection)
            Keys.priority: Keys.BeforeItem
            Keys.onUpPressed: list.moveSelection(-1)
            Keys.onDownPressed: list.moveSelection(1)
            Keys.onReturnPressed: list.chooseSelection()
            Keys.onEnterPressed: list.chooseSelection()
            Keys.onEscapePressed: picker.dismissed()
            Keys.onPressed: event => {
                if (picker.wrapNavigation && !text.length && event.key === Qt.Key_K
                        && event.modifiers === Qt.NoModifier) {
                    event.accepted = true;
                    list.moveSelection(-1);
                } else if (event.key === Qt.Key_Delete && event.modifiers === Qt.ShiftModifier
                        && picker.removeEntry && selectionStart === selectionEnd) {
                    event.accepted = true;
                    if (!event.isAutoRepeat)
                        picker.removeSelection();
                }
            }
        }

        RowLayout {
            id: buttons
            spacing: 4
        }
    }

    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: picker.statusMessage
        textFormat: Text.PlainText
        wrapMode: Text.WordWrap
        color: Theme.warning
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }

    Item {
        Layout.fillWidth: true
        Layout.fillHeight: true

        ListView {
            id: list
            width: previewLoader.active ? Math.floor(parent.width / 2) - 18 : parent.width
            height: parent.height
            spacing: 3
            clip: true
            keyNavigationEnabled: false
            boundsBehavior: Flickable.StopAtBounds

            function resetSelection() {
                currentIndex = count > 0 ? 0 : -1;
                positionViewAtBeginning();
            }

            function moveSelection(step) {
                if (count === 0)
                    return;
                currentIndex = picker.wrapNavigation ? (currentIndex + step + count) % count
                    : Math.max(0, Math.min(currentIndex + step, count - 1));
                positionViewAtIndex(currentIndex, ListView.Contain);
            }

            function chooseSelection() {
                const entry = model.values[Math.max(0, currentIndex)];
                if (entry !== undefined)
                    picker.chosen(entry);
            }

            function selectAfterRemoval(index) {
                currentIndex = Math.min(index, count - 1);
                if (currentIndex >= 0)
                    positionViewAtIndex(currentIndex, ListView.Contain);
            }

            model: ScriptModel { values: picker.results }
            delegate: Rectangle {
                id: row
                required property var modelData
                required property int index
                readonly property bool selected: ListView.isCurrentItem

                width: list.width
                height: 50
                color: selected ? Theme.surface : "transparent"
                radius: Theme.radius
                border.width: selected ? 1 : 0
                border.color: Theme.outline
                Accessible.role: Accessible.ListItem
                Accessible.name: title.text
                Accessible.selected: selected
                Accessible.onPressAction: picker.chosen(modelData)

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 12
                    anchors.rightMargin: 12
                    spacing: 12

                    Image {
                        Layout.preferredWidth: picker.iconWidth
                        Layout.preferredHeight: picker.iconHeight
                        sourceSize.width: picker.iconWidth * 2
                        sourceSize.height: picker.iconHeight * 2
                        cache: picker.cacheIcons
                        fillMode: Image.PreserveAspectFit
                        asynchronous: true
                        source: picker.iconFor(row.modelData)
                        visible: source.toString().length > 0
                    }

                    ColumnLayout {
                        Layout.fillWidth: true
                        Layout.minimumWidth: 0
                        spacing: 2

                        Text {
                            id: title
                            Layout.fillWidth: true
                            elide: Text.ElideRight
                            text: picker.titleFor(row.modelData)
                            textFormat: Text.PlainText
                            color: row.selected ? Theme.accent : Theme.fg
                            font.family: Theme.font
                            font.pixelSize: picker.titleSize
                        }

                        Text {
                            Layout.fillWidth: true
                            visible: text.length > 0 && text !== title.text
                            elide: Text.ElideRight
                            text: picker.subtitleFor(row.modelData) || ""
                            textFormat: Text.PlainText
                            color: Theme.secondary
                            font.family: Theme.font
                            font.pixelSize: 11
                        }
                    }
                }

                MouseArea {
                    anchors.fill: parent
                    hoverEnabled: true
                    cursorShape: Qt.PointingHandCursor
                    onPositionChanged: list.currentIndex = row.index
                    onClicked: picker.chosen(row.modelData)
                }
            }
        }

        Rectangle {
            visible: previewLoader.active
            anchors.horizontalCenter: parent.horizontalCenter
            width: 1
            height: parent.height
            color: Theme.outline
        }

        Loader {
            id: previewLoader
            anchors.right: parent.right
            width: list.width
            height: parent.height
            active: picker.preview !== null && parent.width >= 600 && list.count > 0
            sourceComponent: picker.preview
        }

        Text {
            anchors.centerIn: parent
            visible: list.count === 0
            text: picker.emptyMessage
            color: Theme.secondary
            font.family: Theme.font
            font.pixelSize: 14
        }
    }
}
