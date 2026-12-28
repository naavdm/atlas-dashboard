"""Private pseudo-terminal and disposable Linux profile. No real accounts."""
import errno
import fcntl
import json
import os
from pathlib import Path
import pty
import select
import stat
import subprocess
import sys
import time

# Only run inside a fresh harness profile passed from the parent test.
home = Path(sys.argv[1])
assert home.name.startswith("atlas-browser-") and home.is_absolute() and home == home.resolve()
marker = home / "assistant-setup-test"
assert marker.read_text() == "disposable"
root = home / ".atlas-local"
file = root / "assistant-providers.json"
env = dict(PATH=os.environ["PATH"], HOME=str(home), WORKSPACE_ATLAS_REALTIME_API_KEY="ignored-test-key")
args = ["./atlas", "--assistant-setup"]
port = sys.argv[2]
assert port.isnumeric() and 1023 < int(port) < 65536
secret = b"temporary-local-test-key"
cloud = b"temporary-voice-test-key"

def run(answers, required, success=True):
    master, slave = pty.openpty()
    child = subprocess.Popen(args, stdin=slave, stdout=slave, stderr=slave, env=env)
    os.close(slave)
    output = b""
    until = time.monotonic() + 30
    sent = 0
    try:
        while time.monotonic() < until:
            if master not in select.select([master], [], [], 0.3)[0]:
                continue
            try:
                part = os.read(master, 16384)
            except OSError as error:
                if error.errno == errno.EIO:
                    break
                raise
            if not part:
                break
            output += part
            assert secret not in output and cloud not in output
            assert b"ignored-test-key" not in output
            if sent < len(answers) and output.endswith(b" > ") and output.count(b" > ") == sent + 1:
                entry = answers[sent]
                os.write(master, entry + (b"" if entry == b"\x03" else b"\n"))
                sent += 1
        status = child.wait(timeout=3)
        if sent != len(answers) or required not in output or ((status == 0) != success):
            # Do not log terminal content even on a failure.
            raise AssertionError(("Terminal setup", status, sent, required))
    finally:
        if child.poll() is None:
            child.kill()
            child.wait()
        os.close(master)

def blocked(more):
    child = subprocess.run(args + more, env=env, input=b"", capture_output=True, timeout=15)
    assert child.returncode != 0 and not file.exists()

assert not file.exists()
blocked([])
blocked(["--no-open"])
fd = os.open(root, os.O_RDONLY)
try:
    fcntl.flock(fd, fcntl.LOCK_EX)
    run([], b"already running", False)
finally:
    os.close(fd)
run([b"1", b"\x03"], b"interrupted", False)
run([b"1", cloud, b"no"], b"Cancelled")
assert not file.exists()
run([b"5", b"studio-local", port.encode(), secret, cloud, b"SAVE"], b"Saved and checked")
assert stat.S_IMODE(file.stat().st_mode) == 0o600
saved = file.read_bytes()
config = json.loads(saved)
assert config["ATLAS_ASSISTANT_CHAT_KEY"].encode() == secret
assert config["WORKSPACE_ATLAS_REALTIME_API_KEY"].encode() == cloud
assert config["ATLAS_ASSISTANT_WORKSPACE"] == json.loads((root / "workspace.json").read_bytes())["id"]
run([], b"Existing setup")
assert file.read_bytes() == saved
print("Terminal setup passed.")
