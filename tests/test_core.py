import cv2
import numpy as np
import pytest

from screenoutloud.narrate import Narrator, shorten
from screenoutloud.text import Line, added, joined, said_share, title_of
from screenoutloud.timing import pauses, when_to_speak
from screenoutloud.watch import Change, ScreenWatcher


def slide(text="Results", extra=(), camera=None, side="left"):
    img = np.full((576, 1024, 3), 20, np.uint8)
    cv2.putText(img, text, (420, 90), 0, 1.4, (255, 255, 255), 3)
    for i, t in enumerate(extra):
        cv2.putText(img, t, (420, 200 + 60 * i), 0, 1.1, (255, 255, 255), 2)
    if camera is not None:
        rng = np.random.default_rng(camera)
        tile = cv2.resize(rng.integers(0, 255, (18, 20, 3), np.uint8), (300, 400))
        img[90:490, 0:300] = tile
        if side == "right":
            img = img[:, ::-1].copy()
    return img


def run(frames, fps=2):
    w = ScreenWatcher(fps=fps)
    return [c for i, f in enumerate(frames) if (c := w.feed(f, i / fps))], w


def test_still_screen_is_reported_once():
    events, _ = run([slide()] * 20)
    assert [e.kind for e in events] == ["new"]


def test_added_bullet_is_an_update_with_its_place():
    events, _ = run([slide()] * 10 + [slide(extra=["Sales went up"])] * 10)
    assert [e.kind for e in events] == ["new", "update"]
    x0, y0, x1, y1 = events[1].box
    assert y0 < 200 < y1 + 10 and x0 < 440


def test_animation_is_reported_once_when_it_settles():
    moving = [slide(extra=["Sales went up"[:n]]) for n in range(1, 13)]
    events, _ = run([slide()] * 10 + moving + [moving[-1]] * 10)
    assert len(events) == 2


@pytest.mark.parametrize("side", ["left", "right"])
def test_moving_camera_is_ignored_but_the_slide_is_not(side):
    before = [slide(camera=i, side=side) for i in range(80)]
    after = [slide("Costs", ["Rent", "Travel"], camera=100 + i, side=side) for i in range(40)]
    events, w = run(before + after)
    late = [e for e in events if e.time > 20]
    assert len(late) == 1 and late[0].time == pytest.approx(40, abs=1)
    assert late[0].screen.shape[1] < 800


def test_full_screen_camera_is_said_once():
    rng = np.random.default_rng(1)
    frames = [cv2.resize(rng.integers(0, 255, (18, 32, 3), np.uint8), (1024, 576)) for _ in range(80)]
    events, _ = run(frames)
    assert [e.kind for e in events][-1:] == ["camera"] and sum(e.kind == "camera" for e in events) == 1


def test_said_share():
    assert said_share("Biggest gap", "so we look for the biggest gaps here") == 1
    assert said_share("Rotation C.O", "nothing like that") == 0


L = lambda t, y, size=30, x=100: Line(t, (x, y, x + 300, y + size), 0.9)


def test_title_and_added_lines():
    a = [L("Other problems", 40, 40), L("First point", 150)]
    b = a + [L("Second item entirely", 200)]
    assert title_of(a, 576) == "Other problems"
    assert [l.text for l in added(a, b)] == ["Second item entirely"]


class Reads:
    def __init__(self, *pages): self.pages = list(pages)
    def read(self, _): return self.pages.pop(0)


def change(kind="new", drawn=False):
    img = np.zeros((576, 700, 3), np.uint8)
    if drawn:
        img[150:450, 100:600] = (0, 200, 0)
    return Change(1.0, 2.0, kind, 0.5, img, (0, 0, 700, 576))


def test_says_only_what_was_not_said():
    n = Narrator(Reads([L("Quarterly results", 40, 40), L("Rent doubled", 200)]))
    assert n.tell(change(), "here are the quarterly results").text == "Rent doubled."
    n = Narrator(Reads([L("Quarterly results", 40, 40)]))
    assert n.tell(change(), "here are the quarterly results").source == "skipped"


def test_picture_is_described_and_new_bullets_are_read():
    asked = []
    n = Narrator(Reads([L("Map", 40, 40)], [L("Map", 40, 40), L("Second bullet", 480)]),
                 lambda *a: asked.append(a) or "A green box fills the middle")
    assert n.tell(change(drawn=True)).text == "New slide: Map. A green box fills the middle."
    assert n.tell(change("update", drawn=True)).text == "Added: Second bullet."
    assert len(asked) == 1


def test_without_a_picture_model_it_admits_it():
    assert "can't describe" in Narrator(Reads([L("Map", 40, 40)])).tell(change(drawn=True)).text


def test_long_slides_are_cut_short():
    assert shorten(["one two three"] * 12).endswith("And 4 more lines")


def test_waits_for_a_pause_but_not_for_ever():
    level = np.r_[np.full(40, 1.0), np.full(10, 0.01), np.full(200, 1.0)]
    gaps = pauses(level)
    assert gaps == [(2.0, 2.5)]
    assert when_to_speak(1.0, gaps) == 2.0
    assert when_to_speak(1.0, [(30, 31)]) == 7.0


def test_wrapped_title_is_joined_and_chosen_over_a_small_logo():
    lines = joined([L("logo inc", 60, 22), L("Falling off the edge", 150, 40), L("of the world", 196, 40), L("me@example.com", 400, 20)])
    assert [l.text for l in lines] == ["logo inc", "Falling off the edge of the world", "me@example.com"]
    assert title_of(lines, 576) == "Falling off the edge of the world"


def test_addresses_are_not_read_out():
    said = Narrator(Reads([L("Thank you", 40, 40), L("me@example.com", 400)])).tell(change())
    assert "example" not in said.text and "example" in said.detail


def test_description_loses_repeats_and_filler():
    pytest.importorskip("PIL")
    from screenoutloud.picture import tidy
    assert tidy("The image shows a blue shape. The shape is blue. A new element has been added. The shape is") == "A blue shape."


def test_sideways_numbers_are_not_titles():
    assert title_of([Line("7572166.66", (600, 200, 620, 300), 0.9), L("Bounds of the map", 40, 30)], 576) == "Bounds of the map"


def test_tiny_marks_are_located_not_guessed():
    n = Narrator(Reads([L("Map", 40, 40)], [L("Map", 40, 40)]), lambda *a: "A green box")
    n.tell(change(drawn=True))
    mark = change("update", drawn=True)
    mark.box = (600, 500, 640, 520)
    assert n.tell(mark).text == "Something small was marked in the bottom right of the screen."
