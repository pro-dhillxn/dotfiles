// Quickshell — clock service. Re-formats whenever the SystemClock ticks.
pragma Singleton
import Quickshell
import QtQuick

Singleton {
    readonly property date date: _clock.date
    property bool alternate: false
    readonly property string time: alternate
        ? Qt.formatDateTime(date, "d MMMM") + " W" + String(isoWeek(date)).padStart(2, "0") + " " + date.getFullYear()
        : Qt.formatDateTime(date, "dddd, d MMM | HH:mm")

    // The week's Thursday determines its ISO year. Use UTC to avoid DST shifts.
    function isoWeek(day) {
        const thursday = new Date(Date.UTC(day.getFullYear(), day.getMonth(), day.getDate()));
        thursday.setUTCDate(thursday.getUTCDate() + 4 - (thursday.getUTCDay() || 7));
        const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
        return 1 + Math.floor((thursday.getTime() - jan1) / 604800000);
    }

    SystemClock {
        id: _clock
        precision: SystemClock.Minutes
    }
}
