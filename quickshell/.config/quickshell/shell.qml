// Quickshell — shell entry point.
//
// Loads the top bar, volume OSD, notifications, launchers, and Quick Settings.
// IpcHandler is declared FIRST (before any window) per Quickshell #1411.
import Quickshell
import Quickshell.Hyprland
import Quickshell.Io
import qs.modules
import qs.services

ShellRoot {
    id: shell

    function focusedScreen() {
        const screens = Quickshell.screens;
        return screens.find(screen => screen.name === Hyprland.focusedMonitor?.name) ?? screens[0];
    }

    function toggleLauncher(targetScreen) {
        if (!targetScreen)
            return;
        clipboardLauncher.visible = false;
        settingsPopup.visible = false;
        calendar.visible = false;
        if (launcher.visible && launcher.screen === targetScreen) {
            launcher.visible = false;
        } else {
            launcher.screen = targetScreen;
            launcher.visible = true;
        }
    }

    function toggleSettings(view, targetScreen) {
        targetScreen = targetScreen ?? focusedScreen();
        if (targetScreen) {
            launcher.visible = false;
            clipboardLauncher.visible = false;
            calendar.visible = false;
            settingsPopup.toggleFor(targetScreen, view);
        }
    }

    // Must be declared before any window (Quickshell #1411).
    IpcHandler {
        target: "launcher"
        function toggle() {
            shell.toggleLauncher(shell.focusedScreen());
        }
    }

    IpcHandler {
        target: "clipboard"
        function toggle() {
            launcher.visible = false;
            settingsPopup.visible = false;
            calendar.visible = false;
            clipboardLauncher.visible = !clipboardLauncher.visible;
        }
    }

    IpcHandler {
        target: "system"
        function toggle() {
            shell.toggleSettings("system");
        }
    }

    IpcHandler {
        target: "settings"
        function toggle() {
            shell.toggleSettings("audio");
        }
    }

    IpcHandler {
        target: "display"
        function toggle() {
            shell.toggleSettings("display");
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

    IpcHandler {
        target: "theme"
        function list(): string { return Theme.ids.join(" "); }
        function current(): string { return Theme.current.id; }
        function set(name: string): string {
            return Theme.select(name) ? name : "Unknown theme. Choose: " + Theme.ids.join(", ");
        }
        function next(): string { return Theme.next(); }
    }

    Launcher {
        id: launcher
    }
    ClipboardLauncher {
        id: clipboardLauncher
    }
    Bar {
        id: bar
        openMenu: settingsPopup.visible ? settingsPopup.view : calendar.visible ? "calendar" : ""
        menuScreen: settingsPopup.visible ? settingsPopup.screen : calendar.screen
        onDismissRequested: {
            settingsPopup.visible = false;
            calendar.visible = false;
        }
        onSystemRequested: screen => shell.toggleSettings("system", screen)
        onAudioRequested: screen => shell.toggleSettings("audio", screen)
        onWifiRequested: screen => shell.toggleSettings("wifi", screen)
        onBluetoothRequested: screen => shell.toggleSettings("bluetooth", screen)
        onDisplayRequested: screen => shell.toggleSettings("display", screen)
        onCalendarRequested: screen => {
            launcher.visible = false;
            clipboardLauncher.visible = false;
            settingsPopup.visible = false;
            calendar.toggleFor(screen);
        }
    }
    SettingsPopup {
        id: settingsPopup
        barWindows: bar.instances
    }
    CalendarPopup {
        id: calendar
        barWindows: bar.instances
    }
    Osd {}
    Notifs {}
}
