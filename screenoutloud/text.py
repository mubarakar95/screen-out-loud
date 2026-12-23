"""Read the words on a shared screen, and tell which of them the speaker has already said."""
import re
from dataclasses import dataclass

COMMON = set("""a an and are as at be been but by can could did do does for from get go had has have he her here him his how i if in
into is it its just like me my no not now of on or our out she so some than that the their them then there these they this those
to too up us was we were what when where which who will with would you your""".split())


@dataclass
class Line:
    text: str
    box: tuple      # x0, y0, x1, y1 in pixels
    score: float
    rows: int = 1   # how many printed lines were joined into this one


class Reader:
    """RapidOCR on the CPU. Loaded on first use."""

    def __init__(self, min_score=0.75):
        self.min_score, self._engine = min_score, None

    def read(self, image):
        if self._engine is None:
            from rapidocr import RapidOCR
            self._engine = RapidOCR(params={"Global.log_level": "error"})
        out = self._engine(image)
        if out.boxes is None:
            return []
        lines = []
        for box, text, score in zip(out.boxes, out.txts, out.scores):
            if score >= self.min_score and text.strip():
                xs, ys = box[:, 0], box[:, 1]
                lines.append(Line(text.strip(), (int(xs.min()), int(ys.min()), int(xs.max()), int(ys.max())), float(score)))
        return sorted(lines, key=lambda l: (l.box[1] // 12, l.box[0]))


def words(text):
    """Words that carry meaning, lightly stemmed so 'polygons' matches 'polygon'."""
    found = re.findall(r"[^\W_]+", text.lower())
    return [re.sub(r"(ing|ed|es|s)$", "", w) if len(w) > 3 else w for w in found if w not in COMMON]


def said_share(text, speech):
    """How much of `text` was already spoken, 0 to 1."""
    mine = words(text)
    if not mine:
        return 1.0
    spoken = set(words(speech))
    return sum(w in spoken for w in mine) / len(mine)


def height_of(line):
    return line.box[3] - line.box[1]


def joined(lines):
    """Put wrapped lines back together: same size, same left edge, close below."""
    out = []
    for line in lines:
        for i, up in enumerate(out):
            h = min(height_of(line), height_of(up) / up.rows)
            gap = line.box[1] - up.box[3]
            if (abs(height_of(line) - height_of(up) / up.rows) < 0.3 * h and abs(line.box[0] - up.box[0]) < 0.6 * h
                    and -0.4 * h < gap < 0.8 * h and not line.text.lstrip().startswith(("•", "-", "–")) and line.text[:1].islower()):
                box = (min(up.box[0], line.box[0]), up.box[1], max(up.box[2], line.box[2]), line.box[3])
                out[i] = Line(f"{up.text} {line.text}", box, min(up.score, line.score), up.rows + 1)
                break
        else:
            out.append(line)
    return out


def title_of(lines, height):
    """The topmost of the largest text in the upper half, if it's clearly a heading."""
    size = lambda l: height_of(l) / l.rows
    top = [l for l in lines if l.box[1] < height / 2 and re.search(r"[^\W\d_]{3}", l.text) and l.box[2] - l.box[0] > height_of(l) / l.rows]
    if not top or size(biggest := max(top, key=size)) < 0.03 * height:
        return ""
    return min((l for l in top if size(l) >= 0.75 * size(biggest)), key=lambda l: l.box[1]).text


ADDRESS = re.compile(r"\S+@\S+|https?:|www\.|\w+\.(com|org|net|io|ae|gov|edu)\b", re.I)


def added(before, after):
    """Lines in `after` that weren't on the screen in `before`."""
    old = [set(words(l.text)) for l in before]
    new = []
    for line in after:
        mine = set(words(line.text))
        if mine and not any(len(mine & o) >= 0.7 * len(mine) for o in old):
            new.append(line)
    return new
