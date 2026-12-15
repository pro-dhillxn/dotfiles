pragma ComponentBehavior: Bound
import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import QtQuick.Controls.Basic
import QtQuick.Layouts
import qs.services

PanelWindow {
    id: popup
    required property list<PanelWindow> barWindows
    readonly property int inset: Theme.padding + frame.border.width

    visible: false
    WlrLayershell.namespace: "qs-calendar"
    WlrLayershell.layer: WlrLayer.Overlay
    anchors.top: true
    margins.top: Theme.barHeight + 8
    exclusionMode: ExclusionMode.Ignore
    focusable: true
    color: "transparent"
    implicitWidth: Math.min(380, Math.max(1, (screen?.width ?? 396) - 16))
    implicitHeight: content.implicitHeight + inset * 2

    function toggleFor(targetScreen) {
        if (visible && screen === targetScreen) {
            visible = false;
        } else {
            screen = targetScreen;
            visible = true;
        }
    }

    HyprlandFocusGrab {
        windows: [popup, ...popup.barWindows]
        active: popup.visible
        onCleared: popup.visible = false
    }

    Rectangle {
        id: frame
        anchors.fill: parent
        color: Theme.popupBackground
        radius: Theme.popupRadius
        border.width: Theme.borderWidth
        border.color: Theme.accent
    }

    PopupLoader {
        id: content
        anchors.top: parent.top
        anchors.left: parent.left
        anchors.right: parent.right
        anchors.margins: popup.inset
        active: popup.visible
        onLoaded: item.forceActiveFocus(Qt.TabFocusReason)

        sourceComponent: ColumnLayout {
            id: calendar
            property int monthOffset: 0
            readonly property date displayed: new Date(Clock.date.getFullYear(), Clock.date.getMonth() + monthOffset, 1)
            spacing: 12

            Keys.onLeftPressed: monthOffset--
            Keys.onRightPressed: monthOffset++
            Keys.onPressed: event => {
                if (event.key === Qt.Key_Home) {
                    monthOffset = 0;
                    event.accepted = true;
                }
            }
            Keys.onEscapePressed: popup.visible = false

            RowLayout {
                Layout.fillWidth: true
                spacing: 6

                Text {
                    Layout.preferredWidth: 28
                    Layout.rightMargin: 6
                    horizontalAlignment: Text.AlignHCenter
                    text: "󰃭"
                    color: Theme.fg
                    font.family: Theme.font
                    font.pixelSize: 24
                }

                ColumnLayout {
                    Layout.fillWidth: true
                    Layout.minimumWidth: 0
                    spacing: 2

                    Text {
                        Layout.fillWidth: true
                        text: monthGrid.title
                        elide: Text.ElideRight
                        color: Theme.fg
                        font.family: Theme.font
                        font.pixelSize: 14
                        font.bold: true
                    }
                    Text {
                        Layout.fillWidth: true
                        text: Qt.formatDateTime(Clock.date, "dddd, d MMM").toUpperCase()
                        elide: Text.ElideRight
                        color: Theme.secondary
                        font.family: Theme.font
                        font.pixelSize: 10
                        font.bold: true
                        font.letterSpacing: 1.2
                    }
                }

                SettingsButton {
                    text: "‹"
                    Accessible.name: "Previous month"
                    onClicked: calendar.monthOffset--
                }
                SettingsButton {
                    text: "Today"
                    flat: true
                    onClicked: calendar.monthOffset = 0
                }
                SettingsButton {
                    text: "›"
                    Accessible.name: "Next month"
                    onClicked: calendar.monthOffset++
                }
            }

            Rectangle {
                Layout.fillWidth: true
                implicitHeight: 1
                color: Theme.fg
                opacity: 0.2
            }

            GridLayout {
                Layout.fillWidth: true
                columns: 2
                columnSpacing: 6
                rowSpacing: 4

                Text {
                    Layout.preferredWidth: 26
                    text: "WK"
                    horizontalAlignment: Text.AlignHCenter
                    font.family: Theme.font
                    font.pixelSize: 10
                    color: Theme.secondary
                }

                DayOfWeekRow {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 18
                    locale: monthGrid.locale
                    padding: 0
                    spacing: 0
                    delegate: Text {
                        required property string shortName
                        text: shortName.toUpperCase()
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                        color: Theme.secondary
                        font.family: Theme.font
                        font.pixelSize: 10
                        font.bold: true
                    }
                }

                WeekNumberColumn {
                    Layout.preferredWidth: 26
                    Layout.fillHeight: true
                    month: monthGrid.month
                    year: monthGrid.year
                    locale: monthGrid.locale
                    padding: 0
                    spacing: 0
                    delegate: Text {
                        required property int weekNumber
                        text: weekNumber
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                        color: Theme.secondary
                        font.family: Theme.font
                        font.pixelSize: 10
                    }
                }

                MonthGrid {
                    id: monthGrid
                    Layout.fillWidth: true
                    Layout.preferredHeight: Math.min(192, Math.max(120, (popup.screen?.height ?? 600) - 182))
                    month: calendar.displayed.getMonth()
                    year: calendar.displayed.getFullYear()
                    padding: 0
                    spacing: 0

                    delegate: Rectangle {
                        required property var model
                        readonly property bool currentMonth: model.month === monthGrid.month
                        readonly property bool today: currentMonth && model.year === Clock.date.getFullYear()
                            && model.month === Clock.date.getMonth() && model.day === Clock.date.getDate()
                        color: today ? Theme.selection : "transparent"
                        border.width: today ? 1 : 0
                        border.color: Theme.accent
                        opacity: currentMonth ? 1 : 0.4

                        Text {
                            anchors.centerIn: parent
                            text: monthGrid.locale.toString(parent.model.date, "d")
                            color: parent.today ? Theme.accent : Theme.fg
                            font.family: Theme.font
                            font.pixelSize: Theme.fontSize
                            font.bold: parent.today
                        }
                    }
                }
            }
        }
    }
}
