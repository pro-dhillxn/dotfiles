import Quickshell.Io
import QtQuick
import QtQuick.Layouts
import qs.services

// Read a snapshot only when this page opens. No polling or helper processes.
ColumnLayout {
    id: info
    spacing: Theme.spacing + 4
    function focusInitialControl() { forceActiveFocus(Qt.TabFocusReason); }

    FileView { id: kernel; path: "/proc/sys/kernel/osrelease" }
    FileView { id: uptime; path: "/proc/uptime" }
    FileView { id: memory; path: "/proc/meminfo" }

    readonly property string elapsed: {
        const minutes = Math.floor(parseFloat(uptime.text()) / 60);
        return isNaN(minutes) ? "—" : Math.floor(minutes / 60) + "h " + minutes % 60 + "m";
    }
    readonly property string usage: {
        const data = memory.text();
        const total = Number(data.match(/^MemTotal:\s+(\d+)/m)?.[1]);
        const available = Number(data.match(/^MemAvailable:\s+(\d+)/m)?.[1]);
        return !total || isNaN(available) ? "—" : ((total - available) / 1048576).toFixed(1)
            + " / " + (total / 1048576).toFixed(1) + " GiB";
    }

    Repeater {
        model: [
            ["OS", "Arch Linux"], ["Kernel", kernel.text().trim() || "—"],
            ["WM", "Hyprland"], ["Shell", "Quickshell"],
            ["Uptime", info.elapsed], ["Memory", info.usage]
        ]
        RowLayout {
            id: row
            required property var modelData
            Layout.fillWidth: true
            Text {
                text: row.modelData[0]
                font.family: Theme.font
                font.pixelSize: Theme.fontSize + 2
                color: Theme.secondary
            }
            Text {
                Layout.fillWidth: true
                horizontalAlignment: Text.AlignRight
                elide: Text.ElideRight
                text: row.modelData[1]
                font.family: Theme.font
                font.pixelSize: Theme.fontSize + 2
                color: Theme.fg
            }
        }
    }
}
