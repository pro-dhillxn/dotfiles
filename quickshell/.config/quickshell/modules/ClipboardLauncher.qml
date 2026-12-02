import Quickshell
import QtQuick

PickerPopup {
    id: launcher
    popupNamespace: "qs-clipboard"

    ClipboardHistory {
        id: clipboard
        onCopied: launcher.visible = false
    }

    picker: PickerView {
        placeholder: "Search clipboard…"
        emptyMessage: !clipboard.watchingText && !clipboard.watchingImages ? "Clipboard watcher unavailable"
            : clipboard.entries.length === 0 ? "Clipboard history is empty"
            : "No matching clipboard entries"
        results: query ? clipboard.entries.filter(entry => (entry.label || entry.data).toLowerCase().includes(query))
            : clipboard.entries
        titleFor: entry => entry.label || (entry.data.slice(0, 200).replace(/\s+/g, " ").trim() || "Whitespace")
        subtitleFor: entry => entry.label ? Math.max(1, Math.round(entry.size / 1024)) + " KiB" : ""
        iconFor: entry => {
            if (!entry.label)
                return "";
            // The installed Qt image plugins do not include a WebP decoder.
            if (entry.mime === "image/webp")
                return Quickshell.iconPath("image-x-generic");
            return "data:" + entry.mime + ";base64," + entry.data;
        }
        iconWidth: 48
        iconHeight: 32
        cacheIcons: false
        statusMessage: clipboard.copyError
        onChosen: entry => clipboard.copy(entry)
        removeEntry: entry => clipboard.remove(entry)

        actions: SettingsButton {
            text: "Clear history"
            focusPolicy: Qt.NoFocus
            enabled: clipboard.entries.length > 0
            onClicked: clipboard.clear()
        }
    }
}
