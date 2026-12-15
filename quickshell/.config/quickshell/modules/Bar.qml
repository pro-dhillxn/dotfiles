// One top bar per monitor. Workspace slots are visual only: Hyprland
// creates an empty workspace when the user actually selects it.
pragma ComponentBehavior: Bound
import Quickshell
import Quickshell.Bluetooth
import Quickshell.Hyprland
import QtQuick
import qs.services

Variants {
    id: bar
    required property string openMenu
    required property var menuScreen
    signal dismissRequested()
    signal systemRequested(var screen)
    signal audioRequested(var screen)
    signal wifiRequested(var screen)
    signal bluetoothRequested(var screen)
    signal displayRequested(var screen)
    signal calendarRequested(var screen)

    readonly property var workspaceNames: {
        const names = ["1", "2", "3", "4", "5"];
        const extra = Hyprland.workspaces.values.filter(ws =>
            !ws.name.startsWith("special") && !names.includes(ws.name));
        extra.sort((a, b) => a.id - b.id);
        return names.concat(extra.map(ws => ws.name));
    }

    model: Quickshell.screens
    PanelWindow {
        id: panel
        required property var modelData
        readonly property var monitor: Hyprland.monitorFor(screen)
        screen: modelData
        anchors { top: true; left: true; right: true }
        implicitHeight: Theme.barHeight
        color: Theme.bg

        BarTooltip {
            id: tip
            anchor.window: panel
            openMenu: bar.menuScreen === panel.screen ? bar.openMenu : ""
        }

        MouseArea {
            anchors.fill: parent
            onClicked: bar.dismissRequested()
        }

        Row {
            anchors.left: parent.left
            anchors.leftMargin: 8
            anchors.right: clock.left
            height: parent.height
            clip: true
            spacing: 1

            BarButton {
                tooltip: tip
                text: ""
                menu: "system"
                description: "System menu"
                onActivated: bar.systemRequested(panel.screen)
            }

            Row {
                spacing: 1

                BarWheel {
                    onStepped: steps => {
                        const names = bar.workspaceNames;
                        const index = names.indexOf(panel.monitor?.activeWorkspace?.name);
                        if (index < 0)
                            return;
                        const next = Math.max(0, Math.min(names.length - 1, index - steps));
                        if (next !== index)
                            Hypr.focusWorkspace(names[next]);
                    }
                }

                Repeater {
                    model: bar.workspaceNames
                    BarButton {
                        required property string modelData
                        readonly property var workspace: Hyprland.workspaces.values.find(ws => ws.name === modelData)
                        readonly property bool current: panel.monitor?.activeWorkspace?.name === modelData

                        tooltip: tip
                        icon: false
                        horizontalPadding: 4
                        text: current ? "󱓻" : modelData === "10" ? "0" : modelData
                        description: "Workspace " + modelData
                        hint: description + " · Scroll to switch"
                        Accessible.selected: current
                        dimmed: !current && !workspace?.toplevels.values.length
                        onActivated: {
                            bar.dismissRequested();
                            Hypr.focusWorkspace(modelData);
                        }
                    }
                }
            }
        }

        BarButton {
            id: clock
            icon: false
            anchors.centerIn: parent
            text: Clock.time
            tooltip: tip
            menu: "calendar"
            description: "Calendar, " + text
            hint: Qt.formatDateTime(Clock.date, "dddd, d MMMM yyyy · HH:mm") + "\nRight-click to switch format"
            acceptedButtons: Qt.LeftButton | Qt.RightButton
            onActivated: bar.calendarRequested(panel.screen)
            onSecondaryActivated: Clock.alternate = !Clock.alternate
        }

        Row {
            anchors.right: parent.right
            anchors.rightMargin: 8

            BarButton {
                readonly property var adapter: Bluetooth.defaultAdapter
                readonly property bool canToggle: adapter?.state === BluetoothAdapterState.Enabled
                    || adapter?.state === BluetoothAdapterState.Disabled
                tooltip: tip
                text: ""
                menu: "bluetooth"
                description: "Bluetooth settings"
                hint: !adapter ? "No Bluetooth adapter" : !canToggle ? "Bluetooth unavailable"
                    : "Bluetooth " + (adapter.enabled ? "on" : "off") + " · Right-click to toggle"
                dimmed: !adapter?.enabled
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onActivated: bar.bluetoothRequested(panel.screen)
                onSecondaryActivated: if (canToggle) adapter.enabled = !adapter.enabled
            }

            BarButton {
                text: Audio.muted || Audio.volume <= 0 ? "󰖁" : Audio.volume < 0.5 ? "󰖀" : "󰕾"
                tooltip: tip
                menu: "audio"
                description: (Audio.muted ? "Muted · " : "Volume ") + Math.round(Audio.volume * 100) + "%"
                hint: Audio.ready ? description + "\nScroll for volume · Right-click to " + (Audio.muted ? "unmute" : "mute")
                    : "No audio output"
                acceptedButtons: Qt.LeftButton | Qt.RightButton
                onActivated: bar.audioRequested(panel.screen)
                onSecondaryActivated: Audio.toggleMute()

                BarWheel {
                    onStepped: steps => Audio.setVolume(Math.max(0, Math.min(100, Math.round(Audio.volume * 100) + steps * 5)) / 100)
                }
            }

            BarButton {
                text: Wifi.connected ? "󰤨" : "󰤮"
                tooltip: tip
                menu: "wifi"
                description: "Wi-Fi settings"
                hint: !Wifi.device ? "No Wi-Fi adapter" : !Wifi.radioOn ? "Wi-Fi off"
                    : Wifi.connected ? "Wi-Fi connected" : "Wi-Fi disconnected"
                dimmed: !Wifi.connected
                onActivated: bar.wifiRequested(panel.screen)
            }

            BarButton {
                text: "󰍹"
                tooltip: tip
                menu: "display"
                description: "Display brightness"
                hint: {
                    if (!containsMouse)
                        return "";
                    const output = panel.screen.name;
                    let status = output;
                    if (Brightness.output === output) {
                        if (Brightness.busy)
                            status += " · Adjusting…";
                        else if (Brightness.error)
                            status += " · " + Brightness.error;
                        else if (Brightness.percent >= 0)
                            status += " · " + Brightness.percent + "%";
                    }
                    return status + "\nScroll for brightness · Click for display settings";
                }
                onActivated: bar.displayRequested(panel.screen)

                BarWheel {
                    onStepped: steps => Brightness.adjust(panel.screen.name, steps)
                }
            }
        }
    }
}
