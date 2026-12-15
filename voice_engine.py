"""Offline voice for NSP.

  * Piper         -> text-to-speech. Also returns phoneme timings, so the avatar's
                     mouth follows the exact sounds in the audio.
  * faster-whisper -> speech-to-text (OpenAI's Whisper, running on your CPU/GPU).

Models live in ./models and are never downloaded by the server itself
(run setup_voices.py once, while online). After that everything works offline.
"""
import base64
import io
import re
import threading
import wave
from pathlib import Path

BASE = Path(__file__).parent
PIPER_DIR = BASE / "models" / "piper"
WHISPER_DIR = BASE / "models" / "whisper"

# Whisper tends to invent these when it is given near-silence.
HALLUCINATIONS = {
    "thank you", "thanks", "thanks for watching", "thank you for watching",
    "you", "bye", "bye bye", "okay", "ok", "so", "the end", "uh", "um", "hmm",
}


def clean_for_speech(text: str) -> str:
    text = re.sub(r"https?://\S+", " link ", text)
    text = re.sub(r"[*_`#>~|]", "", text)
    text = re.sub(r"[\U0001F000-\U0001FAFF\u2600-\u27BF\uFE0F]", "", text)
    return re.sub(r"\s+", " ", text).strip()


class OfflineVoice:
    def __init__(self, cfg: dict):
        self.cfg = cfg or {}
        self.piper_voices = {}
        self.stt_model = None
        self.tts_lock = threading.Lock()
        self.stt_lock = threading.Lock()
        self.tts_loading = False
        self.stt_loading = False
        self.tts_error = None
        self.stt_error = None
        self.alignments = None  # becomes True/False after the first synthesis

        self._PiperVoice = self._SynthesisConfig = None
        try:
            try:
                from piper_tts import PiperVoice, SynthesisConfig  # new package name
            except ImportError:
                from piper import PiperVoice  # older name
                try:
                    from piper.config import SynthesisConfig
                except ImportError:
                    SynthesisConfig = None
            self._PiperVoice, self._SynthesisConfig = PiperVoice, SynthesisConfig
        except Exception as e:  # noqa: BLE001
            self.tts_error = f"Piper is not installed ({e.__class__.__name__}). Run: pip install -r requirements-voice.txt"

        self._WhisperModel = None
        try:
            from faster_whisper import WhisperModel
            self._WhisperModel = WhisperModel
        except Exception as e:  # noqa: BLE001
            self.stt_error = f"faster-whisper is not installed ({e.__class__.__name__}). Run: pip install -r requirements-voice.txt"

    # ---------- models ----------
    def list_voices(self):
        return sorted(p.stem for p in PIPER_DIR.glob("*.onnx") if p.with_suffix(".onnx.json").exists() or Path(str(p) + ".json").exists())

    def default_voice(self):
        want = self.cfg.get("tts_voice", "en_US-lessac-medium")
        have = self.list_voices()
        if want in have:
            return want
        return have[0] if have else None

    def _load_voice(self, name):
        if name in self.piper_voices:
            return self.piper_voices[name]
        if name not in self.list_voices():
            raise RuntimeError(f"Piper voice '{name}' is not installed. Run: python setup_voices.py --voice {name}")
        path = str(PIPER_DIR / f"{name}.onnx")
        try:
            voice = self._PiperVoice.load(path, include_alignments=True)
        except TypeError:
            voice = self._PiperVoice.load(path)
        self.piper_voices[name] = voice
        return voice

    def _load_whisper(self):
        name = self.cfg.get("whisper_model", "base.en")
        device = self.cfg.get("whisper_device", "cpu")
        compute = self.cfg.get("whisper_compute", "int8")
        try:
            return self._WhisperModel(name, device=device, compute_type=compute,
                                      download_root=str(WHISPER_DIR), local_files_only=True)
        except Exception:
            if device != "cpu":  # e.g. no CUDA -> fall back to CPU
                return self._WhisperModel(name, device="cpu", compute_type="int8",
                                          download_root=str(WHISPER_DIR), local_files_only=True)
            raise

    def preload(self):
        """Load models in the background so the first sentence is fast."""
        def tts():
            if not self._PiperVoice:
                return
            self.tts_loading = True
            try:
                v = self.default_voice()
                if v is None:
                    self.tts_error = "No Piper voice installed yet. Run: python setup_voices.py"
                else:
                    with self.tts_lock:
                        self._load_voice(v)
                    self.tts_error = None
            except Exception as e:  # noqa: BLE001
                self.tts_error = f"Could not load Piper voice: {e}"
            finally:
                self.tts_loading = False

        def stt():
            if not self._WhisperModel:
                return
            self.stt_loading = True
            try:
                with self.stt_lock:
                    self.stt_model = self._load_whisper()
                self.stt_error = None
            except Exception:  # noqa: BLE001
                self.stt_error = ("Whisper model not installed yet. Run: python setup_voices.py "
                                  f"(model: {self.cfg.get('whisper_model', 'base.en')})")
            finally:
                self.stt_loading = False

        threading.Thread(target=tts, daemon=True).start()
        threading.Thread(target=stt, daemon=True).start()

    def status(self):
        voices = self.list_voices()
        return {
            "tts": {
                "ready": bool(self._PiperVoice and voices and self.tts_error is None and not self.tts_loading),
                "loading": self.tts_loading, "error": self.tts_error,
                "voices": voices, "voice": self.default_voice(), "alignments": self.alignments,
            },
            "stt": {
                "ready": self.stt_model is not None,
                "loading": self.stt_loading, "error": self.stt_error,
                "model": self.cfg.get("whisper_model", "base.en"),
                "end_silence_ms": int(self.cfg.get("end_silence_ms", 900)),
            },
        }

    # ---------- speak ----------
    def synth(self, text, rate=1.0, voice_name=None):
        import numpy as np
        text = clean_for_speech(text)
        if not text:
            return None
        if not self._PiperVoice:
            raise RuntimeError(self.tts_error or "Piper unavailable")
        with self.tts_lock:
            voice = self._load_voice(voice_name or self.default_voice())
            syn = None
            if self._SynthesisConfig:
                syn = self._SynthesisConfig(length_scale=max(0.5, min(2.0, 1.0 / float(rate or 1.0))))
            try:
                chunks = list(voice.synthesize(text, syn, include_alignments=True))
            except TypeError:
                chunks = list(voice.synthesize(text, syn))
        if not chunks:
            return None
        sr = chunks[0].sample_rate
        audio = np.concatenate([c.audio_int16_array for c in chunks])
        phonemes, aligned = [], True
        for c in chunks:
            if getattr(c, "phoneme_alignments", None):
                phonemes += [[a.phoneme, float(a.num_samples) / sr] for a in c.phoneme_alignments]
            else:
                aligned = False
        self.alignments = aligned
        buf = io.BytesIO()
        with wave.open(buf, "wb") as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(sr)
            w.writeframes(audio.tobytes())
        return {
            "sr": sr, "dur": len(audio) / sr,
            "wav": base64.b64encode(buf.getvalue()).decode("ascii"),
            "phonemes": phonemes if aligned else None,
        }

    # ---------- listen ----------
    def transcribe(self, pcm: bytes, prompt: str = ""):
        """pcm = raw 16-bit little-endian mono audio at 16 kHz."""
        import numpy as np
        if self.stt_model is None:
            raise RuntimeError(self.stt_error or "Whisper is still loading")
        audio = np.frombuffer(pcm[: len(pcm) // 2 * 2], dtype=np.int16).astype(np.float32) / 32768.0
        dur = len(audio) / 16000.0
        if dur < 0.3:
            return ""
        lang = self.cfg.get("whisper_language", "en") or None
        with self.stt_lock:
            segments, _info = self.stt_model.transcribe(
                audio, language=lang, beam_size=1, temperature=0.0,
                vad_filter=True, vad_parameters={"min_silence_duration_ms": 400},
                condition_on_previous_text=False, no_speech_threshold=0.6,
                initial_prompt=prompt or None,
            )
            parts = []
            for s in segments:
                if s.no_speech_prob > 0.6 and s.avg_logprob < -1.0:
                    continue
                parts.append(s.text)
        text = " ".join(p.strip() for p in parts).strip()
        if dur < 2.5 and re.sub(r"[^a-z ]", "", text.lower()).strip() in HALLUCINATIONS:
            return ""
        return text
