// Quickshell — notifications.
//
// Quickshell IS the notification daemon here: this NotificationServer owns
// org.freedesktop.Notifications, so no separate notify daemon is needed.
// Incoming notifications are marked tracked (so they surface in
// trackedNotifications) and rendered as a stack in the top-right, below the bar.
// Left-click invokes the default action if present; right-click always dismisses.
// Every new notification also chimes, so task completions are audible
// even when away from the seat.
import Quickshell
import Quickshell.Wayland
import Quickshell.Services.Notifications
import QtQuick
import qs.services

Scope {
    NotificationServer {
        id: server
        keepOnReload: true
        bodySupported: true
        actionsSupported: true
        readonly property string soundFile: "/usr/share/sounds/freedesktop/stereo/message-new-instant.oga"
        onNotification: (notification) => {
            notification.tracked = true
            Quickshell.execDetached(["paplay", soundFile])
        }
    }

    Variants {
        model: Quickshell.screens
        PanelWindow {
            required property var modelData
            screen: modelData
            WlrLayershell.namespace: "qs-notifications"
            anchors { top: true; right: true }
            margins { top: Theme.barHeight + 8; right: 8 }
            exclusionMode: ExclusionMode.Ignore
            color: "transparent"
            implicitWidth: Math.min(352, Math.max(1, modelData.width - 16))
            implicitHeight: Math.max(1, col.implicitHeight)
            visible: rep.count > 0

            Column {
                id: col
                width: parent.width
                spacing: Theme.spacing
                Repeater {
                    id: rep
                    model: server.trackedNotifications
                    Rectangle {
                        id: card
                        required property var modelData
                        width: col.width
                        height: details.implicitHeight + 24
                        radius: Theme.notificationRadius
                        color: Theme.bg
                        border.width: 1
                        border.color: Theme.muted

                        // Auto-dismiss: honour the sender's expiry (ms), else 4 s;
                        // a 0 expiry means "persistent" -> keep an hour.
                        property bool _persistent: (modelData.expireTimeout ?? 0) === 0
                        Timer {
                            interval: card._persistent ? 3600000 : Math.max(4000, modelData.expireTimeout)
                            running: true
                            onTriggered: card.modelData.expire()
                        }

                        Column {
                            id: details
                            x: 12
                            y: 12
                            width: Math.max(0, parent.width - 24)
                            spacing: 4
                            Text {
                                width: parent.width
                                visible: text.length > 0
                                elide: Text.ElideRight
                                textFormat: Text.PlainText
                                text: card.modelData.appName
                                color: Theme.accent
                                font.family: Theme.font
                                font.pixelSize: 12
                                font.bold: true
                            }
                            Text {
                                width: parent.width
                                visible: text.length > 0
                                elide: Text.ElideRight
                                textFormat: Text.PlainText
                                text: card.modelData.summary
                                color: Theme.fg
                                font.family: Theme.font
                                font.pixelSize: 14
                                font.bold: true
                            }
                            Text {
                                width: parent.width
                                visible: text.length > 0
                                wrapMode: Text.Wrap
                                maximumLineCount: 3
                                elide: Text.ElideRight
                                textFormat: Text.PlainText
                                text: card.modelData.body
                                color: Theme.fg
                                font.family: Theme.font
                                font.pixelSize: 12
                            }
                        }
                        MouseArea {
                            anchors.fill: parent
                            acceptedButtons: Qt.LeftButton | Qt.RightButton
                            onClicked: mouse => {
                                const action = card.modelData.actions.find(a => a.identifier === "default")
                                if (mouse.button === Qt.LeftButton && action) action.invoke()
                                else card.modelData.dismiss()
                            }
                        }
                    }
                }
            }
        }
    }
}
