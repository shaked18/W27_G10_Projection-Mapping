"""HARDWARE + COMMUNICATION unit test: projector over HDMI as an extended display.

1. Lists the displays the OS reports and finds the projector (first non-primary one).
2. Opens a fullscreen window on it and cycles test patterns so you can check
   by eye: full coverage (no desktop visible), sharpness/focus (grid),
   colours (bars) and brightness (white).

    python "Unit Tests/projector_display_test.py"
    python "Unit Tests/projector_display_test.py" --pos 1920x0 --size 1280x720   # manual placement

Keys: Space = next pattern, q = quit.
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from displays import ProjectorWindow, Screen, find_projector  # noqa: E402


def size(text: str) -> tuple[int, int]:
    w, h = text.lower().split("x")
    return int(w), int(h)


def patterns(w: int, h: int) -> list[tuple[str, np.ndarray]]:
    white = np.full((h, w, 3), 255, np.uint8)
    black = np.zeros((h, w, 3), np.uint8)
    cv2.rectangle(black, (0, 0), (w - 1, h - 1), (255, 255, 255), 6)

    grid = np.zeros((h, w, 3), np.uint8)
    for x in range(0, w, 80):
        cv2.line(grid, (x, 0), (x, h), (255, 255, 255), 1)
    for y in range(0, h, 80):
        cv2.line(grid, (0, y), (w, y), (255, 255, 255), 1)
    cv2.rectangle(grid, (0, 0), (w - 1, h - 1), (0, 0, 255), 4)

    bars = np.zeros((h, w, 3), np.uint8)
    cols = [(255, 255, 255), (0, 255, 255), (255, 255, 0), (0, 255, 0),
            (255, 0, 255), (0, 0, 255), (255, 0, 0), (0, 0, 0)]
    bw = w // len(cols)
    for i, c in enumerate(cols):
        bars[:, i * bw:(i + 1) * bw] = c
    return [("white", white), ("black + border", black), ("grid 80px", grid), ("colour bars", bars)]


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--pos", type=size, default=None, metavar="XxY")
    p.add_argument("--size", type=size, default=None, metavar="WxH")
    p.add_argument("--seconds", type=float, default=0,
                   help="auto mode: show each pattern for this long, then exit")
    a = p.parse_args()

    screen = find_projector()
    if a.pos is not None:
        w, h = a.size or (1280, 720)
        screen = Screen(*a.pos, w, h, False)
    if screen is None:
        print("FAIL: no projector found as an extended display (see message above).")
        sys.exit(1)
    print(f"PASS: projector detected {screen.width}x{screen.height} at ({screen.x},{screen.y})")

    w, h = screen.width, screen.height
    win = ProjectorWindow("projector_test", screen, (w, h))
    pats = patterns(w, h)
    i, t0, shows = 0, time.perf_counter(), 0
    t_next = t0 + a.seconds
    while True:
        name, img = pats[i]
        label = img.copy()
        cv2.putText(label, f"{name}  ({w}x{h})  Space=next q=quit", (30, h - 30),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.8, (128, 128, 128), 2, cv2.LINE_AA)
        win.show(label)
        shows += 1
        k = cv2.waitKey(1) & 0xFF
        if k == ord("q"):
            break
        if a.seconds and time.perf_counter() >= t_next:
            k = ord(" ")
            t_next += a.seconds
            if i == len(pats) - 1:
                break
        if k == ord(" "):
            i = (i + 1) % len(pats)
    fps = shows / (time.perf_counter() - t0)
    x, y, ww, wh = cv2.getWindowImageRect("projector_test")
    print(f"window image rect: {ww}x{wh} at ({x},{y})  ->  "
          + ("PASS: covers the projector" if (x, y, ww, wh) == (screen.x, screen.y, w, h)
             else "CHECK: window does not exactly cover the projector"))
    cv2.destroyAllWindows()
    print(f"window refresh rate on projector: {fps:.1f} fps")
    print("Record by eye: does the image fill the whole projection with no desktop/taskbar? "
          "Is the grid sharp? Are colours correct?")


if __name__ == "__main__":
    main()
