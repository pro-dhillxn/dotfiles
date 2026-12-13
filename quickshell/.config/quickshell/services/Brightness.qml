pragma Singleton
import QtQuick
import Quickshell
import Quickshell.Io

Singleton {
    id: brightness
    property string output: ""
    property int percent: -1
    property string error: ""
    property bool busy: false
    property string pendingOutput: ""

    function refresh(target) {
        pendingOutput = busy && target === output ? "" : target;
        runPending();
    }

    function runPending() {
        if (busy || !pendingOutput)
            return;
        const target = pendingOutput;
        pendingOutput = "";
        run(target, null);
    }

    function setPercent(target, value) {
        if (!busy && output === target && percent >= 0 && value !== percent)
            run(target, value);
    }

    function run(target, value) {
        busy = true;
        output = target;
        error = "";
        if (value === null)
            percent = -1;
        const command = ["timeout", "10s", "bash", Quickshell.shellDir + "/scripts/display-brightness.sh", target];
        if (value !== null)
            command.push(String(value));
        worker.exec(command);
    }

    // The write can finish even if its caller closes Quick Settings.
    Process {
        id: worker
        stdout: StdioCollector { id: result }
        stderr: StdioCollector { id: detail }
        onExited: (code, status) => {
            const text = result.text.trim();
            if (code === 0 && status === 0 && /^(?:[0-9]{1,2}|100)$/.test(text)) {
                brightness.percent = Number(text);
            } else {
                brightness.percent = -1;
                brightness.error = code === 124 ? "Brightness request timed out."
                    : detail.text.trim() || "Could not control brightness on " + brightness.output + ".";
            }
            brightness.busy = false;
            if (brightness.pendingOutput)
                Qt.callLater(brightness.runPending);
        }
    }
}
