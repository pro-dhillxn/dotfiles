pragma Singleton
import QtQuick
import Quickshell
import Quickshell.Io

Singleton {
    id: nightLight
    readonly property int minimumTemperature: 2700
    readonly property int maximumTemperature: 6500
    readonly property bool enabled: phase === "on" || phase === "stopping"
    readonly property bool busy: phase === "starting" || phase === "stopping"
    readonly property bool updating: applyingTemperature !== 0
    property int temperature: 4500
    property string error: ""
    property string phase: "off"
    property string detail: ""
    property int appliedTemperature: 0
    property int applyingTemperature: 0

    function toggle() {
        if (busy || updating)
            return;

        error = "";
        detail = "";
        if (enabled) {
            phase = "stopping";
            stopTimeout.restart();
            backend.running = false;
        } else {
            phase = "starting";
            backend.exec(["hyprsunset", "--temperature", String(temperature)]);
        }
    }

    function setTemperature(value) {
        const next = Math.max(minimumTemperature, Math.min(maximumTemperature, Math.round(value)));
        if (busy || next === temperature)
            return;
        temperature = next;
        applyTemperature();
    }

    function applyTemperature() {
        if (phase !== "on" || updating || temperature === appliedTemperature)
            return;
        error = "";
        applyingTemperature = temperature;
        writer.exec(["timeout", "--kill-after=1s", "2s", "hyprctl", "hyprsunset", "temperature", String(applyingTemperature)]);
    }

    function finishTemperature(ok) {
        const attempted = applyingTemperature;
        applyingTemperature = 0;
        if (phase !== "on")
            return;
        if (ok) {
            appliedTemperature = attempted;
        } else if (temperature === attempted) {
            temperature = appliedTemperature;
            error = "Could not change the Night Light temperature.";
        }
        // If another gesture finished during the request, apply only its latest value.
        Qt.callLater(nightLight.applyTemperature);
    }

    // Hyprland restores the default color matrix when this client disconnects.
    // Keep ownership here so closing Display settings doesn't stop the filter.
    Process {
        id: backend
        stdout: SplitParser {
            // Hyprsunset reports compositor and CTM ownership errors on stdout.
            onRead: line => {
                if (line.startsWith("✖ "))
                    nightLight.detail = line.slice(2).trim();
            }
        }
        onStarted: {
            nightLight.appliedTemperature = nightLight.temperature;
            nightLight.phase = "on";
        }
        onExited: {
            stopTimeout.stop();
            if (nightLight.phase !== "stopping")
                nightLight.error = nightLight.detail || "Night Light stopped unexpectedly.";
            nightLight.phase = "off";
        }
        onRunningChanged: {
            // A failed exec emits runningChanged, not exited.
            if (!running && nightLight.phase === "starting") {
                nightLight.error = "Could not start hyprsunset. Make sure it is installed.";
                nightLight.phase = "off";
            }
        }
    }

    Process {
        id: writer
        stdout: StdioCollector { id: reply }
        onExited: (code, status) => nightLight.finishTemperature(code === 0 && status === 0 && reply.text.trim() === "ok")
        onRunningChanged: {
            if (!running && nightLight.updating)
                nightLight.finishTemperature(false);
        }
    }

    Timer {
        id: stopTimeout
        interval: 2000
        // If a stuck backend ignores SIGTERM, close its Wayland connection anyway.
        onTriggered: backend.signal(9)
    }
}
