"""COMMUNICATION unit test: end-to-end PC -> HDMI -> projector -> camera -> USB -> PC latency.

The projector flips between black and white; the camera watches the projected
area and we time how long it takes until the camera sees the change. This is
the delay a player feels between moving an object and the game reacting.

    python "Unit Tests/latency_test.py" --camera 0 --flips 20

Point the camera at the projection. q = quit.
"""

from __future__ import annotations

import argparse
import statistics
import sys
import time
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from camera import CameraStream                       # noqa: E402
from displays import ProjectorWindow, find_projector  # noqa: E402


def gray(img: np.ndarray) -> np.ndarray:
    return cv2.GaussianBlur(cv2.cvtColor(img, cv2.COLOR_BGR2GRAY), (9, 9), 0).astype(np.float32)


def mean_brightness(img: np.ndarray, mask: np.ndarray) -> float:
    """Mean brightness over the pixels the projector actually lights."""
    return float(gray(img)[mask].mean())


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--camera", type=int, default=0)
    p.add_argument("--flips", type=int, default=20)
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--height", type=int, default=720)
    a = p.parse_args()

    screen = find_projector()
    if screen is None:
        sys.exit("FAIL: projector not found as an extended display")
    w, h = screen.width, screen.height
    proj = ProjectorWindow("latency_test", screen, (w, h))
    imgs = [np.zeros((h, w, 3), np.uint8), np.full((h, w, 3), 255, np.uint8)]

    cam = CameraStream(a.camera, a.width, a.height).start()
    lat, last_seq = [], 0
    try:
        # find the projection in the camera image: pixels that change black -> white
        frames = []
        for img in imgs:
            proj.show(img)
            cv2.waitKey(1000)
            f = cam.wait_newer(last_seq, 0.5)
            last_seq = f.seq
            frames.append(f.image)
        diff = gray(frames[1]) - gray(frames[0])
        mask = diff > max(8.0, 0.5 * float(np.percentile(diff, 99)))
        print(f"projection covers {100 * mask.mean():.0f}% of the camera image")
        if mask.mean() < 0.01:
            sys.exit("FAIL: camera cannot see the projection change (point it at the projection)")
        levels = [mean_brightness(fr, mask) for fr in frames]
        thresh = sum(levels) / 2
        print(f"dark {levels[0]:.0f}, bright {levels[1]:.0f}, threshold {thresh:.0f}")
        if levels[1] - levels[0] < 10:
            sys.exit("FAIL: camera cannot see the projection change (point it at the projection)")

        state = 1
        for _ in range(a.flips):
            state ^= 1
            proj.show(imgs[state])
            cv2.waitKey(1)
            t0 = time.perf_counter()
            while time.perf_counter() - t0 < 1.0:
                f = cam.wait_newer(last_seq, 0.05)
                if f is None:
                    continue
                last_seq = f.seq
                b = mean_brightness(f.image, mask)
                if (b > thresh) == bool(state):
                    lat.append((f.t_capture - t0) * 1000)
                    break
            cv2.waitKey(300)
    finally:
        cam.stop()
        cv2.destroyAllWindows()

    if not lat:
        sys.exit("FAIL: no transitions observed")
    print("\n=== latency_test results ===")
    print(f"transitions measured: {len(lat)}/{a.flips}")
    print(f"PC->projector->camera->PC latency: mean {statistics.mean(lat):.0f} ms, "
          f"min {min(lat):.0f} ms, max {max(lat):.0f} ms")


if __name__ == "__main__":
    main()
