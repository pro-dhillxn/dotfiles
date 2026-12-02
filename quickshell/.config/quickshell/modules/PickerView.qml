import Quickshell
import QtQuick
import QtQuick.Controls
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
    property int iconWidth: 24
    property int iconHeight: 24
    property bool cacheIcons: true
    property alias actions: buttons.data
    readonly property string query: tf.text.trim().toLowerCase()

    signal chosen(var entry)
    signal dismissed()

    function focusSearch() {
        tf.forceActiveFocus();
        Qt.callLater(list.resetSelection);
    }

    spacing: 10

    // --- Search field ---
    Rectangle {
        Layout.fillWidth: true
        Layout.preferredHeight: 42
        radius: 8
        color: Theme.surface
        border.width: 1
        border.color: tf.activeFocus ? Theme.accent : Theme.muted

        RowLayout {
            anchors.fill: parent
            anchors.leftMargin: 10
            anchors.rightMargin: 10
            spacing: 6

            Text {
                text: "\uf002"
                color: Theme.muted
                font.family: Theme.font
                font.pixelSize: 14
            }

            TextField {
                id: tf
                Layout.fillWidth: true
                background: null
                color: Theme.fg
                placeholderText: picker.placeholder
                placeholderTextColor: Theme.muted
                font.family: Theme.font
                font.pixelSize: 14

                // Let the results update before resetting the selection.
                onTextChanged: Qt.callLater(list.resetSelection)

                Keys.priority: Keys.BeforeItem
                Keys.onUpPressed: list.moveSelection(-1)
                Keys.onDownPressed: list.moveSelection(1)
                Keys.onReturnPressed: list.chooseSelection()
                Keys.onEnterPressed: list.chooseSelection()
                Keys.onEscapePressed: picker.dismissed()
                Keys.onPressed: event => {
                    if (event.key === Qt.Key_Delete && event.modifiers === Qt.ShiftModifier
                            && picker.removeEntry && tf.selectionStart === tf.selectionEnd) {
                        event.accepted = true;
                        if (!event.isAutoRepeat)
                            list.removeSelection();
                    }
                }
            }

            RowLayout {
                id: buttons
                spacing: 4
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: picker.statusMessage
        color: Theme.yellow
        font.family: Theme.font
        font.pixelSize: 13
    }

    // --- Results ---
    Rectangle {
        Layout.fillWidth: true
        Layout.fillHeight: true
        radius: 8
        color: "transparent"
        border.width: 1
        border.color: Theme.muted
        clip: true

        ListView {
            id: list
            anchors.fill: parent
            anchors.margins: 4
            spacing: 2
            clip: true
            keyNavigationEnabled: false

            function resetSelection() {
                currentIndex = count > 0 ? 0 : -1;
                positionViewAtBeginning();
            }

            function moveSelection(step) {
                if (count === 0)
                    return;
                currentIndex = Math.max(0, Math.min(currentIndex + step, count - 1));
                positionViewAtIndex(currentIndex, ListView.Contain);
            }

            function chooseSelection() {
                const entry = model.values[Math.max(0, currentIndex)];
                if (entry !== undefined)
                    picker.chosen(entry);
            }

            function removeSelection() {
                const index = currentIndex;
                const entry = model.values[index];
                if (entry === undefined)
                    return;

                picker.removeEntry(entry);
                Qt.callLater(list.selectAfterRemoval, index);
            }

            function selectAfterRemoval(index) {
                currentIndex = Math.min(index, count - 1);
                if (currentIndex >= 0)
                    positionViewAtIndex(currentIndex, ListView.Contain);
            }

            model: ScriptModel {
                values: picker.results
            }
            delegate: Item {
                id: row
                required property var modelData
                required property int index

                width: list.width
                height: 40

                Rectangle {
                    anchors.fill: parent
                    visible: row.ListView.isCurrentItem
                    color: Theme.selection
                    radius: 6
                }

                RowLayout {
                    anchors.fill: parent
                    anchors.leftMargin: 10
                    anchors.rightMargin: 10
                    spacing: 12

                    Image {
                        Layout.preferredWidth: picker.iconWidth
                        Layout.preferredHeight: picker.iconHeight
                        Layout.alignment: Qt.AlignVCenter
                        sourceSize.width: picker.iconWidth * 2
                        sourceSize.height: picker.iconHeight * 2
                        cache: picker.cacheIcons
                        fillMode: Image.PreserveAspectFit
                        asynchronous: true
                        smooth: true
                        source: picker.iconFor(row.modelData)
                        visible: source.toString().length > 0
                    }

                    Text {
                        Layout.fillWidth: true
                        elide: Text.ElideRight
                        text: picker.titleFor(row.modelData)
                        textFormat: Text.PlainText
                        color: Theme.fg
                        font.family: Theme.font
                        font.pixelSize: 13
                    }

                    Text {
                        visible: text.length > 0
                        Layout.maximumWidth: 150
                        elide: Text.ElideRight
                        text: picker.subtitleFor(row.modelData)
                        textFormat: Text.PlainText
                        color: Theme.muted
                        font.family: Theme.font
                        font.pixelSize: 11
                    }
                }

                MouseArea {
                    anchors.fill: parent
                    hoverEnabled: true
                    onPositionChanged: list.currentIndex = row.index
                    onClicked: picker.chosen(row.modelData)
                }
            }
        }

        Text {
            anchors.centerIn: parent
            visible: list.count === 0
            text: picker.emptyMessage
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: 13
        }
    }
}
