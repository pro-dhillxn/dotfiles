pragma Singleton
import Quickshell
import Quickshell.Io

Singleton {
    id: appearance

    readonly property string schema: "org.gnome.desktop.interface"
    readonly property string key: "color-scheme"
    readonly property bool light: mode === "prefer-light"
    readonly property bool busy: writer.running
    property string mode: "default"
    property bool ready: false
    property string error: ""
    property bool refreshQueued: false

    function refresh() {
        if (reader.running)
            refreshQueued = true;
        else
            reader.running = true;
    }

    function setLight(lightMode) {
        const requested = lightMode ? "prefer-light" : "prefer-dark";
        if (busy || mode === requested)
            return;

        error = "";
        writer.exec(["gsettings", "set", schema, key, requested]);
    }

    Process {
        id: monitor
        command: ["gsettings", "monitor", appearance.schema, appearance.key]
        running: true
        onStarted: appearance.refresh()
        stdout: SplitParser { onRead: appearance.refresh() }
    }

    Process {
        id: reader
        command: ["gsettings", "get", appearance.schema, appearance.key]
        running: true
        stdout: StdioCollector { id: preference }
        onExited: (code, status) => {
            if (code === 0 && status === 0)
                appearance.mode = preference.text.trim().replace(/^'|'$/g, "");
            appearance.ready = true;
            if (appearance.refreshQueued) {
                appearance.refreshQueued = false;
                Qt.callLater(appearance.refresh);
            }
        }
    }

    Process {
        id: writer
        onExited: (code, status) => {
            if (code !== 0 || status !== 0)
                appearance.error = "Could not change the desktop appearance.";
            appearance.refresh();
        }
    }
}
