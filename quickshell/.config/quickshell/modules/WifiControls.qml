import Quickshell
import Quickshell.Networking
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.services

ColumnLayout {
    id: wifi
    spacing: 8

    readonly property WifiDevice scanDevice: Wifi.radioOn ? Wifi.device : null
    property WifiDevice ownedScanner: null
    property WifiNetwork pendingNetwork: null
    property WifiNetwork passwordFor: null
    property bool triedPassword: false
    property string error: ""

    onScanDeviceChanged: {
        if (ownedScanner)
            ownedScanner.scannerEnabled = false;
        ownedScanner = null;
        if (scanDevice && !scanDevice.scannerEnabled) {
            ownedScanner = scanDevice;
            ownedScanner.scannerEnabled = true;
        }
        if (pendingNetwork && pendingNetwork.device !== scanDevice) {
            pendingNetwork = null;
            if (passwordFor)
                cancelPassword();
        }
    }

    Component.onDestruction: {
        if (ownedScanner)
            ownedScanner.scannerEnabled = false;
    }

    function focusInitialControl() {
        if (networkList.visible && networkList.count > 0)
            networkList.forceActiveFocus(Qt.TabFocusReason);
        else if (radioButton.enabled)
            radioButton.forceActiveFocus(Qt.TabFocusReason);
        else
            wifi.forceActiveFocus(Qt.TabFocusReason);
    }

    function supportsPassword(network) {
        return network.security === WifiSecurityType.WpaPsk
            || network.security === WifiSecurityType.Wpa2Psk
            || network.security === WifiSecurityType.Sae;
    }

    function activate(network) {
        if (!network || network.stateChanging || pendingNetwork)
            return;
        error = "";
        if (network.connected) {
            network.disconnect();
            return;
        }

        pendingNetwork = network;
        triedPassword = false;
        network.connect();
    }

    function closePasswordPrompt() {
        const network = passwordFor;
        password.clear();
        passwordFor = null;
        const index = networkList.model.values.indexOf(network);
        if (index >= 0) {
            networkList.currentIndex = index;
            networkList.positionViewAtIndex(index, ListView.Contain);
        }
        focusInitialControl();
    }

    function cancelPassword() {
        pendingNetwork = null;
        error = "";
        closePasswordPrompt();
    }

    function submitPassword() {
        if (!passwordFor || !password.text.length || passwordFor.stateChanging)
            return;
        const network = passwordFor;
        const psk = password.text;
        triedPassword = true;
        error = "";
        closePasswordPrompt();
        network.connectWithPsk(psk);
    }

    Connections {
        target: wifi.pendingNetwork

        function onConnectedChanged() {
            if (wifi.pendingNetwork?.connected)
                wifi.pendingNetwork = null;
        }

        function onConnectionFailed(reason) {
            if (reason === ConnectionFailReason.NoSecrets && wifi.supportsPassword(wifi.pendingNetwork)) {
                wifi.error = wifi.triedPassword ? "Password rejected. Try again." : "";
                wifi.passwordFor = wifi.pendingNetwork;
                password.forceActiveFocus(Qt.TabFocusReason);
            } else {
                switch (reason) {
                case ConnectionFailReason.NoSecrets:
                    wifi.error = "This network needs a profile configured in NetworkManager.";
                    break;
                case ConnectionFailReason.WifiAuthTimeout:
                    wifi.error = "Wi-Fi authentication timed out.";
                    break;
                case ConnectionFailReason.WifiNetworkLost:
                    wifi.error = "The Wi-Fi network is out of range.";
                    break;
                default:
                    wifi.error = "Could not connect to the Wi-Fi network.";
                }
                wifi.pendingNetwork = null;
            }
        }
    }

    SettingsButton {
        id: radioButton
        visible: wifi.passwordFor === null
        enabled: Wifi.device !== null && Networking.wifiHardwareEnabled
        text: Networking.wifiEnabled ? "Turn off Wi-Fi" : "Turn on Wi-Fi"
        onClicked: {
            wifi.error = "";
            Networking.wifiEnabled = !Networking.wifiEnabled;
        }
    }

    ListView {
        id: networkList
        Layout.fillWidth: true
        Layout.preferredHeight: Math.min(contentHeight, 240)
        visible: Wifi.radioOn && count > 0 && wifi.passwordFor === null
        clip: true
        spacing: 3
        activeFocusOnTab: true
        keyNavigationEnabled: true
        Accessible.name: "Wi-Fi networks"

        model: ScriptModel {
            values: Wifi.device ? [...Wifi.device.networks.values].sort((a, b) =>
                Number(b.connected) - Number(a.connected)
                || b.signalStrength - a.signalStrength
                || a.name.localeCompare(b.name)) : []
        }

        Keys.onReturnPressed: wifi.activate(model.values[currentIndex])
        Keys.onEnterPressed: wifi.activate(model.values[currentIndex])
        Keys.onSpacePressed: wifi.activate(model.values[currentIndex])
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
            id: networkButton
            required property WifiNetwork modelData
            required property int index

            width: ListView.view.width
            height: 40
            focusPolicy: Qt.NoFocus
            text: modelData?.name || "Hidden network"
            onClicked: {
                networkList.currentIndex = index;
                wifi.activate(modelData);
            }

            contentItem: RowLayout {
                spacing: 8

                Text {
                    Layout.fillWidth: true
                    text: networkButton.text
                    textFormat: Text.PlainText
                    elide: Text.ElideRight
                    color: networkButton.modelData?.connected ? Theme.accent : Theme.fg
                    font.family: Theme.font
                    font.pixelSize: 12
                }

                Text {
                    text: networkButton.modelData?.stateChanging ? "Working…"
                        : networkButton.modelData?.connected ? "Connected · " + strength
                        : strength
                    readonly property string strength: Math.round((networkButton.modelData?.signalStrength ?? 0) * 100) + "%"
                    color: Theme.fg
                    font.family: Theme.font
                    font.pixelSize: 11
                }
            }

            background: Rectangle {
                radius: 6
                color: networkButton.hovered || networkButton.down || networkButton.modelData?.connected
                    ? Theme.surface : "transparent"
                border.width: networkList.activeFocus && networkButton.ListView.isCurrentItem ? 1 : 0
                border.color: Theme.accent
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: wifi.passwordFor === null && !networkList.visible
        text: !Wifi.device ? "No managed Wi-Fi adapter"
            : !Networking.wifiHardwareEnabled ? "Wi-Fi is disabled by hardware"
            : !Networking.wifiEnabled ? "Wi-Fi is off" : "Looking for networks…"
        color: Theme.fg
        font.family: Theme.font
        font.pixelSize: 12
    }

    ColumnLayout {
        visible: wifi.passwordFor !== null
        Layout.fillWidth: true
        spacing: 8
        Keys.onEscapePressed: wifi.cancelPassword()

        Text {
            Layout.fillWidth: true
            text: "Password for " + (wifi.passwordFor?.name || "this network")
            textFormat: Text.PlainText
            elide: Text.ElideRight
            color: Theme.fg
            font.family: Theme.font
            font.pixelSize: 12
        }

        TextField {
            id: password
            Layout.fillWidth: true
            placeholderText: "Wi-Fi password"
            echoMode: TextInput.Password
            inputMethodHints: Qt.ImhSensitiveData | Qt.ImhNoPredictiveText
            color: Theme.fg
            placeholderTextColor: Theme.muted
            selectionColor: Theme.accent
            selectedTextColor: Theme.bg
            background: Rectangle {
                radius: 6
                color: Theme.surface
                border.color: password.activeFocus ? Theme.accent : Theme.muted
            }
            onAccepted: wifi.submitPassword()
            Keys.onEscapePressed: wifi.cancelPassword()
        }

        RowLayout {
            SettingsButton {
                text: "Connect"
                enabled: password.text.length > 0 && !wifi.passwordFor?.stateChanging
                onClicked: wifi.submitPassword()
            }
            SettingsButton {
                text: "Cancel"
                onClicked: wifi.cancelPassword()
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: wifi.error
        wrapMode: Text.WordWrap
        color: Theme.yellow
        font.family: Theme.font
        font.pixelSize: 12
    }
}
