"""Builds docs/demo.mp4: what a blind listener hears without and with Screen Out Loud.

Uses the saved report as it is. Nothing the tool said is edited. The picture is black on purpose.
"""
import json
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parent.parent
TALK, RATE, FPS, W, H = str(ROOT / "data/talk/talk.mp4"), 44100, 25, 1280, 720
INK, SOFT, GO, BG = (245, 243, 236), (150, 158, 154), (127, 214, 189), (9, 12, 11)
font = lambda size, bold=False: ImageFont.truetype(str(ROOT / f"assets/Figtree-{'Bold' if bold else 'Medium'}.ttf"), size)

report = json.load(open(ROOT / "docs/demo_report.json"))
transcript = json.load(open(ROOT / "data/talk/transcript.json"))
moment = next(r for r in report if r["appeared"] == 351.0)


def pcm(args):
    raw = subprocess.run(["ffmpeg", "-v", "error", *args, "-ac", "1", "-ar", str(RATE), "-f", "f32le", "-"], capture_output=True, check=True).stdout
    return np.frombuffer(raw, np.float32).copy()


def talk(a, b):
    return pcm(["-ss", str(a), "-t", str(b - a), "-i", TALK])


def voice(text):
    with tempfile.TemporaryDirectory() as d:
        subprocess.run(["say", "-v", "Samantha", "-r", "225", "-o", f"{d}/v.aiff", text], check=True)
        x = pcm(["-i", f"{d}/v.aiff"])
    loud = np.flatnonzero(np.abs(x) > 0.01)
    return x[loud[0]:loud[-1]] * (0.6 / np.abs(x).max())


def wrap(draw, text, f, width):
    lines, line = [], ""
    for word in text.split():
        if draw.textlength(f"{line} {word}".strip(), font=f) > width:
            lines.append(line)
            line = word
        else:
            line = f"{line} {word}".strip()
    return lines + [line]


def card(big="", small="", tag="", live="", note="", picture=None, colour=INK):
    im = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(im)
    if tag:
        d.text((72, 56), tag, font=font(26, True), fill=GO)
    if picture is not None:
        im.paste(picture, ((W - picture.width) // 2, 112))
    if big:
        f = font(54 if len(big) < 90 else 40, True)
        y = 150 if live else 250
        for line in wrap(d, big, f, W - 144):
            d.text((72, y), line, font=f, fill=colour)
            y += int(f.size * 1.25)
        if small:
            d.text((72, y + 14), small, font=font(30), fill=SOFT)
    if live:
        y = H - 150
        for line in wrap(d, live, font(30), W - 144)[:2]:
            d.text((72, y), line, font=font(30), fill=SOFT)
            y += 40
    if note:
        d.text((72, H - 52), note, font=font(20), fill=SOFT)
    return np.asarray(im)


def spoken(at):
    return next((f"“{t['text']}”" for t in transcript if t["start"] <= at < t["end"]), "")


frames, sound = [], []


def add(seconds, draw, audio=None):
    n = round(seconds * FPS)
    last = {}
    for i in range(n):
        key = draw(i / FPS)
        k = json.dumps({a: b for a, b in key.items() if a != "picture"}, sort_keys=True)
        if last.get("k") != k:
            last = {"k": k, "im": card(**key)}
        frames.append(last["im"])
    want = round(n / FPS * RATE)
    x = np.zeros(want, np.float32) if audio is None else audio[:want]
    sound.append(np.pad(x, (0, want - len(x))))


CREDIT = "Talk: “Falling off the edge of the world” by Craig de Stigter, CC BY 3.0, shortened, with a voice added"
A, B, C, D = 351.0, moment["speak_at"], 378.0, 391.5
mine = voice(moment["text"])
mine_seconds = len(mine) / RATE

add(3.2, lambda t: dict(big="You’re in a meeting. You can’t see the screen.", small="Listen."))
clip = talk(C, D)
add(D - C, lambda t: dict(tag="WITHOUT", live=spoken(C + t), note=CREDIT), clip)
add(2.6, lambda t: dict(big="What happened?", small="The same slide, with Screen Out Loud."))

# the talk carries on, quieter, while the description is spoken
length = B - A + mine_seconds + 0.8
bed = talk(A, A + length)
start = round((B - A) * RATE)
end = start + len(mine)
gain = np.ones(len(bed), np.float32)
gain[start:end] = 0.16
gain = np.convolve(gain, np.ones(4000) / 4000, "same")
bed = bed * gain
bed[start:end] += mine[: len(bed) - start]
add(length, lambda t: dict(tag="WITH SCREEN OUT LOUD", live=spoken(A + t), note=CREDIT,
                          big=moment["text"] if t >= B - A else "", colour=GO), bed)

still = subprocess.run(["ffmpeg", "-v", "error", "-ss", str(C + 2), "-i", TALK, "-frames:v", "1", "-vf", "crop=704:440:320:100,scale=840:-2", "-f", "image2pipe", "-c:v", "png", "-"], capture_output=True, check=True).stdout
import io
slide = Image.open(io.BytesIO(still)).convert("RGB")
add(D - C, lambda t: dict(tag="WHAT WAS ON THE SCREEN", picture=slide, note=CREDIT), clip)
add(4.5, lambda t: dict(big="Screen Out Loud", small="Says what’s on a shared screen, for people who can’t see it."))

audio = np.concatenate(sound)
audio = np.clip(audio * (0.85 / np.abs(audio).max()), -1, 1)
with tempfile.TemporaryDirectory() as d:
    (Path(d) / "a.f32").write_bytes(audio.astype(np.float32).tobytes())
    pipe = subprocess.Popen(["ffmpeg", "-v", "error", "-y", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{W}x{H}", "-r", str(FPS), "-i", "-",
                             "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", f"{d}/a.f32", "-c:v", "libx264", "-pix_fmt", "yuv420p", "-crf", "20",
                             "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart", str(ROOT / "docs/demo.mp4")], stdin=subprocess.PIPE)
    for f in frames:
        pipe.stdin.write(f.tobytes())
    pipe.stdin.close()
    assert pipe.wait() == 0
print(f"docs/demo.mp4, {len(frames) / FPS:.0f} s; described {B - A:.1f} s after the slide appeared, spoken in {mine_seconds:.1f} s")
