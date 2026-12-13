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
    property var wheelDeltas: ({})

    // One relative DDC request per display after the wheel settles. The same
    // worker serializes it with slider commits, reads and earlier gestures.
    function adjust(target, steps) {
        if (!target || !steps)
            return;
        const delta = (wheelDeltas[target] ?? 0) + steps * 5;
        if (delta === 0)
            delete wheelDeltas[target];
        else
            wheelDeltas[target] = delta;
        settle.restart();
    }

    Timer {
        id: settle
        interval: 200
        onTriggered: brightness.runPending()
    }

    function refresh(target) {
        pendingOutput = busy && target === output ? "" : target;
        runPending();
    }

    function runPending() {
        if (busy || settle.running)
            return;
        // Finish wheel requests first so a panel opened on another monitor
        // during the debounce still receives its own reading last.
        const outputs = Object.keys(wheelDeltas);
        if (outputs.length) {
            const target = outputs[0];
            const delta = Math.max(-100, Math.min(100, wheelDeltas[target]));
            delete wheelDeltas[target];
            if (outputs.length === 1 && pendingOutput === target)
                pendingOutput = "";
            run(target, null, delta);
        } else if (pendingOutput) {
            const target = pendingOutput;
            pendingOutput = "";
            run(target, null);
        }
    }

    function setPercent(target, value) {
        if (!busy && output === target && percent >= 0 && value !== percent)
            run(target, value);
    }

    function run(target, value, delta = 0) {
        busy = true;
        output = target;
        error = "";
        if (value === null)
            percent = -1;
        const command = ["timeout", "10s", "bash", Quickshell.shellDir + "/scripts/display-brightness.sh", target];
        if (delta)
            command.push("--adjust", String(delta));
        else if (value !== null)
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
            Qt.callLater(brightness.runPending);
        }
    }
}
