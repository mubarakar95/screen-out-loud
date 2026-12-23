"""Describe a picture with a small vision model that runs on this Mac. Nothing is uploaded."""
import re

import cv2
from PIL import Image

from .text import words

MODEL = "mlx-community/Qwen3-VL-2B-Instruct-4bit"

ASK = """A blind person is listening to a live talk and can't see this slide. Tell them what the picture on it looks like.
Rules: one or two short sentences, at most 30 words in total. Name the kind of picture (map, chart, diagram, screenshot, code).
Call it a chart only if it has labelled axes and data. Say the shapes, colours and where things are. Only say what you can see.
Don't explain what it means and don't read out the title{title}."""
ASK_CHANGE = """This is a small part of a slide, where something was just added or marked. In one short sentence of at most 15 words,
say what is drawn or marked here and any words it points at."""
EMPTY = re.compile(r"(new|added) (element|item|object|section|image)|has been added|background is|is in the cent(er|re)", re.I)


class MacDescriber:
    def __init__(self, model=MODEL, max_tokens=70):
        from mlx_vlm import load
        self.model, self.processor = load(model)
        self.max_tokens = max_tokens

    def ask(self, image, question):
        from mlx_vlm import generate
        from mlx_vlm.prompt_utils import apply_chat_template
        prompt = apply_chat_template(self.processor, self.model.config, question, num_images=1)
        pil = Image.fromarray(cv2.cvtColor(image, cv2.COLOR_BGR2RGB))
        out = generate(self.model, self.processor, prompt, image=[pil], max_tokens=self.max_tokens, temperature=0.0, verbose=False)
        return tidy(getattr(out, "text", out))

    def __call__(self, screen, title, lines, box):
        if box is None:
            return self.ask(screen, ASK.format(title=f' ("{title}")' if title else ""))
        h, w = screen.shape[:2]
        pad = int(0.06 * w)
        part = screen[max(0, box[1] - pad):min(h, box[3] + pad), max(0, box[0] - pad):min(w, box[2] + pad)]
        grow = max(1.0, 420 / max(part.shape[:2]))
        return self.ask(cv2.resize(part, None, fx=grow, fy=grow, interpolation=cv2.INTER_CUBIC), ASK_CHANGE)


def tidy(text, limit=34):
    """Up to `limit` words of whole sentences, without repeats, filler or the usual openings."""
    text = re.sub(r"\s+", " ", text.replace("*", "")).strip()
    text = re.sub(r"^(The|This) (image|slide|picture) (shows|displays|features|contains|is) ", "", text)
    kept, seen, used = [], set(), 0
    for sentence in re.findall(r"[^.!?]+[.!?](?=\s|$)", text) or [text]:
        sentence = sentence.strip()
        mine = set(words(sentence))
        if EMPTY.search(sentence) or not any(w.isalpha() for w in mine) or (kept and len(mine & seen) >= 0.75 * len(mine)):
            continue
        if kept and used + len(sentence.split()) > limit:
            break
        kept.append(sentence[:1].upper() + sentence[1:])
        seen |= mine
        used += len(sentence.split())
    return " ".join(kept)
