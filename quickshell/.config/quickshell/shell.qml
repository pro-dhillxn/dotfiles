// Quickshell — shell entry point.
//
// Loads the top bar, volume OSD, notifications, launchers, and Quick Settings.
// IpcHandler is declared FIRST (before any window) per Quickshell #1411.
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import qs.modules

ShellRoot {
    id: shell

    function toggleSettings(view, targetScreen) {
        if (!targetScreen) {
            const screens = Quickshell.screens;
            targetScreen = screens.find(screen => screen.name === Hyprland.focusedMonitor?.name) ?? screens[0];
        }
        if (targetScreen) {
            launcher.visible = false;
            clipboardLauncher.visible = false;
            calendar.visible = false;
            settings.toggleFor(targetScreen, view);
        }
    }

    // Must be declared before any window (Quickshell #1411).
    IpcHandler {
        target: "launcher"
        function toggle() {
            clipboardLauncher.visible = false;
            settings.visible = false;
            calendar.visible = false;
            launcher.visible = !launcher.visible;
        }
    }

    IpcHandler {
        target: "clipboard"
        function toggle() {
            launcher.visible = false;
            settings.visible = false;
            calendar.visible = false;
            clipboardLauncher.visible = !clipboardLauncher.visible;
        }
    }

    IpcHandler {
        target: "settings"
        function toggle() {
            shell.toggleSettings("audio");
        }
    }

    IpcHandler {
        target: "wifi"
        function toggle() {
            shell.toggleSettings("wifi");
        }
    }

    IpcHandler {
        target: "bluetooth"
        function toggle() {
            shell.toggleSettings("bluetooth");
        }
    }

    Launcher {
        id: launcher
    }
    ClipboardLauncher {
        id: clipboardLauncher
    }
    Bar {
        onAudioRequested: screen => shell.toggleSettings("audio", screen)
        onWifiRequested: screen => shell.toggleSettings("wifi", screen)
        onBluetoothRequested: screen => shell.toggleSettings("bluetooth", screen)
        onDisplayRequested: screen => shell.toggleSettings("display", screen)
        onCalendarRequested: screen => {
            launcher.visible = false;
            clipboardLauncher.visible = false;
            settings.visible = false;
            calendar.toggleFor(screen);
        }
    }
    SettingsPopup {
        id: settings
    }
    CalendarPopup {
        id: calendar
    }
    Osd {}
    Notifs {}
}
