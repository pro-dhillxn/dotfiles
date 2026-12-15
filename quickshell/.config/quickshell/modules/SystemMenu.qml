pragma ComponentBehavior: Bound
import Quickshell
import QtQuick
import QtQuick.Layouts
import qs.services

SettingsPage {
    id: menu
    signal dismissed()
    property int choice: -1
    readonly property var entries: [
        { name: "Appearance", icon: "󰔎", page: appearance },
        { name: "System Info", icon: "󰋼", page: info },
        { name: "Lock", icon: "", action: "lock" },
        { name: "Suspend", icon: "󰒲", action: "suspend" },
        { name: "Log Out", icon: "󰍃", question: "End your Hyprland session?", action: "logout" },
        { name: "Restart", icon: "󰜉", question: "Restart your computer?", action: "reboot" },
        { name: "Power Off", icon: "⏻", question: "Shut down your computer?", action: "poweroff" }
    ]
    readonly property var entry: entries[choice]
    title: entry?.name ?? "Arch Linux"
    glyph: entry?.icon ?? ""
    status: entry?.question ? "Confirm action" : choice < 0 ? Quickshell.env("USER") : "Arch Linux"
    showBack: choice >= 0
    onBackRequested: back()
    Keys.onEscapePressed: event => {
        if (showBack) back();
        else event.accepted = false;
    }

    function back() {
        const previous = choice;
        choice = -1;
        body.item?.focusRow(previous);
    }

    function run(action) {
        Quickshell.execDetached(["sh", Quickshell.shellDir + "/scripts/session-action.sh", action.action]);
        dismissed();
    }

    function focusInitialControl() {
        body.item?.focusInitialControl();
    }

    PopupLoader {
        id: body
        Layout.fillWidth: true
        sourceComponent: menu.choice < 0 ? home : menu.entry?.page ?? confirmation
        onLoaded: item.focusInitialControl()
    }

    Component {
        id: home
        ColumnLayout {
            spacing: 2
            function focusRow(index) { rows.itemAt(index)?.forceActiveFocus(Qt.TabFocusReason); }
            function focusInitialControl() { focusRow(0); }

            Repeater {
                id: rows
                model: menu.entries
                SettingsButton {
                    id: action
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    Layout.topMargin: index === 2 ? 12 : 0
                    flat: true
                    text: modelData.name
                    KeyNavigation.up: rows.itemAt(index - 1)
                    KeyNavigation.down: rows.itemAt(index + 1)
                    onClicked: {
                        if (modelData.page || modelData.question) menu.choice = index;
                        else menu.run(modelData);
                    }
                    Rectangle {
                        visible: action.index === 2
                        width: parent.width
                        height: 1
                        y: -7
                        color: Theme.outline
                    }
                    contentItem: RowLayout {
                        spacing: Theme.spacing
                        Text {
                            Layout.preferredWidth: 18
                            horizontalAlignment: Text.AlignHCenter
                            text: action.modelData.icon
                            font.family: Theme.font
                            font.pixelSize: Theme.fontSize + 2
                            color: action.modelData.action === "poweroff" ? Theme.error : Theme.accent
                        }
                        Text {
                            Layout.fillWidth: true
                            text: action.text
                            font: action.font
                            color: Theme.fg
                        }
                        Text {
                            visible: !!action.modelData.page
                            text: "›"
                            font: action.font
                            color: Theme.secondary
                        }
                    }
                }
            }
        }
    }

    Component { id: appearance; AppearanceControls {} }
    Component { id: info; SystemInfo {} }
    Component {
        id: confirmation
        ColumnLayout {
            spacing: Theme.spacing
            function focusInitialControl() { cancel.forceActiveFocus(Qt.TabFocusReason); }
            Text {
                Layout.fillWidth: true
                text: menu.entry?.question ?? ""
                wrapMode: Text.WordWrap
                font.family: Theme.font
                font.pixelSize: Theme.fontSize
                color: Theme.fg
            }
            RowLayout {
                Layout.fillWidth: true
                SettingsButton {
                    id: cancel
                    Layout.fillWidth: true
                    text: "Cancel"
                    KeyNavigation.right: confirm
                    onClicked: menu.back()
                }
                SettingsButton {
                    id: confirm
                    Layout.fillWidth: true
                    text: menu.title
                    onClicked: menu.run(menu.entry)
                }
            }
        }
    }
}
