// Quickshell — clock service. Re-formats whenever the SystemClock ticks.
pragma Singleton
import Quickshell
import QtQuick

Singleton {
    readonly property date date: _clock.date
    readonly property string time: Qt.formatDateTime(date, "ddd MMM dd - HH:mm")
    SystemClock {
        id: _clock
        precision: SystemClock.Minutes
    }
}
