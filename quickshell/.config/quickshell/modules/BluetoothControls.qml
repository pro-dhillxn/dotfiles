pragma ComponentBehavior: Bound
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
        : forgetTimeout.running ? "Forgetting" : scanner.running ? "Scanning" : powered ? "On" : "Off"
    prompting: pairing.running || forgetPath !== ""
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
    property string forgetPath: ""
    property int forgetIndex: -1
    readonly property BluetoothDevice forgetTarget: forgetPath && adapter ? adapter.devices.values
        .find(device => device.dbusPath === forgetPath) ?? null : null
    readonly property bool forgetTargetSaved: !!forgetTarget && (forgetTarget.paired || forgetTarget.bonded)
    readonly property string helper: Quickshell.shellDir + "/scripts/bluetooth-session.py"

    // BlueZ may remove the object or report it as unpaired. Let the model settle before clearing the selection.
    onForgetTargetSavedChanged: {
        if (forgetPath && !forgetTargetSaved) {
            Qt.callLater(() => {
                if (forgetPath && !forgetTargetSaved)
                    finishForget(forgetTimeout.running ? "" : "The device is no longer paired.");
            });
        }
    }

    onPoweredChanged: {
        if (!powered) {
            scanner.running = false;
            showNearby = false;
            if (pairing.running)
                cancelPairing();
            if (forgetPath)
                finishForget(forgetTimeout.running ? "Bluetooth turned off before unpairing was confirmed." : "");
        }
    }

    Keys.onPressed: event => {
        if (event.modifiers !== Qt.NoModifier)
            return;
        if (event.key === Qt.Key_R && scanButton.visible) {
            event.accepted = true;
            if (!event.isAutoRepeat)
                toggleScan();
        } else if (deviceList.activeFocus && (event.key === Qt.Key_L || event.key === Qt.Key_Right)) {
            event.accepted = true;
            if (!event.isAutoRepeat)
                askToForget(deviceList.model.values[deviceList.currentIndex]);
        }
    }

    Keys.onEscapePressed: event => {
        if (!forgetPath)
            event.accepted = false;
        else if (!forgetTimeout.running)
            finishForget();
    }

    function focusInitialControl() {
        if (deviceList.visible) {
            if (deviceList.currentIndex < 0)
                deviceList.currentIndex = 0;
            deviceList.forceActiveFocus(Qt.TabFocusReason);
        } else if (power.enabled)
            power.forceActiveFocus(Qt.TabFocusReason);
        else
            controls.forceActiveFocus(Qt.TabFocusReason);
    }

    function toggleDevice(device) {
        if (!powered || !device || device.blocked || pendingDevice || prompting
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

    function canForget(device) {
        return powered && !!device && (device.paired || device.bonded) && !pendingDevice && !pairing.running
            && !device.pairing && device.state !== BluetoothDeviceState.Connecting
            && device.state !== BluetoothDeviceState.Disconnecting;
    }

    function askToForget(device) {
        if (prompting || !canForget(device))
            return;
        error = "";
        forgetIndex = deviceList.model.values.indexOf(device);
        forgetPath = device.dbusPath;
    }

    function confirmForget() {
        const device = forgetTarget;
        if (forgetTimeout.running || !canForget(device))
            return;
        controls.forceActiveFocus(Qt.TabFocusReason);
        forgetTimeout.start();
        device.forget();
    }

    function finishForget(message = "") {
        const path = forgetPath;
        const index = forgetIndex;
        forgetPath = "";
        forgetTimeout.stop();
        error = message;
        Qt.callLater(restoreDeviceFocus, path, index);
    }

    function restoreDeviceFocus(path, fallbackIndex = -1) {
        if (prompting)
            return;
        const match = deviceList.model.values.findIndex(device => device.dbusPath === path);
        const index = match >= 0 ? match : Math.min(fallbackIndex, deviceList.count - 1);
        if (index >= 0) {
            deviceList.currentIndex = index;
            deviceList.positionViewAtIndex(index, ListView.Contain);
        }
        focusInitialControl();
    }

    Timer {
        id: forgetTimeout
        interval: 10000
        onTriggered: controls.finishForget("Could not forget the device. Try again.")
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
            Qt.callLater(controls.restoreDeviceFocus, controls.pairingPath);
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
        visible: controls.powered && !controls.prompting
        title: controls.showNearby ? "Devices" : "Paired devices"

        SettingsButton {
            id: scanButton
            text: scanner.running ? "Stop scan (r)" : "Scan (r)"
            onClicked: controls.toggleScan()
        }
    }

    SettingsList {
        id: deviceList
        visible: controls.powered && count > 0 && !controls.prompting
        Accessible.name: "Bluetooth devices"
        Accessible.description: "Right-click a paired device or press L to forget it."
        onChosen: index => controls.toggleDevice(model.values[index])

        model: ScriptModel {
            values: controls.adapter ? controls.adapter.devices.values
                .filter(device => device.paired || device.bonded || controls.showNearby)
                .sort((a, b) => Number(b.connected) - Number(a.connected)
                    || Number(b.paired || b.bonded) - Number(a.paired || a.bonded)
                    || a.name.localeCompare(b.name)) : []
        }

        delegate: SettingsRow {
            id: row
            required property BluetoothDevice modelData
            selected: modelData?.connected ?? false
            text: modelData?.name || modelData?.address || "Bluetooth device"
            detail: modelData?.blocked ? "Blocked"
                : modelData?.state === BluetoothDeviceState.Connected && modelData.batteryAvailable
                    ? "Connected · " + Math.round(modelData.battery * 100) + "%"
                : !modelData?.paired && !modelData?.bonded ? "Pair"
                : BluetoothDeviceState.toString(modelData?.state ?? BluetoothDeviceState.Disconnected)

            TapHandler {
                acceptedButtons: Qt.RightButton
                onTapped: controls.askToForget(row.modelData)
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: !deviceList.visible && !controls.prompting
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
        visible: controls.forgetPath !== ""
        onVisibleChanged: {
            if (visible)
                cancelForget.forceActiveFocus(Qt.TabFocusReason);
        }

        Text {
            Layout.fillWidth: true
            text: "Forget " + (controls.forgetTarget?.name || controls.forgetTarget?.address || "this device")
                + "? This ends any active connection. You’ll need to pair it again to reconnect."
            textFormat: Text.PlainText
            wrapMode: Text.Wrap
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: Theme.fontSize
        }

        RowLayout {
            Keys.onPressed: event => {
                if (event.modifiers !== Qt.NoModifier)
                    return;
                const target = event.key === Qt.Key_H || event.key === Qt.Key_Left ? cancelForget
                    : event.key === Qt.Key_L || event.key === Qt.Key_Right ? forgetButton : null;
                if (target?.enabled) {
                    event.accepted = true;
                    target.forceActiveFocus(Qt.ShortcutFocusReason);
                }
            }

            SettingsButton {
                id: cancelForget
                text: "Cancel"
                enabled: !forgetTimeout.running
                onClicked: controls.finishForget()
            }
            SettingsButton {
                id: forgetButton
                text: forgetTimeout.running ? "Forgetting…" : "Forget"
                enabled: !forgetTimeout.running && controls.canForget(controls.forgetTarget)
                onClicked: controls.confirmForget()
            }
        }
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
        color: Theme.error
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }
}
