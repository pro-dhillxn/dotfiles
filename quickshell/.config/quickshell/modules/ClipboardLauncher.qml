pragma ComponentBehavior: Bound
import Quickshell
import QtQuick
import QtQuick.Layouts
import qs.services

PickerPopup {
    id: launcher
    popupNamespace: "qs-clipboard"
    preferredWidth: 875
    preferredHeight: 600

    ClipboardHistory {
        id: clipboard
        onCopied: launcher.visible = false
    }

    picker: PickerView {
        id: historyPicker
        titleSize: 14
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
            visible: clipboard.entries.length > 0
            text: "Clear history"
            flat: true
            focusPolicy: Qt.NoFocus
            onClicked: clipboard.clear()
        }

        // Only the selected entry gets a full preview, and only while the picker is open.
        preview: ColumnLayout {
            id: pane
            readonly property var entry: historyPicker.selectedEntry
            readonly property bool hasPreview: !!entry?.label && entry.mime !== "image/webp"
            spacing: 8

            Flickable {
                id: scroll
                Layout.fillWidth: true
                Layout.fillHeight: true
                visible: !pane.hasPreview
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                contentWidth: width
                contentHeight: previewText.implicitHeight

                Text {
                    id: previewText
                    width: scroll.width
                    text: pane.entry?.label ? (pane.hasPreview ? "" : "Preview unavailable for " + pane.entry.label)
                        : pane.entry?.data ?? ""
                    textFormat: Text.PlainText
                    wrapMode: Text.Wrap
                    font.family: Theme.font
                    font.pixelSize: 14
                    color: Theme.fg
                    onTextChanged: scroll.contentY = 0
                }
            }

            Image {
                Layout.fillWidth: true
                Layout.fillHeight: true
                Layout.minimumWidth: 0
                Layout.minimumHeight: 0
                visible: pane.hasPreview
                source: pane.hasPreview ? historyPicker.iconFor(pane.entry) : ""
                sourceSize: Qt.size(Math.max(1, width), Math.max(1, height))
                fillMode: Image.PreserveAspectFit
                verticalAlignment: Image.AlignTop
                asynchronous: true
                cache: false
            }

            RowLayout {
                Layout.alignment: Qt.AlignRight
                visible: pane.entry !== null
                spacing: 6

                SettingsButton {
                    text: "Remove"
                    flat: true
                    focusPolicy: Qt.NoFocus
                    onClicked: historyPicker.removeSelection()
                }
                SettingsButton {
                    text: "Copy"
                    focusPolicy: Qt.NoFocus
                    onClicked: historyPicker.chosen(pane.entry)
                }
            }
        }
    }
}
