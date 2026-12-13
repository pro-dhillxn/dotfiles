import QtQuick
import QtQuick.Layouts

ListView {
    signal chosen(int index)
    Layout.fillWidth: true
    Layout.preferredHeight: Math.min(contentHeight, 240)
    clip: true
    spacing: 2
    activeFocusOnTab: true
    keyNavigationEnabled: true
    boundsBehavior: Flickable.StopAtBounds

    function activateCurrent() {
        if (currentIndex >= 0 && currentIndex < count)
            chosen(currentIndex);
    }

    Keys.onReturnPressed: activateCurrent()
    Keys.onEnterPressed: activateCurrent()
    Keys.onSpacePressed: activateCurrent()
    Keys.onPressed: event => {
        if (event.modifiers !== Qt.NoModifier)
            return;
        if (event.key === Qt.Key_J)
            incrementCurrentIndex();
        else if (event.key === Qt.Key_K)
            decrementCurrentIndex();
        else
            return;
        event.accepted = true;
    }
}
