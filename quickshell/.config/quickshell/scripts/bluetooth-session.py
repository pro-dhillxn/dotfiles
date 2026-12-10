"""Own a temporary BlueZ discovery session or an outgoing pairing agent."""

import json
import os
import sys

import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib


AGENT_INTERFACE = "org.bluez.Agent1"
AGENT_PATH = "/org/quickshell/PairingAgent"


def emit(event, **fields):
    print(json.dumps({"event": event, **fields}), flush=True)


class Canceled(dbus.DBusException):
    _dbus_error_name = "org.bluez.Error.Canceled"


class Rejected(dbus.DBusException):
    _dbus_error_name = "org.bluez.Error.Rejected"


class PairingAgent(dbus.service.Object):
    def __init__(self, bus, device_path):
        super().__init__(bus, AGENT_PATH)
        self.bluez = bus.get_name_owner("org.bluez")
        self.path = device_path
        self.request = None

    def verify(self, sender, device=None):
        if sender != self.bluez or (device is not None and device != self.path):
            raise Rejected("Unexpected pairing request")

    def prompt(self, kind, device, sender, reply, fail, **fields):
        self.verify(sender, device)
        self.clear()
        self.request = kind, reply, fail
        emit("prompt", kind=kind, **fields)

    def clear(self):
        if self.request:
            _, _, fail = self.request
            self.request = None
            fail(Canceled())

    def answer(self, value):
        if not self.request:
            return
        kind, reply, fail = self.request
        self.request = None
        if kind == "pin" and isinstance(value, str) and 1 <= len(value) <= 16 and value.isascii():
            reply(value)
        elif kind == "passkey" and isinstance(value, str) and 1 <= len(value) <= 6 and value.isascii() and value.isdecimal():
            reply(dbus.UInt32(int(value)))
        elif kind in {"confirm", "authorize", "service"} and value is True:
            reply()
        else:
            fail(Rejected())

    @dbus.service.method(AGENT_INTERFACE, in_signature="o", out_signature="s",
                         async_callbacks=("reply", "fail"), sender_keyword="sender")
    def RequestPinCode(self, device, reply, fail, sender):
        self.prompt("pin", device, sender, reply, fail)

    @dbus.service.method(AGENT_INTERFACE, in_signature="o", out_signature="u",
                         async_callbacks=("reply", "fail"), sender_keyword="sender")
    def RequestPasskey(self, device, reply, fail, sender):
        self.prompt("passkey", device, sender, reply, fail)

    @dbus.service.method(AGENT_INTERFACE, in_signature="ou", out_signature="",
                         async_callbacks=("reply", "fail"), sender_keyword="sender")
    def RequestConfirmation(self, device, passkey, reply, fail, sender):
        self.prompt("confirm", device, sender, reply, fail, code=f"{passkey:06d}")

    @dbus.service.method(AGENT_INTERFACE, in_signature="o", out_signature="",
                         async_callbacks=("reply", "fail"), sender_keyword="sender")
    def RequestAuthorization(self, device, reply, fail, sender):
        self.prompt("authorize", device, sender, reply, fail)

    @dbus.service.method(AGENT_INTERFACE, in_signature="os", out_signature="",
                         async_callbacks=("reply", "fail"), sender_keyword="sender")
    def AuthorizeService(self, device, uuid, reply, fail, sender):
        self.prompt("service", device, sender, reply, fail)

    @dbus.service.method(AGENT_INTERFACE, in_signature="os", out_signature="", sender_keyword="sender")
    def DisplayPinCode(self, device, pincode, sender):
        self.verify(sender, device)
        emit("prompt", kind="display", code=str(pincode))

    @dbus.service.method(AGENT_INTERFACE, in_signature="ouq", out_signature="", sender_keyword="sender")
    def DisplayPasskey(self, device, passkey, entered, sender):
        self.verify(sender, device)
        emit("prompt", kind="display", code=f"{passkey:06d}")

    @dbus.service.method(AGENT_INTERFACE, in_signature="", out_signature="", sender_keyword="sender")
    def Cancel(self, sender):
        self.verify(sender)
        self.clear()
        emit("waiting")

    @dbus.service.method(AGENT_INTERFACE, in_signature="", out_signature="", sender_keyword="sender")
    def Release(self, sender):
        self.Cancel(sender)


def watch_input(handle, close):
    """Read complete newline-delimited commands from the owning QML process."""
    pending = bytearray()

    def readable(fd, condition):
        data = os.read(fd, 4096)
        if not data:
            close()
            return False
        pending.extend(data)
        while b"\n" in pending:
            line, _, remainder = pending.partition(b"\n")
            pending[:] = remainder
            handle(json.loads(line))
        return True

    GLib.io_add_watch(sys.stdin.fileno(), GLib.PRIORITY_DEFAULT,
                      GLib.IO_IN | GLib.IO_HUP | GLib.IO_ERR, readable)


def scan(bus, adapter_path):
    adapter = dbus.Interface(bus.get_object("org.bluez", adapter_path), "org.bluez.Adapter1")
    adapter.StartDiscovery(timeout=5)
    emit("scanning")
    loop = GLib.MainLoop()
    watch_input(lambda _: loop.quit(), loop.quit)
    GLib.timeout_add_seconds(30, loop.quit)
    try:
        loop.run()
    finally:
        adapter.StopDiscovery(timeout=5)


def pair(bus, device_path):
    manager = dbus.Interface(bus.get_object("org.bluez", "/org/bluez"), "org.bluez.AgentManager1")
    device = dbus.Interface(bus.get_object("org.bluez", device_path), "org.bluez.Device1")
    agent = PairingAgent(bus, device_path)
    manager.RegisterAgent(AGENT_PATH, "KeyboardDisplay", timeout=5)
    loop = GLib.MainLoop()
    canceled = False

    def finish(error=None):
        if error and not canceled:
            name = error.get_dbus_name().rsplit(".", 1)[-1]
            emit("error", reason=name)
        elif not canceled:
            emit("paired")
        loop.quit()

    def cancel():
        nonlocal canceled
        if not canceled:
            canceled = True
            agent.clear()
            device.CancelPairing(reply_handler=loop.quit, error_handler=lambda _: loop.quit(), timeout=3)

    def handle(command):
        if command.get("cancel"):
            cancel()
        else:
            agent.answer(command.get("answer"))

    watch_input(handle, cancel)
    device.Pair(reply_handler=finish, error_handler=finish, timeout=90)
    loop.run()


def main():
    DBusGMainLoop(set_as_default=True)
    try:
        bus = dbus.SystemBus(private=True)
        try:
            action, path = sys.argv[1:]
            (scan if action == "scan" else pair)(bus, path)
        finally:
            bus.close()
    except dbus.DBusException as error:
        emit("error", reason=error.get_dbus_name().rsplit(".", 1)[-1])
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
