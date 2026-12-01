import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.services

ColumnLayout {
    id: controls
    spacing: 10

    function focusInitialControl() {
        if (volumeSlider.enabled)
            volumeSlider.forceActiveFocus(Qt.TabFocusReason);
        else if (outputs.count > 0)
            outputs.forceActiveFocus(Qt.TabFocusReason);
        else
            controls.forceActiveFocus(Qt.TabFocusReason);
    }

    RowLayout {
        Layout.fillWidth: true
        visible: Audio.sink !== null
        spacing: 8

        Button {
            id: muteButton
            text: Audio.muted ? "Unmute" : "Mute"
            enabled: Audio.ready
            focusPolicy: Qt.StrongFocus
            onClicked: Audio.toggleMute()
            Keys.onReturnPressed: Audio.toggleMute()
            Keys.onEnterPressed: Audio.toggleMute()
            font.family: Theme.font
            font.pixelSize: 12

            contentItem: Text {
                text: muteButton.text
                font: muteButton.font
                color: muteButton.enabled ? Theme.fg : Theme.muted
                horizontalAlignment: Text.AlignHCenter
                verticalAlignment: Text.AlignVCenter
            }

            background: Rectangle {
                implicitWidth: 64
                implicitHeight: 30
                radius: 6
                color: muteButton.down || muteButton.hovered ? Theme.selection : Theme.surface
                border.width: muteButton.visualFocus ? 1 : 0
                border.color: Theme.accent
            }
        }

        Slider {
            id: volumeSlider
            Layout.fillWidth: true
            enabled: Audio.ready
            focusPolicy: Qt.StrongFocus
            Accessible.name: "Output volume"
            from: 0
            to: 1
            stepSize: 0.01
            value: Audio.volume
            onMoved: Audio.setVolume(value)

            background: Rectangle {
                x: volumeSlider.leftPadding
                y: volumeSlider.topPadding + (volumeSlider.availableHeight - height) / 2
                width: volumeSlider.availableWidth
                height: 4
                radius: 2
                color: Theme.muted

                Rectangle {
                    width: volumeSlider.visualPosition * parent.width
                    height: parent.height
                    radius: parent.radius
                    color: Theme.accent
                }
            }

            handle: Rectangle {
                x: volumeSlider.leftPadding + volumeSlider.visualPosition * (volumeSlider.availableWidth - width)
                y: volumeSlider.topPadding + (volumeSlider.availableHeight - height) / 2
                implicitWidth: 14
                implicitHeight: 14
                radius: 7
                color: volumeSlider.pressed || volumeSlider.visualFocus ? Theme.fg : Theme.accent
                border.width: volumeSlider.visualFocus ? 2 : 0
                border.color: Theme.accent
            }
        }

        Text {
            text: Math.round(Audio.volume * 100) + "%"
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: 12
        }
    }

    Text {
        visible: outputs.count > 0
        text: "Output"
        color: Theme.accent
        font.family: Theme.font
        font.pixelSize: 12
    }

    ListView {
        id: outputs
        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(contentHeight, 180)
        visible: count > 0
        clip: true
        spacing: 3
        activeFocusOnTab: true
        keyNavigationEnabled: true
        Accessible.name: "Audio outputs"
        model: Audio.outputNodes()

        onActiveFocusChanged: {
            if (activeFocus && count > 0) {
                currentIndex = Math.max(0, model.findIndex(output => output.id === Audio.sink?.id));
                positionViewAtIndex(currentIndex, ListView.Contain);
            }
        }

        function activateCurrent() {
            Audio.selectOutput(model[currentIndex]);
        }

        Keys.onReturnPressed: activateCurrent()
        Keys.onEnterPressed: activateCurrent()
        Keys.onSpacePressed: activateCurrent()
        Keys.onPressed: event => {
            if (event.modifiers === Qt.NoModifier && event.key === Qt.Key_J) {
                incrementCurrentIndex();
                event.accepted = true;
            } else if (event.modifiers === Qt.NoModifier && event.key === Qt.Key_K) {
                decrementCurrentIndex();
                event.accepted = true;
            }
        }

        delegate: Button {
            id: outputButton
            required property var modelData
            required property int index
            readonly property bool current: modelData.id === Audio.sink?.id

            width: ListView.view.width
            height: 32
            text: modelData.description || modelData.nickname || modelData.name
            focusPolicy: Qt.NoFocus
            onClicked: {
                outputs.currentIndex = index;
                Audio.selectOutput(modelData);
            }
            font.family: Theme.font
            font.pixelSize: 12

            contentItem: Text {
                text: (outputButton.current ? "✓  " : "") + outputButton.text
                textFormat: Text.PlainText
                elide: Text.ElideRight
                font: outputButton.font
                color: outputButton.current ? Theme.accent : Theme.fg
                verticalAlignment: Text.AlignVCenter
            }

            background: Rectangle {
                radius: 6
                color: outputButton.hovered || outputButton.down || outputButton.current ? Theme.surface : "transparent"
                border.width: outputs.activeFocus && outputButton.ListView.isCurrentItem ? 1 : 0
                border.color: Theme.accent
            }
        }
    }

    Text {
        visible: outputs.count === 0
        text: "No audio outputs available"
        color: Theme.fg
        font.family: Theme.font
        font.pixelSize: 12
    }
}
