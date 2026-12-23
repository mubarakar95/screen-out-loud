"""Find a pause to speak in."""
import numpy as np

STEP = 0.05


def loudness(samples, rate):
    n = int(rate * STEP)
    x = samples[: len(samples) // n * n].reshape(-1, n).astype(np.float32)
    return np.sqrt((x ** 2).mean(axis=1) + 1e-9)


def pauses(level, shortest=0.35):
    """(start, end) in seconds of each stretch quieter than speech."""
    speech, floor = np.percentile(level, 80), np.percentile(level, 5)
    quiet = level < floor + 0.18 * (speech - floor)
    edges = np.flatnonzero(np.diff(np.r_[0, quiet.astype(int), 0]))
    return [(a * STEP, b * STEP) for a, b in zip(edges[::2], edges[1::2]) if (b - a) * STEP >= shortest]


def when_to_speak(ready, gaps, patience=6.0):
    """The first pause after `ready`, or `ready` + `patience` if the speaker never stops."""
    for a, b in gaps:
        if b - 0.15 > ready:
            start = max(a, ready)
            return start if start <= ready + patience else ready + patience
    return ready
