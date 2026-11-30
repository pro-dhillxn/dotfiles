// Quickshell — shell entry point.
//
// Loads the top bar, volume OSD, notifications, and the launchers.
// IpcHandler is declared FIRST (before any window) per Quickshell #1411.
import Quickshell
import Quickshell.Io
import qs.modules

ShellRoot {
    // Must be declared before any window (Quickshell #1411).
    IpcHandler {
        target: "launcher"
        function toggle() {
            clipboardLauncher.visible = false;
            launcher.visible = !launcher.visible;
        }
    }

    IpcHandler {
        target: "clipboard"
        function toggle() {
            launcher.visible = false;
            clipboardLauncher.visible = !clipboardLauncher.visible;
        }
    }

    Launcher {
        id: launcher
    }
    ClipboardLauncher {
        id: clipboardLauncher
    }
    Bar {}
    Osd {}
    Notifs {}
}
