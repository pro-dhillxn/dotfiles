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
}
