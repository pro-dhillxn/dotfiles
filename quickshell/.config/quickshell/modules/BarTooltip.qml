import Quickshell
import QtQuick
import qs.services

// One delayed, non-focusable popup per bar, shared by all its buttons.
PopupWindow {
    id: tip
    property Item target: null
    required property string openMenu
    onOpenMenuChanged: {
        if (openMenu && target?.menu === openMenu)
            dismiss(target);
    }

    function request(button) {
        if (openMenu && button.menu === openMenu)
            return;
        delay.restart();
        target = button;
    }

    function dismiss(button) {
        if (target === button) {
            target = null;
            delay.stop();
        }
    }

    Timer { id: delay; interval: 450 }
    visible: target !== null && target.containsMouse && !delay.running && label.text.length > 0
    color: Theme.bg
    implicitWidth: Math.min(label.implicitWidth + 20, anchor.window.width - 16)
    implicitHeight: label.implicitHeight + 12
    anchor {
        edges: Edges.Top | Edges.Left
        gravity: Edges.Bottom | Edges.Right
        adjustment: PopupAdjustment.Slide
        rect.width: 1
        rect.height: 1
        rect.y: Theme.barHeight + 6
        onAnchoring: {
            if (!tip.target)
                return;
            const x = tip.target.mapToItem(tip.anchor.window.contentItem, tip.target.width / 2, 0).x;
            tip.anchor.rect.x = Math.max(8, Math.min(Math.round(x - tip.implicitWidth / 2),
                tip.anchor.window.width - tip.implicitWidth - 8));
        }
    }

    Rectangle {
        anchors.fill: parent
        color: "transparent"
        border.color: Theme.outline
        Text {
            id: label
            anchors.centerIn: parent
            width: parent.width - 20
            text: tip.target?.hint ?? ""
            textFormat: Text.PlainText
            elide: Text.ElideRight
            horizontalAlignment: Text.AlignHCenter
            font.family: Theme.font
            font.pixelSize: Theme.fontSize
            color: Theme.fg
        }
    }
}
