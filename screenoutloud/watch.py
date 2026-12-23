"""Notice when a shared screen really changes, and ignore the speaker moving in a camera tile.

Feed frames in order with their time. A change is reported once the picture has settled, so a slide that
animates in is reported once, not ten times.
"""
from dataclasses import dataclass

import cv2
import numpy as np

W, H = 128, 72  # frames are compared at this size


@dataclass
class Change:
    time: float            # when the new picture first appeared
    settled: float         # when it stopped moving
    kind: str              # "new" (most of the screen), "update" (a part of it) or "camera" (nothing is shared)
    share: float           # share of the shared screen that changed, 0 to 1
    screen: np.ndarray     # the shared screen without the camera tile, full resolution
    box: tuple             # changed area inside `screen`: x0, y0, x1, y1 in pixels


class ScreenWatcher:
    def __init__(self, fps=2.0, differs=22, min_share=0.004, new_share=0.30, settle=1.0, learn=10.0, forget=90.0):
        self.differs, self.min_share, self.new_share = differs, min_share, new_share
        self.settle_frames = max(1, round(settle * fps))
        self.rate = 1 / max(1.0, learn * fps)
        self.busy = np.zeros((H, W), np.float32)   # how often each cell moves
        self.camera = np.zeros((H, W), bool)
        self.previous = self.reference = None
        self.still = 0
        self.started = None
        self.tile = None                           # slow outline of the camera tile, in cells
        self.forget = 1 / max(1.0, forget * fps)
        self.camera_only = False
        self.lasted = 0
        self.jumping = False

    def _moved(self, a, b):
        return np.abs(a.astype(np.int16) - b.astype(np.int16)).max(axis=2) > self.differs

    def _screen_rect(self):
        """The largest rectangle that leaves out the camera tile, in cells.

        The tile's outline grows at once and shrinks slowly: a speaker who leans back for a moment hasn't
        made the shared screen any wider.
        """
        ys, xs = np.nonzero(self.camera)
        if len(xs) >= 0.01 * W * H:
            now = np.array([*np.percentile(xs, [2, 98]), *np.percentile(ys, [2, 98])])
            if self.tile is None:
                self.tile = now
            else:
                grown = np.array([min(now[0], self.tile[0]), max(now[1], self.tile[1]),
                                  min(now[2], self.tile[2]), max(now[3], self.tile[3])])
                self.tile = grown + self.forget * (now - grown)
        if self.tile is None:
            return 0, 0, W, H
        x0, x1, y0, y1 = self.tile.round().astype(int)
        rects = [(x1 + 2, 0, W, H), (0, 0, x0 - 1, H), (0, y1 + 2, W, H), (0, 0, W, y0 - 1)]
        return max(rects, key=lambda r: max(0, r[2] - r[0]) * max(0, r[3] - r[1]))

    def feed(self, frame, time):
        """Give one BGR frame. Returns a Change, or None."""
        small = cv2.resize(frame, (W, H), interpolation=cv2.INTER_AREA)
        if self.previous is None:
            self.previous, self.started = small, time
            return None
        moved = self._moved(small, self.previous)
        self.previous = small
        # One big jump is a new slide, so it teaches the camera mask nothing. Jump after jump is a video.
        jump = moved.mean() >= 0.35
        first_jump, self.jumping = jump and not self.jumping, jump
        if not first_jump:
            self.busy += self.rate * (moved - self.busy)
        seed = cv2.morphologyEx((self.busy > 0.12).astype(np.uint8), cv2.MORPH_CLOSE, np.ones((5, 5), np.uint8))
        self.camera = cv2.dilate(seed, np.ones((3, 3), np.uint8)).astype(bool)

        x0, y0, x1, y1 = self._screen_rect()
        if (x1 - x0) * (y1 - y0) < 0.25 * W * H:
            self.started = self.reference = None
            if self.camera_only:
                return None
            self.camera_only = True
            return Change(time, time, "camera", 1.0, frame.copy(), (0, 0, frame.shape[1], frame.shape[0]))
        self.camera_only = False
        area = np.zeros((H, W), bool)
        area[y0:y1, x0:x1] = True
        area &= ~self.camera
        total = max(1, area.sum())

        self.still = self.still + 1 if (moved & area).sum() / total < self.min_share / 2 else 0
        changed = area if self.reference is None else self._moved(small, self.reference) & area
        share = changed.sum() / total
        if share < self.min_share:
            self.started = None
            return None
        if self.started is None:
            self.started, self.lasted = time, 0
        self.lasted += 1
        if min(self.still, self.lasted - 1) < self.settle_frames:
            return None

        kind = "new" if self.reference is None or share >= self.new_share else "update"
        fh, fw = frame.shape[:2]
        sx, sy = fw / W, fh / H
        left, top = int(x0 * sx), int(y0 * sy)
        screen = frame[top:int(y1 * sy), left:int(x1 * sx)].copy()
        ys, xs = np.nonzero(changed)
        box = (max(0, int(xs.min() * sx) - left), max(0, int(ys.min() * sy) - top),
               int((xs.max() + 1) * sx) - left, int((ys.max() + 1) * sy) - top)
        change = Change(self.started, time, kind, float(share), screen, box)
        self.reference, self.started = small, None
        return change
