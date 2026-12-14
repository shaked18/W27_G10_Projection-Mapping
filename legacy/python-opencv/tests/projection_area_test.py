"""HARDWARE unit test: camera + projector — detecting the projected area.

Projects a white image, then runs ProjectionAreaDetector on live camera frames
and reports detection rate, corner jitter (stability) and detection time.
Run it in the real room lighting you will demo in.

    python "Unit Tests/projection_area_test.py" --camera 0 --seconds 10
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
from camera import CameraStream                    # noqa: E402
from displays import ProjectorWindow, find_projector  # noqa: E402
from projection_area import ProjectionAreaDetector  # noqa: E402


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--camera", type=int, default=0)
    p.add_argument("--seconds", type=float, default=10.0)
    a = p.parse_args()

    screen = find_projector()
    if screen is None:
        sys.exit("FAIL: projector not found as an extended display")
    proj = ProjectorWindow("area_test", screen, (screen.width, screen.height))
    proj.show(np.full((screen.height, screen.width, 3), 255, np.uint8))
    cv2.waitKey(1500)   # let projector + camera exposure settle

    cam = CameraStream(a.camera).start()
    det = ProjectionAreaDetector(smoothing=0.0)   # raw per-frame result for jitter
    found, total, times, corners = 0, 0, [], []
    last_seq, t_end = 0, time.perf_counter() + a.seconds
    try:
        while time.perf_counter() < t_end and cam.running:
            f = cam.wait_newer(last_seq, timeout=0.5)
            if f is None:
                continue
            last_seq = f.seq
            t0 = time.perf_counter()
            c = det.detect(f.image)
            times.append((time.perf_counter() - t0) * 1000)
            total += 1
            view = f.image.copy()
            if c is not None:
                found += 1
                corners.append(c)
                cv2.polylines(view, [c.astype(np.int32)], True, (0, 255, 0), 2)
            cv2.imshow("camera", view)
            proj.show(np.full((screen.height, screen.width, 3), 255, np.uint8))
            if cv2.waitKey(1) & 0xFF == ord("q"):
                break
    finally:
        cam.stop()
        cv2.destroyAllWindows()

    print("\n=== projection_area_test results ===")
    print(f"detected in {found}/{total} frames ({100 * found / max(total, 1):.0f}%)")
    print(f"detection time: mean {statistics.mean(times):.2f} ms, max {max(times):.2f} ms")
    if len(corners) > 1:
        arr = np.stack(corners)                     # N x 4 x 2
        jitter = arr.std(axis=0).max()
        mean = arr.mean(axis=0)
        print(f"corner jitter (max std): {jitter:.2f} px")
        print("mean corners TL,TR,BR,BL:", np.round(mean).astype(int).tolist())
        area = cv2.contourArea(mean.astype(np.float32)) / (cam.width * cam.height)
        print(f"projection covers {100 * area:.0f}% of the camera frame")
    print("PASS" if found / max(total, 1) > 0.95 else "CHECK: detection below 95%")


if __name__ == "__main__":
    main()
