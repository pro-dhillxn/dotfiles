import Quickshell
import Quickshell.Bluetooth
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

    function focusInitialControl() {
        if (deviceList.visible)
            deviceList.forceActiveFocus(Qt.TabFocusReason);
        else if (powerButton.enabled)
            powerButton.forceActiveFocus(Qt.TabFocusReason);
        else
            controls.forceActiveFocus(Qt.TabFocusReason);
    }

    function toggleDevice(device) {
        if (!powered || !device || device.blocked || pendingDevice
                || device.state === BluetoothDeviceState.Connecting
                || device.state === BluetoothDeviceState.Disconnecting)
            return;

        error = "";
        requestedConnection = !device.connected;
        pendingDevice = device;
        device.connected = requestedConnection;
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

    ListView {
        id: deviceList
        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(contentHeight, 240)
        visible: controls.powered && count > 0
        clip: true
        spacing: 3
        activeFocusOnTab: true
        keyNavigationEnabled: true
        Accessible.name: "Paired Bluetooth devices"

        model: ScriptModel {
            values: controls.adapter ? controls.adapter.devices.values
                .filter(device => device.paired || device.bonded)
                .sort((a, b) => Number(b.connected) - Number(a.connected) || a.name.localeCompare(b.name)) : []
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
        visible: !deviceList.visible
        text: {
            if (!controls.adapter)
                return "No Bluetooth adapter";
            switch (controls.adapter.state) {
            case BluetoothAdapterState.Blocked: return "Bluetooth is blocked";
            case BluetoothAdapterState.Enabling: return "Turning on Bluetooth…";
            case BluetoothAdapterState.Disabling: return "Turning off Bluetooth…";
            case BluetoothAdapterState.Disabled: return "Bluetooth is off";
            default: return "No paired Bluetooth devices";
            }
        }
        color: Theme.fg
        font.family: Theme.font
        font.pixelSize: 12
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
