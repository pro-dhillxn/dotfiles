pragma ComponentBehavior: Bound
import Quickshell
import Quickshell.Io
import Quickshell.Networking
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

SettingsPage {
    id: wifi
    title: "Wi-Fi"
    glyph: Wifi.connected ? "󰤨" : "󰤮"
    status: !Wifi.device ? "Unavailable" : !Wifi.radioOn ? "Off"
        : connecting ? "Connecting" : Wifi.connected ? "Connected" : "Not connected"
    prompting: step === WifiControls.Actions || step === WifiControls.Password || step === WifiControls.ConfirmForget
    showBack: step === WifiControls.Actions
    onBackRequested: finish()
    power.visible: !prompting
    power.enabled: Wifi.device !== null && Networking.wifiHardwareEnabled
    switchedOn: Wifi.radioOn
    onPowerRequested: Networking.wifiEnabled = !Networking.wifiEnabled

    enum Step { Idle, Connecting, Failed, Actions, Password, ConfirmForget }
    readonly property WifiDevice scanDevice: Wifi.radioOn ? Wifi.device : null
    property WifiDevice ownedScanner: null
    property WifiNetwork targetNetwork: null
    property int step: WifiControls.Idle
    readonly property bool connecting: step === WifiControls.Connecting
    readonly property bool failed: step === WifiControls.Failed
    property bool offerPassword: false
    property string error: ""

    // A scan can remove the selected network while its prompt is open.
    onTargetNetworkChanged: {
        if (!targetNetwork && step !== WifiControls.Idle)
            finish("Network no longer available.");
    }

    onScanDeviceChanged: {
        if (!scanDevice)
            search.active = false;
        if (ownedScanner)
            ownedScanner.scannerEnabled = false;
        ownedScanner = null;
        if (scanDevice && !scanDevice.scannerEnabled) {
            ownedScanner = scanDevice;
            ownedScanner.scannerEnabled = true;
        }
        if (targetNetwork || error)
            finish();
    }

    Component.onDestruction: {
        if (ownedScanner)
            ownedScanner.scannerEnabled = false;
    }

    Keys.onPressed: event => {
        if (event.modifiers !== Qt.NoModifier || search.activeFocus)
            return;
        if (event.key === Qt.Key_Slash && scanDevice && !prompting) {
            event.accepted = true;
            if (!event.isAutoRepeat)
                search.open();
        } else if (event.key === Qt.Key_R && refresh.visible) {
            event.accepted = true;
            if (!event.isAutoRepeat && refresh.enabled)
                refresh.clicked();
        } else if (networkList.activeFocus && (event.key === Qt.Key_L || event.key === Qt.Key_Right)) {
            event.accepted = true;
            if (!event.isAutoRepeat)
                manage(networkList.model.values[networkList.currentIndex]);
        } else if (prompting && step !== WifiControls.Password && (event.key === Qt.Key_H || event.key === Qt.Key_Left)) {
            event.accepted = true;
            finish();
        }
    }
    Keys.onEscapePressed: event => {
        if (prompting) {
            finish();
        } else if (search.active) {
            const network = networkList.model.values[networkList.currentIndex];
            search.active = false;
            restoreFocus(network);
        } else {
            event.accepted = false;
        }
    }

    function focusInitialControl() {
        if (networkList.visible && networkList.count > 0) {
            if (networkList.currentIndex < 0)
                networkList.currentIndex = 0;
            networkList.forceActiveFocus(Qt.TabFocusReason);
        } else if (search.visible)
            search.open();
        else if (power.enabled)
            power.forceActiveFocus(Qt.TabFocusReason);
        else
            wifi.forceActiveFocus(Qt.TabFocusReason);
    }

    function supportsPassword(network) {
        return network.security === WifiSecurityType.WpaPsk
            || network.security === WifiSecurityType.Wpa2Psk
            || network.security === WifiSecurityType.Sae;
    }

    function activate(network) {
        if (!network || network.stateChanging || connecting || prompting)
            return;
        finish();
        if (network.connected) {
            network.disconnect();
            return;
        }

        targetNetwork = network;
        // Don't drop a working connection just to discover that a new network needs a password.
        if (!network.known && supportsPassword(network)) {
            step = WifiControls.Password;
            return;
        }
        step = WifiControls.Connecting;
        network.connect();
    }

    function manage(network) {
        if (!network?.known || network.stateChanging || connecting || prompting)
            return;
        finish();
        targetNetwork = network;
        step = WifiControls.Actions;
    }

    function restoreFocus(network) {
        const index = networkList.model.values.indexOf(network);
        if (index >= 0) {
            networkList.currentIndex = index;
            networkList.positionViewAtIndex(index, ListView.Contain);
        }
        focusInitialControl();
    }

    // Keep listening for iwd/NetworkManager to reconnect, without blocking other selections.
    function fail(message, offerChange = false) {
        error = message;
        offerPassword = offerChange;
        step = WifiControls.Failed;
    }

    function finish(message = "") {
        const network = targetNetwork;
        const restore = prompting || recovery.activeFocus;
        step = WifiControls.Idle;
        offerPassword = false;
        targetNetwork = null;
        error = message;
        if (restore)
            restoreFocus(network);
    }

    // Some backend errors (e.g. a failed profile update) never emit connectionFailed.
    Timer {
        running: wifi.connecting
        interval: 45000
        onTriggered: wifi.fail("No connection result after 45 seconds.")
    }

    Connections {
        target: wifi.targetNetwork

        function onConnectedChanged() {
            if (wifi.targetNetwork?.connected && (wifi.connecting || wifi.failed || wifi.step === WifiControls.Password))
                wifi.finish();
        }

        function onKnownChanged() {
            if (!wifi.targetNetwork?.known && (wifi.step === WifiControls.Actions || wifi.step === WifiControls.ConfirmForget))
                wifi.finish();
        }

        function onConnectionFailed(reason) {
            if (!wifi.connecting)
                return;
            const detail = reason === ConnectionFailReason.Unknown ? "Connection failed (Unknown)."
                : ConnectionFailReason.toString(reason);
            // With iwd, even a transient connection timeout can be reported as NoSecrets.
            if (reason !== ConnectionFailReason.NoSecrets)
                wifi.fail(detail);
            else if (wifi.supportsPassword(wifi.targetNetwork))
                wifi.fail(detail, wifi.targetNetwork.known);
            else
                wifi.fail(detail + ". Configure this profile in NetworkManager.");
        }
    }

    // Ask for one scan; the existing Quickshell model receives the results.
    Process {
        id: rescan
        stderr: StdioCollector { id: scanError }
        onExited: (code, status) => {
            if (!wifi.scanDevice || wifi.scanDevice.name !== command[command.length - 1])
                return;
            if (code === 0 && status === 0)
                scanRequested.restart();
            else if (wifi.step === WifiControls.Idle)
                wifi.error = scanError.text.trim() || "Could not refresh Wi-Fi networks.";
        }
    }

    Timer { id: scanRequested; interval: 2000 }

    SettingsSection {
        visible: !!wifi.scanDevice && !wifi.prompting
        title: "Networks"
        value: String(networkList.count)

        SettingsButton {
            id: refresh
            flat: true
            text: rescan.running ? "Requesting…" : scanRequested.running ? "Requested" : "Refresh (r)"
            enabled: !wifi.connecting && !rescan.running && !scanRequested.running
            onClicked: {
                if (!wifi.failed)
                    wifi.error = "";
                if (activeFocus)
                    wifi.focusInitialControl();
                rescan.exec(["nmcli", "device", "wifi", "rescan", "ifname", wifi.scanDevice.name]);
            }
        }
    }

    Loader {
        id: search
        Layout.fillWidth: true
        active: false
        visible: active && !wifi.prompting
        readonly property string query: (item as TextField)?.text.trim().toLowerCase() ?? ""

        function open() {
            active = true;
            const input = item as TextField;
            input.forceActiveFocus(Qt.ShortcutFocusReason);
            input.selectAll();
        }

        function focusMatch(index) {
            if (!networkList.count)
                return;
            networkList.currentIndex = index;
            networkList.positionViewAtIndex(index, ListView.Contain);
            networkList.forceActiveFocus(Qt.TabFocusReason);
        }

        sourceComponent: TextField {
            placeholderText: "Search networks…"
            Accessible.name: placeholderText
            font.family: Theme.font
            font.pixelSize: Theme.fontSize
            padding: 6
            color: Theme.fg
            placeholderTextColor: Theme.secondary
            selectionColor: Theme.accent
            selectedTextColor: Theme.bg
            background: Rectangle {
                color: Theme.surface
                radius: Theme.radius
                border.color: search.activeFocus ? Theme.accent : Theme.outline
            }
            onTextEdited: networkList.positionViewAtBeginning()
            onAccepted: search.focusMatch(0)
            Keys.onDownPressed: search.focusMatch(0)
            Keys.onUpPressed: search.focusMatch(networkList.count - 1)
        }
    }

    SettingsList {
        id: networkList
        visible: count > 0 && !wifi.prompting
        Accessible.name: "Wi-Fi networks"
        Accessible.description: "Press / to search. Press L or right-click to manage a saved network."
        onChosen: index => wifi.activate(model.values[index])

        // Only re-sort on network changes, not on each keystroke.
        readonly property var sortedNetworks: wifi.scanDevice ? [...wifi.scanDevice.networks.values].sort((a, b) =>
            Number(b.connected) - Number(a.connected)
            || b.signalStrength - a.signalStrength
            || a.name.localeCompare(b.name)) : []
        model: ScriptModel {
            values: search.query ? networkList.sortedNetworks.filter(network =>
                (network.name || "Hidden network").toLowerCase().includes(search.query)) : networkList.sortedNetworks
        }

        delegate: SettingsRow {
            id: row
            required property WifiNetwork modelData
            readonly property string strength: Math.round((modelData?.signalStrength ?? 0) * 100) + "%"
            text: modelData?.name || "Hidden network"
            selected: modelData?.connected ?? false
            detail: modelData?.stateChanging ? "Working…" : selected ? "Connected · " + strength
                : modelData?.known ? "Saved · " + strength : strength

            TapHandler {
                acceptedButtons: Qt.RightButton
                onTapped: wifi.manage(row.modelData)
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: !wifi.prompting && !networkList.visible
        text: !Wifi.device ? "No managed Wi-Fi adapter"
            : !Networking.wifiHardwareEnabled ? "Wi-Fi is disabled by hardware"
            : !Networking.wifiEnabled ? "Wi-Fi is off"
            : search.query ? "No matching networks" : "Looking for networks…"
        color: Theme.fg
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }

    Text {
        Layout.fillWidth: true
        visible: wifi.prompting
        readonly property string ssid: wifi.targetNetwork?.name || "this network"
        text: wifi.step === WifiControls.Password ? "Password for " + ssid
            : wifi.step === WifiControls.ConfirmForget ? "Forget all saved profiles for " + ssid + "?" : ssid
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        color: Theme.fg
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }

    PopupLoader {
        Layout.fillWidth: true
        active: wifi.prompting
        visible: active
        sourceComponent: wifi.step === WifiControls.Actions ? actions : form
        focus: active
    }

    Component {
        id: actions
        ColumnLayout {
            spacing: 2
            Component.onCompleted: (change.available ? change : forget).forceActiveFocus(Qt.TabFocusReason)
            SystemButton {
                id: change
                Layout.fillWidth: true
                readonly property bool available: !!wifi.targetNetwork && !wifi.targetNetwork.connected
                    && wifi.supportsPassword(wifi.targetNetwork)
                visible: available
                flat: true
                opensPage: true
                text: "Change password…"
                KeyNavigation.down: forget
                onClicked: wifi.step = WifiControls.Password
            }
            SystemButton {
                id: forget
                Layout.fillWidth: true
                flat: true
                opensPage: true
                text: "Forget network…"
                KeyNavigation.up: change.visible ? change : null
                onClicked: wifi.step = WifiControls.ConfirmForget
            }
        }
    }

    Component {
        id: form
        ColumnLayout {
            id: prompt
            spacing: Theme.spacing
            readonly property bool forgetting: wifi.step === WifiControls.ConfirmForget
            Component.onCompleted: (forgetting ? cancel : password).forceActiveFocus(Qt.TabFocusReason)

            function submit() {
                const network = wifi.targetNetwork;
                if (!submitButton.enabled || !network)
                    return;
                if (forgetting) {
                    wifi.finish();
                    network.forget();
                } else {
                    const psk = password.text;
                    password.clear();
                    wifi.error = "";
                    wifi.step = WifiControls.Connecting;
                    wifi.restoreFocus(network);
                    network.connectWithPsk(psk);
                }
            }

            SettingsPassword {
                id: password
                visible: !prompt.forgetting
                placeholderText: "Wi-Fi password"
                Accessible.name: placeholderText
                onAccepted: prompt.submit()
            }

            RowLayout {
                SettingsButton {
                    id: submitButton
                    text: prompt.forgetting ? "Forget" : wifi.targetNetwork?.known ? "Save and connect" : "Connect"
                    enabled: !!wifi.targetNetwork && !wifi.targetNetwork.stateChanging
                        && (prompt.forgetting ? wifi.targetNetwork.known : password.text.length > 0)
                    onClicked: prompt.submit()
                }
                SettingsButton {
                    id: cancel
                    text: "Cancel"
                    onClicked: wifi.finish()
                }
            }
        }
    }

    Text {
        Layout.fillWidth: true
        visible: text.length > 0
        text: wifi.failed && wifi.targetNetwork?.name ? wifi.targetNetwork.name + ": " + wifi.error : wifi.error
        textFormat: Text.PlainText
        wrapMode: Text.Wrap
        color: Theme.error
        font.family: Theme.font
        font.pixelSize: Theme.fontSize
    }

    PopupLoader {
        id: recovery
        Layout.fillWidth: true
        active: wifi.failed
        visible: active
        sourceComponent: RowLayout {
            SettingsButton {
                text: "Retry"
                enabled: !!wifi.targetNetwork && !wifi.targetNetwork.stateChanging && !wifi.targetNetwork.connected
                onClicked: wifi.activate(wifi.targetNetwork)
            }
            SettingsButton {
                visible: wifi.offerPassword && !!wifi.targetNetwork?.known
                text: "Change password…"
                onClicked: {
                    wifi.error = "";
                    wifi.step = WifiControls.Password;
                }
            }
        }
    }
}
