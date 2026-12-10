import Quickshell
import Quickshell.Bluetooth
import Quickshell.Io
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.services

ColumnLayout {
    id: controls
    spacing: 8

    readonly property BluetoothAdapter adapter: Bluetooth.defaultAdapter
    readonly property bool powered: adapter?.state === BluetoothAdapterState.Enabled
    property BluetoothDevice pendingDevice: null
    property bool requestedConnection: false
    property string error: ""
    property bool showNearby: false
    property string pairingPath: ""
    property string pairingName: ""
    property string promptKind: ""
    property string promptCode: ""
    property bool cancelRequested: false
    readonly property string helper: Quickshell.shellDir + "/scripts/bluetooth-session.py"

    onPoweredChanged: {
        if (!powered) {
            scanner.running = false;
            showNearby = false;
            if (pairing.running)
                cancelPairing();
        }
    }

    function focusInitialControl() {
        if (deviceList.visible)
            deviceList.forceActiveFocus(Qt.TabFocusReason);
        else if (powerButton.enabled)
            powerButton.forceActiveFocus(Qt.TabFocusReason);
        else
            controls.forceActiveFocus(Qt.TabFocusReason);
    }

    function toggleDevice(device) {
        if (!powered || !device || device.blocked || pendingDevice || pairing.running
                || device.state === BluetoothDeviceState.Connecting
                || device.state === BluetoothDeviceState.Disconnecting)
            return;

        error = "";
        if (!device.paired && !device.bonded) {
            scanner.running = false;
            pairingPath = device.dbusPath;
            pairingName = device.name || device.address;
            promptKind = "";
            promptCode = "";
            cancelRequested = false;
            pairing.exec(["python3", helper, "pair", pairingPath]);
            Qt.callLater(focusPrompt);
            return;
        }
        requestedConnection = !device.connected;
        pendingDevice = device;
        device.connected = requestedConnection;
    }

    function toggleScan() {
        if (scanner.running) {
            scanner.running = false;
        } else if (powered) {
            error = "";
            scanner.exec(["python3", helper, "scan", adapter.dbusPath]);
        }
    }

    function focusPrompt() {
        if (!pairing.running)
            return;
        if (pinInput.visible)
            pinInput.forceActiveFocus(Qt.TabFocusReason);
        else
            cancelButton.forceActiveFocus(Qt.TabFocusReason);
    }

    function answerPrompt() {
        if (!pairing.running || cancelRequested)
            return;
        if (pinInput.visible && !pinInput.acceptableInput)
            return;
        pairing.write(JSON.stringify({ answer: pinInput.visible ? pinInput.text : true }) + "\n");
        pinInput.clear();
        promptKind = "";
        focusPrompt();
    }

    function cancelPairing() {
        if (cancelRequested)
            return;
        cancelRequested = true;
        pairing.write('{"cancel":true}\n');
    }

    function restoreDeviceFocus() {
        const index = deviceList.model.values.findIndex(device => device.dbusPath === pairingPath);
        if (index >= 0) {
            deviceList.currentIndex = index;
            deviceList.positionViewAtIndex(index, ListView.Contain);
        }
        focusInitialControl();
    }

    Process {
        id: scanner
        stdinEnabled: true
        stdout: SplitParser {
            onRead: line => {
                const message = JSON.parse(line);
                if (message.event === "scanning")
                    controls.showNearby = true;
            }
        }
        onExited: (code, status) => {
            if (code !== 0 && status === 0)
                controls.error = "Could not scan for Bluetooth devices.";
        }
    }

    Process {
        id: pairing
        stdinEnabled: true
        onStarted: {
            if (controls.cancelRequested)
                write('{"cancel":true}\n');
        }
        stdout: SplitParser {
            onRead: line => {
                const message = JSON.parse(line);
                if (controls.cancelRequested)
                    return;
                if (message.event === "prompt") {
                    controls.promptKind = message.kind;
                    controls.promptCode = message.code ?? "";
                    controls.focusPrompt();
                } else if (message.event === "waiting") {
                    controls.promptKind = "";
                    pinInput.clear();
                    controls.focusPrompt();
                } else if (message.event === "error") {
                    controls.error = message.reason === "AuthenticationTimeout" || message.reason === "NoReply"
                        ? "Bluetooth pairing timed out."
                        : "Could not pair with the device. Make sure it is in pairing mode and try again.";
                }
            }
        }
        onExited: (code, status) => {
            if (!controls.cancelRequested && (code !== 0 || status !== 0) && !controls.error)
                controls.error = "Could not start Bluetooth pairing.";
            controls.promptKind = "";
            pinInput.clear();
            Qt.callLater(controls.restoreDeviceFocus);
        }
    }

    Connections {
        target: controls.pendingDevice

        function onStateChanged() {
            const state = controls.pendingDevice?.state;
            if (state !== BluetoothDeviceState.Connected && state !== BluetoothDeviceState.Disconnected)
                return;

            if ((state === BluetoothDeviceState.Connected) !== controls.requestedConnection)
                controls.error = controls.requestedConnection ? "Could not connect to the device."
                    : "Could not disconnect the device.";
            controls.pendingDevice = null;
        }
    }

    RowLayout {
        visible: !pairing.running

        SettingsButton {
            id: powerButton
            enabled: controls.adapter !== null && controls.adapter.state !== BluetoothAdapterState.Blocked
            text: controls.powered ? "Turn off Bluetooth" : "Turn on Bluetooth"
            onClicked: {
                const state = controls.adapter?.state;
                if (state === BluetoothAdapterState.Enabled || state === BluetoothAdapterState.Disabled) {
                    controls.error = "";
                    controls.adapter.enabled = !controls.powered;
                }
            }
        }

        SettingsButton {
            visible: controls.powered
            text: scanner.running ? "Stop scan" : "Scan"
            onClicked: controls.toggleScan()
        }
    }

    ListView {
        id: deviceList
        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(contentHeight, 240)
        visible: controls.powered && count > 0 && !pairing.running
        clip: true
        spacing: 3
        activeFocusOnTab: true
        keyNavigationEnabled: true
        Accessible.name: "Bluetooth devices"

        model: ScriptModel {
            values: controls.adapter ? controls.adapter.devices.values
                .filter(device => device.paired || device.bonded || controls.showNearby)
                .sort((a, b) => Number(b.connected) - Number(a.connected)
                    || Number(b.paired || b.bonded) - Number(a.paired || a.bonded)
                    || a.name.localeCompare(b.name)) : []
        }

        Keys.onReturnPressed: controls.toggleDevice(model.values[currentIndex])
        Keys.onEnterPressed: controls.toggleDevice(model.values[currentIndex])
        Keys.onSpacePressed: controls.toggleDevice(model.values[currentIndex])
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
            id: deviceButton
            required property BluetoothDevice modelData
            required property int index
            readonly property bool connected: modelData?.connected ?? false

            width: ListView.view.width
            height: 40
            focusPolicy: Qt.NoFocus
            text: modelData?.name || modelData?.address || "Bluetooth device"
            onClicked: {
                deviceList.currentIndex = index;
                controls.toggleDevice(modelData);
            }

            contentItem: RowLayout {
                spacing: 8

                Text {
                    Layout.fillWidth: true
                    text: deviceButton.text
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: deviceButton.connected ? Theme.accent : Theme.fg
                    font.family: Theme.font
                    font.pixelSize: 12
                }

                Text {
                    text: deviceButton.modelData?.blocked ? "Blocked"
                        : !deviceButton.modelData?.paired && !deviceButton.modelData?.bonded ? "Pair"
                        : BluetoothDeviceState.toString(deviceButton.modelData?.state ?? BluetoothDeviceState.Disconnected)
                    color: Theme.fg
                    font.family: Theme.font
                    font.pixelSize: 11
                }
            }

            background: Rectangle {
                radius: 6
                color: deviceButton.hovered || deviceButton.down || deviceButton.connected ? Theme.surface : "transparent"
                border.width: deviceList.activeFocus && deviceButton.ListView.isCurrentItem ? 1 : 0
                border.color: Theme.accent
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: !deviceList.visible && !pairing.running
        text: {
            if (!controls.adapter)
                return "No Bluetooth adapter";
            switch (controls.adapter.state) {
            case BluetoothAdapterState.Blocked: return "Bluetooth is blocked";
            case BluetoothAdapterState.Enabling: return "Turning on Bluetooth…";
            case BluetoothAdapterState.Disabling: return "Turning off Bluetooth…";
            case BluetoothAdapterState.Disabled: return "Bluetooth is off";
            default: return scanner.running ? "Looking for Bluetooth devices…"
                : controls.showNearby ? "No Bluetooth devices found" : "No paired Bluetooth devices";
            }
        }
        color: Theme.fg
        font.family: Theme.font
        font.pixelSize: 12
    }

    ColumnLayout {
        Layout.fillWidth: true
        visible: pairing.running
        Keys.onEscapePressed: controls.cancelPairing()

        Text {
            Layout.fillWidth: true
            text: "Pairing with " + controls.pairingName
            textFormat: Text.PlainText
            elide: Text.ElideRight
            color: Theme.accent
            font.family: Theme.font
            font.pixelSize: 13
        }

        Text {
            Layout.fillWidth: true
            text: {
                if (controls.cancelRequested)
                    return "Canceling pairing…";
                switch (controls.promptKind) {
                case "confirm": return "Confirm that this code matches: " + controls.promptCode;
                case "display": return "Enter " + controls.promptCode + " on the Bluetooth device.";
                case "pin": return "Enter the device’s PIN.";
                case "passkey": return "Enter the device’s passkey.";
                case "authorize": return "Allow this device to pair?";
                case "service": return "Allow the requested Bluetooth service?";
                default: return "Waiting for the device…";
                }
            }
            wrapMode: Text.WordWrap
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: 12
        }

        TextField {
            id: pinInput
            Layout.fillWidth: true
            visible: controls.promptKind === "pin" || controls.promptKind === "passkey"
            enabled: !controls.cancelRequested
            echoMode: TextInput.Password
            inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
            validator: RegularExpressionValidator {
                regularExpression: controls.promptKind === "passkey" ? /[0-9]{1,6}/ : /[ -~]{1,16}/
            }
            color: Theme.fg
            background: Rectangle {
                radius: 6
                color: Theme.surface
                border.color: pinInput.activeFocus ? Theme.accent : Theme.muted
            }
            onAccepted: controls.answerPrompt()
            Keys.onEscapePressed: controls.cancelPairing()
        }

        RowLayout {
            SettingsButton {
                text: "Confirm"
                visible: pinInput.visible || ["confirm", "authorize", "service"].includes(controls.promptKind)
                enabled: !controls.cancelRequested && (!pinInput.visible || pinInput.acceptableInput)
                onClicked: controls.answerPrompt()
            }
            SettingsButton {
                id: cancelButton
                text: "Cancel"
                enabled: !controls.cancelRequested
                onClicked: controls.cancelPairing()
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: controls.error
        wrapMode: Text.WordWrap
        color: Theme.yellow
        font.family: Theme.font
        font.pixelSize: 12
    }
}
