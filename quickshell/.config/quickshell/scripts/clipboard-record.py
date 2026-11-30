"""Frame Wayland clipboard selections and restore binary images."""

import base64
import fcntl
import hashlib
import json
import os
import subprocess
import sys

TEXT_LIMIT = 32 * 1024
IMAGE_LIMIT = 4 * 1024 * 1024
IMAGE_FORMATS = {
    "image/png": "PNG",
    "image/jpeg": "JPEG",
    "image/gif": "GIF",
    "image/webp": "WebP",
}


def image_type(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def record(kind):
    if os.environ.get("CLIPBOARD_STATE") in {"nil", "clear", "sensitive"}:
        return

    max_bytes = IMAGE_LIMIT if kind == "image" else TEXT_LIMIT
    data = sys.stdin.buffer.read(max_bytes + 1)
    if not data or len(data) > max_bytes:
        return

    if kind == "image":
        mime = image_type(data)
        if mime is None:
            return
        payload = base64.b64encode(data).decode("ascii")
        label = IMAGE_FORMATS[mime] + " image"
    else:
        # UTF-16 URL metadata can decode as UTF-8 when its characters are ASCII.
        if b"\x00" in data:
            return
        try:
            payload = data.decode("utf-8")
        except UnicodeDecodeError:
            return
        mime = "text/plain;charset=utf-8"
        label = ""

    entry = {
        "key": mime + ":" + hashlib.sha256(data).hexdigest(),
        "mime": mime,
        "label": label,
        "size": len(data),
        "data": payload,
    }

    # Open an independent descriptor so parallel wl-paste callbacks serialize
    # their writes to the same pipe, even for records larger than PIPE_BUF.
    with open("/proc/self/fd/1", "wb") as output:
        fcntl.flock(output, fcntl.LOCK_EX)
        output.write((json.dumps(entry) + "\n").encode("ascii"))


def restore_image(mime):
    encoded_limit = 4 * ((IMAGE_LIMIT + 2) // 3)
    encoded = sys.stdin.buffer.read(encoded_limit + 1)
    if mime not in IMAGE_FORMATS or len(encoded) > encoded_limit:
        return 1

    try:
        data = base64.b64decode(encoded, validate=True)
    except ValueError:
        return 1
    if len(data) > IMAGE_LIMIT or image_type(data) != mime:
        return 1

    return subprocess.run(["wl-copy", "--type", mime], input=data).returncode


if __name__ == "__main__":
    if sys.argv[1] == "restore":
        sys.exit(restore_image(sys.argv[2]))
    record(sys.argv[1])
