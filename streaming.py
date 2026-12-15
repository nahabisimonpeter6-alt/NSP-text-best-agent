"""Helpers for streaming replies.

The AI's answer arrives as small pieces of text. SentenceSplitter turns that stream into
speakable chunks as early as it safely can, so NSP can start talking after the first
sentence instead of waiting for the whole answer.
"""
import re

ABBREVIATIONS = {"mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "e.g", "i.e", "no", "inc", "ltd", "approx", "fig",
                 "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec", "u.s", "a.m", "p.m", "min", "max"}


def clean_text(s: str) -> str:
    """Remove markdown that sounds silly when spoken (and looks noisy in captions)."""
    s = re.sub(r"```.*?```", " ", s, flags=re.S)
    s = re.sub(r"`([^`]*)`", r"\1", s)
    s = re.sub(r"\*\*|__|~~", "", s)
    s = re.sub(r"(?m)^\s*(?:#{1,6}\s*|>\s*|[-*•]\s+|\d+[.)]\s+(?=\S))", "", s)
    s = re.sub(r"\[([^\]]+)\]\((?:[^)]+)\)", r"\1", s)          # [text](url) -> text
    s = re.sub(r"(?<!\w)[*_](?=\S)|(?<=\S)[*_](?!\w)", "", s)   # stray emphasis marks
    return re.sub(r"\s+", " ", s).strip()


class SentenceSplitter:
    """feed(text_delta) -> list of finished chunks; flush() -> whatever is left.

    * ends a chunk at . ! ? (followed by whitespace) unless it is an abbreviation, an initial or a decimal
    * ends a chunk at a newline
    * the very first chunk may end at a comma/colon/dash once it is long enough, so speech starts sooner
    * very long runs without punctuation are cut at a space
    """

    def __init__(self, first_clause_at=55, max_len=230):
        self.buf = ""
        self.first = True
        self.first_clause_at = first_clause_at
        self.max_len = max_len

    def feed(self, delta: str):
        self.buf += delta
        return self._drain(final=False)

    def flush(self):
        out = self._drain(final=True)
        rest = clean_text(self.buf)
        self.buf = ""
        if rest:
            self.first = False
            out.append(rest)
        return out

    # -- internals --
    def _drain(self, final):
        out = []
        while True:
            cut = self._find_cut(final)
            if cut is None:
                break
            piece, self.buf = self.buf[:cut], self.buf[cut:]
            piece = clean_text(piece)
            if piece:
                self.first = False
                out.append(piece)
        return out

    def _is_boundary(self, i):
        """buf[i] is . ! ? or ellipsis; is it really the end of a sentence?"""
        b = self.buf
        j = i + 1
        while j < len(b) and b[j] in "\"')]”’*_":                # closing quotes/brackets after the mark
            j += 1
        if j >= len(b):
            return None                                           # need more text to decide
        if not b[j].isspace():
            return False                                          # "3.5", "e.g.x", "url.com": not a boundary
        if b[i] == ".":
            m = re.search(r"([A-Za-z][A-Za-z.]*)$", b[:i])
            word = (m.group(1) if m else "").lower().rstrip(".")
            if word in ABBREVIATIONS or (m and len(m.group(1)) == 1 and m.group(1).isupper()):
                return False
            if re.search(r"(?:^|\s)\d+$", b[:i]) and re.match(r"\s+[a-z]", b[j:j + 2]) is not None:
                return False                                      # "item 3. something" style
        return j

    def _find_cut(self, final):
        b = self.buf
        i = 0
        while i < len(b):
            ch = b[i]
            if ch == "\n":
                if b[:i].strip():
                    return i + 1
            elif ch in ".!?…":
                r = self._is_boundary(i)
                if r is None:                                     # punctuation at the very end of the buffer
                    if final:
                        return len(b)
                    return None                                   # wait for more text before deciding
                elif r:
                    # consume trailing whitespace so the next chunk starts clean
                    return r + (len(b[r:]) - len(b[r:].lstrip()))
            i += 1
        # no sentence end yet: allow an early first clause, or cut an over-long run
        if self.first and len(b) >= self.first_clause_at:
            m = None
            for m in re.finditer(r"[,;:—–]\s", b):
                if m.end() >= self.first_clause_at - 10:
                    return m.end()
        if len(b) > self.max_len:
            k = b.rfind(", ", 0, self.max_len)
            k = k + 2 if k > 80 else b.rfind(" ", 0, self.max_len) + 1
            return k if k > 0 else self.max_len
        return None


class ThinkFilter:
    """Drops <think>...</think> reasoning that some local models put inside their answer."""
    OPEN, CLOSE = "<think>", "</think>"

    def __init__(self):
        self.buf, self.inside = "", False

    def feed(self, delta: str) -> str:
        self.buf += delta
        out = []
        while True:
            if self.inside:
                j = self.buf.find(self.CLOSE)
                if j < 0:
                    self.buf = self.buf[-(len(self.CLOSE) - 1):]
                    break
                self.buf = self.buf[j + len(self.CLOSE):]
                self.inside = False
            else:
                j = self.buf.find(self.OPEN)
                if j >= 0:
                    out.append(self.buf[:j])
                    self.buf = self.buf[j + len(self.OPEN):]
                    self.inside = True
                    continue
                keep = 0                                        # a partial "<thi" at the end may be the start of a tag
                for k in range(min(len(self.OPEN) - 1, len(self.buf)), 0, -1):
                    if self.OPEN.startswith(self.buf[-k:]):
                        keep = k
                        break
                out.append(self.buf[:len(self.buf) - keep])
                self.buf = self.buf[len(self.buf) - keep:]
                break
        return "".join(out)

    def flush(self) -> str:
        rest = "" if self.inside else self.buf
        self.buf, self.inside = "", False
        return rest


def split_all(text: str):
    """Split a complete reply into speakable chunks (used for replies that are not streamed)."""
    sp = SentenceSplitter()
    out = sp.feed(text)
    out += sp.flush()
    return out
