"""Install once, then start NSP without contacting package or model registries."""
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import threading
import time
import venv
import webbrowser

base = Path(__file__).resolve().parent
os.chdir(base)
python = base / "venv" / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
ready = base / "venv" / ".nsp_core"
port = json.loads(Path("config.json").read_text(encoding="utf8"))["port"]


def setup():
    if not python.exists():
        venv.create(base / "venv", with_pip=True)
    for requirements in ("requirements.txt", "requirements-voice.txt"):
        subprocess.run([python, "-m", "pip", "install", "-r", requirements], check=True)
        if requirements == "requirements.txt":
            ready.touch()
    subprocess.run([python, "setup_voices.py"], check=True)


def open_when_ready():
    for _ in range(100):
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=.3):
                break
        except OSError:
            time.sleep(.2)
    else:
        return
    webbrowser.open(f"http://localhost:{port}")


if __name__ == "__main__":
    if "--setup" in sys.argv or not (ready.exists() and python.exists()):
        print("First setup needs internet for Python packages and local voices.", flush=True)
        try:
            setup()
        except subprocess.CalledProcessError:
            print("Setup incomplete. Retry with --setup while connected.")
            if not ready.exists():
                sys.exit(1)
            print("Starting with available features. You can type commands.")
    os.environ.update(HF_HUB_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")
    threading.Thread(target=open_when_ready, daemon=True).start()
    sys.exit(subprocess.call([python, "server.py"]))
