import Quickshell
import Quickshell.Bluetooth
import Quickshell.Io
import QtQuick
import QtQuick.Layouts
import qs.services

SettingsPage {
    id: controls
    title: "Bluetooth"
    glyph: ""
    status: !adapter ? "Unavailable" : pairing.running ? "Pairing"
        : scanner.running ? "Scanning" : powered ? "On" : "Off"
    prompting: pairing.running
    power.visible: !prompting
    power.enabled: adapter?.state === BluetoothAdapterState.Enabled || adapter?.state === BluetoothAdapterState.Disabled
    switchedOn: powered
    onPowerRequested: {
        error = "";
        adapter.enabled = !powered;
    }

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
        else if (power.enabled)
            power.forceActiveFocus(Qt.TabFocusReason);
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

    SettingsSection {
        visible: controls.powered && !pairing.running
        title: controls.showNearby ? "Devices" : "Paired devices"

        SettingsButton {
            text: scanner.running ? "Stop scan" : "Scan"
            onClicked: controls.toggleScan()
        }
    }

    SettingsList {
        id: deviceList
        visible: controls.powered && count > 0 && !pairing.running
        Accessible.name: "Bluetooth devices"
        onChosen: index => controls.toggleDevice(model.values[index])

        model: ScriptModel {
            values: controls.adapter ? controls.adapter.devices.values
                .filter(device => device.paired || device.bonded || controls.showNearby)
                .sort((a, b) => Number(b.connected) - Number(a.connected)
                    || Number(b.paired || b.bonded) - Number(a.paired || a.bonded)
                    || a.name.localeCompare(b.name)) : []
        }

        delegate: SettingsRow {
            required property BluetoothDevice modelData
            selected: modelData?.connected ?? false
            text: modelData?.name || modelData?.address || "Bluetooth device"
            detail: modelData?.blocked ? "Blocked"
                : modelData?.state === BluetoothDeviceState.Connected && modelData.batteryAvailable
                    ? "Connected · " + Math.round(modelData.battery * 100) + "%"
                : !modelData?.paired && !modelData?.bonded ? "Pair"
                : BluetoothDeviceState.toString(modelData?.state ?? BluetoothDeviceState.Disconnected)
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
        font.pixelSize: Theme.fontSize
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
            textFormat: Text.PlainText
            wrapMode: Text.WordWrap
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: Theme.fontSize
        }

        SettingsPassword {
            id: pinInput
            visible: controls.promptKind === "pin" || controls.promptKind === "passkey"
            enabled: !controls.cancelRequested
            Accessible.name: controls.promptKind === "passkey" ? "Bluetooth passkey" : "Bluetooth PIN"
            validator: RegularExpressionValidator {
                regularExpression: controls.promptKind === "passkey" ? /[0-9]{1,6}/ : /[ -~]{1,16}/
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
        font.pixelSize: Theme.fontSize
    }
}
