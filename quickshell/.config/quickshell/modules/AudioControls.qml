import QtQuick
import qs.services

SettingsPage {
    id: controls
    title: "Audio"
    glyph: Audio.muted || Audio.volume <= 0 ? "󰖁" : Audio.volume < 0.5 ? "󰖀" : "󰕾"
    status: !Audio.ready ? "Unavailable" : Audio.muted ? "Muted"
        : Audio.volume <= 0 ? "Silent" : Audio.volume < 0.33 ? "Low volume"
        : Audio.volume < 0.67 ? "Medium volume" : "High volume"
    power.visible: Audio.sink !== null
    power.enabled: Audio.ready
    switchedOn: !Audio.muted
    onPowerRequested: Audio.toggleMute()

    function focusInitialControl() {
        if (volumeSlider.enabled)
            volumeSlider.forceActiveFocus(Qt.TabFocusReason);
        else if (outputs.count > 0)
            outputs.forceActiveFocus(Qt.TabFocusReason);
        else
            controls.forceActiveFocus(Qt.TabFocusReason);
    }

    SettingsSection {
        title: "Output"
        value: Audio.ready ? Math.round(Audio.volume * 100) + "%" : ""
    }

    SettingsSlider {
        id: volumeSlider
        visible: Audio.sink !== null
        enabled: Audio.ready
        opacity: Audio.muted ? 0.5 : 1
        Accessible.name: "Output volume"
        from: 0
        to: 1
        stepSize: 0.01
        value: Audio.volume
        onMoved: Audio.setVolume(value)
    }

    SettingsList {
        id: outputs
        visible: count > 0
        Accessible.name: "Audio outputs"
        model: Audio.outputNodes()
        onChosen: index => Audio.selectOutput(model[index])

        onActiveFocusChanged: {
            if (activeFocus && count > 0) {
                currentIndex = Math.max(0, model.findIndex(output => output.id === Audio.sink?.id));
                positionViewAtIndex(currentIndex, ListView.Contain);
            }
        }

        delegate: SettingsRow {
            required property var modelData
            selected: modelData.id === Audio.sink?.id
            text: modelData.description || modelData.nickname || modelData.name
        }
    }

    Text {
        visible: outputs.count === 0
        text: "No audio outputs available"
        color: Theme.fg
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }
}
