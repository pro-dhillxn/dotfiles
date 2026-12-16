import Quickshell
import Quickshell.Io

PickerPopup {
    id: launcher
    popupNamespace: "qs-launcher"
    preferredWidth: 480
    preferredHeight: 448 // Seven results plus search and padding.

    picker: PickerView {
        id: appPicker
        titleSize: 14
        wrapNavigation: true
        placeholder: "Search applications…"
        emptyMessage: "No matching applications"
        results: launcher._results(DesktopEntries.applications.values, query)
        titleFor: entry => entry.name
        subtitleFor: entry => entry.genericName
        iconFor: entry => launcher._iconSource(entry.icon)
        onChosen: entry => {
            if (entry.runInTerminal) {
                const terminal = Quickshell.env("QS_TERMINAL");
                if (!terminal) {
                    appPicker.statusMessage = "No terminal configured (QS_TERMINAL).";
                    return;
                }

                const execArg = Quickshell.env("QS_TERMINAL_EXEC_ARG");
                const command = execArg ? [terminal, execArg] : [terminal];
                Quickshell.execDetached({
                    command: command.concat(Array.from(entry.command)),
                    workingDirectory: entry.workingDirectory
                });
            } else {
                entry.execute();
            }
            launcher.visible = false;
        }
    }

    // Resolve a desktop-entry icon (theme name or absolute path) to an Image source.
    function _iconSource(icon) {
        const fallback = "application-x-executable";
        if (!icon || icon.length === 0)
            return Quickshell.iconPath(fallback);
        if (icon.startsWith("/"))
            return "file://" + icon;
        return Quickshell.iconPath(icon, fallback);
    }

    function _results(entries, query) {
        const exact = [];
        const prefixes = [];
        const fuzzy = [];
        for (const entry of entries) {
            if (entry.noDisplay)
                continue;

            const name = entry.name.toLowerCase();
            if (name === query)
                exact.push(entry);
            else if (name.startsWith(query))
                prefixes.push(entry);
            else if (_fuzzy(query, name))
                fuzzy.push(entry);
        }

        const byName = (a, b) => a.name.localeCompare(b.name);
        return exact.sort(byName).concat(prefixes.sort(byName), fuzzy.sort(byName));
    }

    function _fuzzy(query, text) {
        let qi = 0;
        for (let ti = 0; ti < text.length && qi < query.length; ti++) {
            if (text[ti] === query[qi])
                qi++;
        }
        return qi === query.length;
    }
}
