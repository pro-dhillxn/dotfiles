import QtQuick
import qs.services

SettingsButton {
    id: button
    property bool opensPage: false
    implicitHeight: 40
    font.pixelSize: Theme.fontSize + 2

    // Follow the same focus links as the arrow keys. Unhandled Left/H bubbles
    // up to the menu; Right/L may open a page but never runs a session action.
    Keys.onPressed: event => {
        if (event.modifiers !== Qt.NoModifier)
            return;
        let target;
        switch (event.key) {
        case Qt.Key_J: target = button.KeyNavigation.down; break;
        case Qt.Key_K: target = button.KeyNavigation.up; break;
        case Qt.Key_H: target = button.KeyNavigation.left; break;
        case Qt.Key_L:
        case Qt.Key_Right:
            if (opensPage) {
                event.accepted = true;
                if (!event.isAutoRepeat)
                    clicked();
                return;
            }
            target = button.KeyNavigation.right;
            break;
        default: return;
        }
        if (target) {
            event.accepted = true;
            target.forceActiveFocus(Qt.TabFocusReason);
        }
    }
}
