"""One-time download of the offline voice models (needs internet, once).

  python setup_voices.py                       # voices from config.json
  python setup_voices.py --voice en_US-amy-medium --whisper small.en
Browse more Piper voices: https://rhasspy.github.io/piper-samples/
"""
import argparse
import json
import sys
from pathlib import Path

import requests

BASE = Path(__file__).parent
PIPER_DIR = BASE / "models" / "piper"
WHISPER_DIR = BASE / "models" / "whisper"


def piper_urls(voice):
    # e.g. en_US-lessac-medium -> en/en_US/lessac/medium/en_US-lessac-medium.onnx
    parts = voice.split("-")
    if len(parts) < 3:
        sys.exit(f"Bad voice name '{voice}'. Expected something like en_US-lessac-medium")
    lang, name, quality = parts[0], "-".join(parts[1:-1]), parts[-1]
    root = f"https://huggingface.co/rhasspy/piper-voices/resolve/main/{lang.split('_')[0]}/{lang}/{name}/{quality}/{voice}"
    return root + ".onnx", root + ".onnx.json"


def download(url, dest):
    if dest.exists():
        print(f"  already have {dest.name}")
        return
    tmp = dest.with_suffix(dest.suffix + ".part")
    with requests.get(url, stream=True, timeout=60) as r:
        r.raise_for_status()
        total = int(r.headers.get("content-length", 0))
        done = 0
        with open(tmp, "wb") as f:
            for chunk in r.iter_content(1 << 20):
                f.write(chunk); done += len(chunk)
                if total:
                    print(f"\r  {dest.name}: {done * 100 // total}%", end="", flush=True)
    tmp.rename(dest)
    print(f"\r  {dest.name}: done        ")


def main():
    cfg = {}
    try:
        cfg = json.load(open(BASE / "config.json", encoding="utf-8")).get("voice", {})
    except Exception:  # noqa: BLE001
        pass
    ap = argparse.ArgumentParser()
    ap.add_argument("--voice", default=cfg.get("tts_voice", "en_US-lessac-medium"))
    ap.add_argument("--whisper", default=cfg.get("whisper_model", "base.en"))
    ap.add_argument("--skip-piper", action="store_true")
    ap.add_argument("--skip-whisper", action="store_true")
    a = ap.parse_args()
    ok = True

    if not a.skip_piper:
        print(f"Downloading Piper voice '{a.voice}' ...")
        PIPER_DIR.mkdir(parents=True, exist_ok=True)
        try:
            onnx, js = piper_urls(a.voice)
            download(onnx, PIPER_DIR / f"{a.voice}.onnx")
            download(js, PIPER_DIR / f"{a.voice}.onnx.json")
        except Exception as e:  # noqa: BLE001
            ok = False
            print(f"  FAILED: {e}\n  Check your internet connection, or download the two files manually into models/piper/")

    if not a.skip_whisper:
        print(f"Downloading Whisper model '{a.whisper}' ...")
        WHISPER_DIR.mkdir(parents=True, exist_ok=True)
        try:
            from faster_whisper import WhisperModel
            WhisperModel(a.whisper, device="cpu", compute_type="int8", download_root=str(WHISPER_DIR))
            print("  done")
        except Exception as e:  # noqa: BLE001
            ok = False
            print(f"  FAILED: {e}")

    print("\nAll set. NSP can now speak and listen offline." if ok else "\nSome downloads failed; Retry setup while connected. Typed commands remain available.")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
