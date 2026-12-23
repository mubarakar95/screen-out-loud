"""Run a recorded meeting through the same steps as a live one, and write down what would be said and when.

    python -m screenoutloud.recording talk.mp4 --transcript talk.json --out report.json
"""
import argparse
import json
import subprocess
import time

import cv2
import numpy as np

from .narrate import Narrator
from .text import Reader
from .timing import loudness, pauses, when_to_speak
from .watch import ScreenWatcher

FPS = 2.0


def audio(path, rate=16000):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-ac", "1", "-ar", str(rate), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32), rate


def frames(path):
    size = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height", "-of", "csv=p=0", path],
                          capture_output=True, text=True, check=True).stdout.strip().split(",")
    w, h = int(size[0]), int(size[1])
    pipe = subprocess.Popen(["ffmpeg", "-v", "error", "-i", path, "-vf", f"fps={FPS}", "-f", "rawvideo", "-pix_fmt", "bgr24", "-"], stdout=subprocess.PIPE)
    i = 0
    while len(data := pipe.stdout.read(w * h * 3)) == w * h * 3:
        yield i / FPS, np.frombuffer(data, np.uint8).reshape(h, w, 3)
        i += 1
    pipe.wait()


def run(path, transcript=(), describer=None):
    watcher, narrator = ScreenWatcher(fps=FPS), Narrator(Reader(), describer)
    narrator.reader.read(np.zeros((64, 256, 3), np.uint8))
    gaps = pauses(loudness(*audio(path)))
    report = []
    for at, frame in frames(path):
        change = watcher.feed(frame, at)
        if not change:
            continue
        heard = " ".join(t["text"] for t in transcript if at - 20 < t["end"] <= at)
        began = time.perf_counter()
        message = narrator.tell(change, heard)
        took = time.perf_counter() - began
        report.append({"appeared": change.time, "kind": change.kind, "seconds_to_describe": round(took, 2),
                       "speak_at": round(when_to_speak(at + took, gaps), 2) if message.text else None,
                       "source": message.source, "text": message.text})
    return report


def main():
    p = argparse.ArgumentParser()
    p.add_argument("video")
    p.add_argument("--transcript", help='JSON list of {"start", "end", "text"}')
    p.add_argument("--out", default="report.json")
    p.add_argument("--no-pictures", action="store_true")
    a = p.parse_args()
    describer = None
    if not a.no_pictures:
        from .picture import MacDescriber
        describer = MacDescriber()
    transcript = json.load(open(a.transcript)) if a.transcript else ()
    report = run(a.video, transcript, describer)
    json.dump(report, open(a.out, "w"), indent=1, ensure_ascii=False)
    for r in report:
        print(f"{r['appeared']:7.1f}s  {r['text'] or '(nothing new to say)'}")


if __name__ == "__main__":
    main()
