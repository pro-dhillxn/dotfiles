import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

SettingsPage {
    id: controls
    required property string output
    property bool initialized: false
    readonly property bool available: Brightness.output === output && Brightness.percent >= 0
    readonly property bool ready: available && !Brightness.busy

    glyph: "󰍹"
    title: "Display"
    themeAction: "Theme"
    status: output || "No display"

    function focusInitialControl() {
        controls.forceActiveFocus(Qt.TabFocusReason);
        initialized = true;
        Brightness.refresh(output);
    }

    onOutputChanged: { if (initialized) Brightness.refresh(output); }
    onReadyChanged: {
        if (ready) {
            slider.value = Brightness.percent;
            // Wait for the slider's enabled/visible bindings after the async read.
            Qt.callLater(controls.focusSlider);
        }
    }

    function focusSlider() {
        if (controls.activeFocus && ready)
            slider.forceActiveFocus(Qt.TabFocusReason);
    }

    function commit() {
        const value = Math.round(slider.value);
        if (!ready || value === Brightness.percent)
            return;
        if (slider.activeFocus)
            controls.forceActiveFocus(Qt.OtherFocusReason);
        Brightness.setPercent(output, value);
    }

    SettingsSection {
        title: "Brightness"
        value: controls.available ? Math.round(slider.value) + "%" : ""
    }

    SettingsSlider {
        id: slider
        visible: controls.available
        enabled: controls.ready
        Accessible.name: "Brightness for " + controls.output
        from: 1
        to: 100
        stepSize: 1
        snapMode: Slider.SnapAlways
        // DDC/CI writes are expensive. Commit on release, not every drag event.
        onMoved: { if (!pressed) controls.commit(); }
        onPressedChanged: { if (!pressed) controls.commit(); }
    }

    Text {
        Layout.fillWidth: true
        visible: !controls.available && controls.output !== ""
        readonly property bool failed: Brightness.output === controls.output && Brightness.error !== ""
        text: failed ? Brightness.error : "Reading brightness…"
        textFormat: Text.PlainText
        wrapMode: Text.WordWrap
        color: failed ? Theme.yellow : Theme.fg
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }

    SettingsSection {
        title: "Night Light"
        value: "All displays"
    }

    SettingsButton {
        Layout.fillWidth: true
        enabled: !NightLight.busy && !NightLight.updating
        selected: NightLight.enabled
        text: NightLight.busy ? (selected ? "Turning off…" : "Turning on…")
            : selected ? "On" : "Off"
        Accessible.name: "Night Light (all displays)"
        Accessible.role: Accessible.CheckBox
        Accessible.checked: selected
        onClicked: NightLight.toggle()
    }

    SettingsSection {
        title: "Color temperature"
        value: Math.round(temperatureSlider.pressed ? temperatureSlider.valueAt(temperatureSlider.position)
            : temperatureSlider.value) + " K"
    }

    SettingsSlider {
        id: temperatureSlider
        enabled: !NightLight.busy
        Accessible.name: "Night Light color temperature"
        from: NightLight.minimumTemperature
        to: NightLight.maximumTemperature
        stepSize: 100
        snapMode: Slider.SnapAlways
        live: false
        value: NightLight.temperature
        // During a drag only the handle and readout change. Commit on release.
        onPressedChanged: { if (!pressed) NightLight.setTemperature(value); }
    }

    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: NightLight.error
        textFormat: Text.PlainText
        wrapMode: Text.WordWrap
        color: Theme.yellow
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }
}
