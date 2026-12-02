import Quickshell
import Quickshell.Hyprland
import Quickshell.Wayland
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts
import qs.services

PanelWindow {
    id: popup

    visible: false
    WlrLayershell.namespace: "qs-calendar"
    WlrLayershell.layer: WlrLayer.Overlay
    anchors.top: true
    margins.top: Theme.barHeight + 8
    exclusionMode: ExclusionMode.Ignore
    focusable: true
    color: "transparent"
    implicitWidth: Math.min(300, Math.max(1, (screen?.width ?? 316) - 16))
    implicitHeight: (content.item?.implicitHeight ?? 0) + 24

    function toggleFor(targetScreen) {
        if (visible && screen === targetScreen) {
            visible = false;
        } else {
            screen = targetScreen;
            visible = true;
        }
    }

    HyprlandFocusGrab {
        windows: [popup]
        active: popup.visible
        onCleared: popup.visible = false
    }

    Rectangle {
        anchors.fill: parent
        radius: 10
        color: Theme.bg
        border.width: 1
        border.color: Theme.muted

        Loader {
            id: content
            anchors.top: parent.top
            anchors.left: parent.left
            anchors.right: parent.right
            anchors.margins: 12
            active: popup.visible
            onLoaded: item.forceActiveFocus(Qt.TabFocusReason)

            sourceComponent: ColumnLayout {
                id: calendar
                property date displayedDate: Clock.date
                spacing: 8

                function changeMonth(step) {
                    const date = new Date(displayedDate.getTime());
                    date.setDate(1);
                    date.setMonth(date.getMonth() + step);
                    displayedDate = date;
                }

                Keys.onLeftPressed: changeMonth(-1)
                Keys.onRightPressed: changeMonth(1)
                Keys.onEscapePressed: popup.visible = false

                RowLayout {
                    Layout.fillWidth: true
                    spacing: 8

                    SettingsButton {
                        text: "‹"
                        Accessible.name: "Previous month"
                        onClicked: calendar.changeMonth(-1)
                    }

                    Text {
                        Layout.fillWidth: true
                        text: monthGrid.title
                        textFormat: Text.PlainText
                        horizontalAlignment: Text.AlignHCenter
                        elide: Text.ElideRight
                        color: Theme.fg
                        font.family: Theme.barFont
                        font.pixelSize: 15
                        font.weight: Font.DemiBold
                    }

                    SettingsButton {
                        text: "›"
                        Accessible.name: "Next month"
                        onClicked: calendar.changeMonth(1)
                    }
                }

                DayOfWeekRow {
                    Layout.fillWidth: true
                    Layout.preferredHeight: 18
                    locale: monthGrid.locale
                    padding: 0
                    spacing: 0

                    delegate: Text {
                        required property string shortName
                        text: shortName
                        horizontalAlignment: Text.AlignHCenter
                        verticalAlignment: Text.AlignVCenter
                        color: Theme.accent
                        font.family: Theme.barFont
                        font.pixelSize: 12
                    }
                }

                MonthGrid {
                    id: monthGrid
                    Layout.fillWidth: true
                    Layout.preferredHeight: 168
                    month: calendar.displayedDate.getMonth()
                    year: calendar.displayedDate.getFullYear()
                    padding: 0
                    spacing: 0

                    delegate: Item {
                        id: dayCell
                        required property var model
                        readonly property bool currentMonth: model.month === monthGrid.month
                        readonly property bool today: model.year === Clock.date.getFullYear()
                            && model.month === Clock.date.getMonth() && model.day === Clock.date.getDate()

                        Rectangle {
                            anchors.centerIn: parent
                            width: 24
                            height: 24
                            radius: 12
                            visible: dayCell.today && dayCell.currentMonth
                            color: Theme.accent
                        }

                        Text {
                            anchors.centerIn: parent
                            text: monthGrid.locale.toString(dayCell.model.date, "d")
                            color: dayCell.today && dayCell.currentMonth ? Theme.bg
                                : dayCell.currentMonth ? Theme.fg : Theme.muted
                            font.family: Theme.barFont
                            font.pixelSize: 13
                            font.bold: dayCell.today && dayCell.currentMonth
                        }
                    }
                }
            }
        }
    }
}
