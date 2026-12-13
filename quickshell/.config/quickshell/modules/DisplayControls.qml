import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.services

ColumnLayout {
    id: controls
    required property string output
    property bool initialized: false
    readonly property bool available: Brightness.output === output && Brightness.percent >= 0
    readonly property bool ready: available && !Brightness.busy
    spacing: 8

    function focusInitialControl() {
        controls.forceActiveFocus(Qt.TabFocusReason);
        initialized = true;
        Brightness.refresh(output);
    }

    onOutputChanged: { if (initialized) Brightness.refresh(output); }
    onReadyChanged: {
        if (ready) {
            slider.value = Brightness.percent;
            if (controls.activeFocus)
                slider.forceActiveFocus(Qt.TabFocusReason);
        }
    }

    function commit() {
        const value = Math.round(slider.value);
        if (!ready || value === Brightness.percent)
            return;
        if (slider.activeFocus)
            controls.forceActiveFocus(Qt.OtherFocusReason);
        Brightness.setPercent(output, value);
    }

    Text {
        text: controls.output || "No display"
        color: Theme.accent
        font.family: Theme.font
        font.pixelSize: 12
    }

    RowLayout {
        Layout.fillWidth: true
        visible: controls.available
        spacing: 8

        Slider {
            id: slider
            Layout.fillWidth: true
            enabled: controls.ready
            focusPolicy: Qt.StrongFocus
            Accessible.name: "Brightness for " + controls.output
            from: 1
            to: 100
            stepSize: 1
            snapMode: Slider.SnapAlways
            onMoved: { if (!pressed) controls.commit(); }
            onPressedChanged: { if (!pressed) controls.commit(); }

            background: Rectangle {
                x: slider.leftPadding
                y: slider.topPadding + (slider.availableHeight - height) / 2
                width: slider.availableWidth
                height: 4
                radius: 2
                color: Theme.muted

                Rectangle {
                    width: slider.visualPosition * parent.width
                    height: parent.height
                    radius: parent.radius
                    color: Theme.accent
                }
            }

            handle: Rectangle {
                x: slider.leftPadding + slider.visualPosition * (slider.availableWidth - width)
                y: slider.topPadding + (slider.availableHeight - height) / 2
                implicitWidth: 14
                implicitHeight: 14
                radius: 7
                color: slider.pressed || slider.visualFocus ? Theme.fg : Theme.accent
                border.width: slider.visualFocus ? 2 : 0
                border.color: Theme.accent
            }
        }

        Text {
            id: percentage
            Layout.minimumWidth: maximum.width
            horizontalAlignment: Text.AlignRight
            text: (slider.pressed || Brightness.busy ? Math.round(slider.value) : Brightness.percent) + "%"
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: 12
            TextMetrics { id: maximum; font: percentage.font; text: "100%" }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: !controls.available && controls.output !== ""
        readonly property bool failed: Brightness.output === controls.output && Brightness.error !== ""
        text: failed ? Brightness.error : "Reading brightness…"
        wrapMode: Text.WordWrap
        color: failed ? Theme.yellow : Theme.fg
        font.family: Theme.font
        font.pixelSize: 12
    }
}
