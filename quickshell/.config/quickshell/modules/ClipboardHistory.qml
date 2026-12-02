import Quickshell
import Quickshell.Io

Scope {
    id: history

    property var entries: []
    property string copyError: ""
    readonly property bool watchingText: textWatcher.running
    readonly property bool watchingImages: imageWatcher.running
    readonly property int maxEntries: 50
    readonly property int maxImageBytes: 8 * 1024 * 1024
    readonly property string helper: Quickshell.shellDir + "/scripts/clipboard-record.py"

    signal copied()

    function clear() {
        entries = [];
        copyError = "";
    }

    function remove(entry) {
        entries = entries.filter(previous => previous.key !== entry.key);
    }

    function copy(entry) {
        if (writer.running)
            return;

        copyError = "";
        writer.command = entry.label
            ? ["python3", helper, "restore", entry.mime]
            : ["wl-copy", "--type", entry.mime];
        writer.pendingData = entry.data;
        writer.stdinEnabled = true;
        writer.running = true;
    }

    function addRecord(line) {
        const entry = JSON.parse(line);
        if (entries[0]?.key === entry.key)
            return;

        let imageBytes = 0;
        const recent = [entry, ...entries.filter(previous => previous.key !== entry.key)];
        entries = recent.filter(previous => {
            if (!previous.label)
                return true;
            if (imageBytes + previous.size > maxImageBytes)
                return false;
            imageBytes += previous.size;
            return true;
        }).slice(0, maxEntries);
    }

    Process {
        id: textWatcher
        command: ["wl-paste", "--type", "text", "--watch", "python3", history.helper, "text"]
        running: true
        stdout: SplitParser { onRead: line => history.addRecord(line) }
    }

    Process {
        id: imageWatcher
        command: ["wl-paste", "--type", "image", "--watch", "python3", history.helper, "image"]
        running: true
        stdout: SplitParser { onRead: line => history.addRecord(line) }
    }

    Process {
        id: writer
        property string pendingData: ""

        onStarted: {
            write(pendingData);
            pendingData = "";
            stdinEnabled = false;
        }
        onExited: (code, status) => {
            pendingData = "";
            if (code === 0 && status === 0)
                history.copied();
            else
                history.copyError = "Could not copy to the clipboard";
        }
    }
}
