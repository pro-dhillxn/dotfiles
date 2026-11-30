pragma Singleton
import Quickshell
import Quickshell.Networking

Singleton {
    readonly property WifiDevice device: Networking.devices.values.find(device =>
        device.type === DeviceType.Wifi && device.nmManaged) ?? null
    readonly property bool radioOn: Networking.wifiEnabled && Networking.wifiHardwareEnabled
    readonly property bool connected: device?.connected ?? false
}
