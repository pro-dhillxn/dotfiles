import QtQuick

// A mouse notch is 120 units. Accumulate smaller touchpad deltas per gesture.
WheelHandler {
    target: null
    acceptedDevices: PointerDevice.Mouse | PointerDevice.TouchPad
    property int remainder: 0
    signal stepped(int steps)

    onActiveChanged: if (!active) remainder = 0
    onWheel: event => {
        const delta = remainder + event.angleDelta.y;
        const steps = Math.trunc(delta / 120);
        remainder = delta % 120;
        if (steps !== 0)
            stepped(steps);
    }
}
