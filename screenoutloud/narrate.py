"""Decide what to tell the listener about a change: only what they can't hear from the speaker."""
from dataclasses import dataclass

import cv2
import numpy as np

from .text import ADDRESS, added, height_of, joined, said_share, title_of, words

SAID = 0.7          # a line counts as already spoken when this share of its words was heard
READABLE = 0.022    # text smaller than this share of the screen height isn't read out by itself
SMALL = 0.06        # a change smaller than this share of the screen is located, not described
MAX_WORDS = 24      # longer slides are cut off, with a count of what's left


@dataclass
class Message:
    time: float
    text: str           # what to say; empty when there's nothing worth saying
    source: str         # "text", "picture", "camera" or "skipped"
    detail: str = ""    # everything readable on the screen, for when the listener asks


def picture_share(screen, lines):
    """Share of the screen that is drawn on but isn't text."""
    small = cv2.resize(screen, (160, 120), interpolation=cv2.INTER_AREA)
    flat = (small // 24).reshape(-1, 3)
    colours, counts = np.unique(flat, axis=0, return_counts=True)
    background = colours[counts.argmax()]
    drawn = (np.abs(flat.astype(int) - background).max(axis=1) > 1).reshape(120, 160)
    # a camera sliver at the edge of the screen isn't content
    drawn[:, :10] = drawn[:, -4:] = False
    h, w = screen.shape[:2]
    for l in lines:
        x0, y0, x1, y1 = l.box
        if y1 - y0 >= READABLE * h:
            drawn[max(0, int(y0 / h * 120) - 2):int(y1 / h * 120) + 3, max(0, int(x0 / w * 160) - 2):int(x1 / w * 160) + 3] = False
    return float(drawn.mean())


def shorten(texts, limit=MAX_WORDS):
    out, used = [], 0
    for i, t in enumerate(texts):
        n = len(t.split())
        if out and used + n > limit:
            left = len(texts) - i
            return ". ".join(out) + f". And {left} more line{'s' if left > 1 else ''}"
        out.append(" ".join(t.split()[:limit]))
        used += n
    return ". ".join(out)


def place(box, screen):
    """Where a box is, in plain words."""
    h, w = screen.shape[:2]
    x, y = (box[0] + box[2]) / 2 / w, (box[1] + box[3]) / 2 / h
    down = "top" if y < 0.36 else "bottom" if y > 0.64 else ""
    across = "left" if x < 0.36 else "right" if x > 0.64 else ""
    return f"the {down} {across}".replace("  ", " ").strip() if down or across else "the middle"


def clean(text):
    return text.strip(" •-–·\t").rstrip(".:!; ")


class Narrator:
    """`describer` turns a picture into a sentence: describer(image, title, lines, box) -> str. None means text only."""

    def __init__(self, reader, describer=None):
        self.reader, self.describer = reader, describer
        self.lines, self.title = [], ""

    def tell(self, change, speech=""):
        if change.kind == "camera":
            self.lines, self.title = [], ""
            return Message(change.settled, "Only the camera is showing now.", "camera")
        screen = change.screen
        h = screen.shape[0]
        before, self.lines = self.lines, joined(self.reader.read(screen))
        last_title, self.title = self.title, title_of(self.lines, h)
        big = [l for l in self.lines if height_of(l) / l.rows >= READABLE * h]
        detail = "\n".join(l.text for l in self.lines)

        fresh = [clean(l.text) for l in added(before, big) if l.text != self.title]
        fresh = [t for t in fresh if words(t) and not ADDRESS.search(t) and said_share(t, speech) < SAID]
        parts = []
        if self.title and set(words(self.title)) != set(words(last_title)):
            opening = "New slide" if change.kind == "new" else "Title now reads"
            if said_share(self.title, speech) < SAID:
                parts.append(f"{opening}: {clean(self.title)}")
        # numbers scattered on a drawing mean nothing read one by one
        fresh = [t for t in fresh if any(len(w) > 2 and w.isalpha() for w in words(t))]

        picture = ""
        has_picture = picture_share(screen, self.lines) > 0.10
        if self.describer and (has_picture if change.kind == "new" else not fresh and not parts and has_picture):
            x0, y0, x1, y1 = change.box
            if change.kind == "update" and (x1 - x0) * (y1 - y0) < SMALL * screen.shape[0] * screen.shape[1]:
                # the model guesses at specks, so say only what is certain
                picture = f"Something small was marked in {place(change.box, screen)} of the screen"
            else:
                picture = clean(self.describer(screen, self.title, [l.text for l in big], None if change.kind == "new" else change.box))
            if said_share(picture, speech) >= SAID:
                picture = ""
        if picture:
            parts.append(picture)
        elif fresh:
            parts.append(("" if change.kind == "new" else "Added: ") + shorten(fresh))
        elif has_picture and change.kind == "new" and not self.describer:
            parts.append("There is a picture I can't describe")
        if not parts:
            return Message(change.settled, "", "skipped", detail)
        return Message(change.settled, ". ".join(parts) + ".", "picture" if picture else "text", detail)
