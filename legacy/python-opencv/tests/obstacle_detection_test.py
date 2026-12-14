"""HARDWARE unit test: camera detection of physical objects on the projection.

Projects the black Breakout background, calibrates on the empty surface, then
asks you to place an object. Reports false positives on the empty surface,
detection rate with the object, and the processing time per frame.

    python "Unit Tests/obstacle_detection_test.py" --camera 0

Follow the prompts in the console. q = quit.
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
from camera_obstacles import CameraObstacleDetector   # noqa: E402
from displays import ProjectorWindow, find_projector  # noqa: E402
from projection_area import ProjectionAreaDetector    # noqa: E402


def run_phase(cam, proj, game, det, corners, gw, gh, seconds, title):
    hits, total, times, last_seq = 0, 0, [], 0
    t_end = time.perf_counter() + seconds
    while time.perf_counter() < t_end and cam.running:
        f = cam.wait_newer(last_seq, timeout=0.5)
        if f is None:
            continue
        last_seq = f.seq
        t0 = time.perf_counter()
        contours = det.detect(f.image, game, corners, gw, gh)
        times.append((time.perf_counter() - t0) * 1000)
        total += 1
        hits += bool(contours)
        view = f.image.copy()
        cv2.drawContours(view, det.cam_contours, -1, (255, 0, 255), 2)
        cv2.putText(view, f"{title}: {len(contours)} object(s)", (20, 40),
                    cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 255), 2)
        cv2.imshow("camera", view)
        proj.show(game)
        if cv2.waitKey(1) & 0xFF == ord("q"):
            break
    return hits, total, times


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--camera", type=int, default=0)
    p.add_argument("--seconds", type=float, default=8.0)
    a = p.parse_args()

    screen = find_projector()
    if screen is None:
        sys.exit("FAIL: projector not found as an extended display")
    gw, gh = screen.width, screen.height
    proj = ProjectorWindow("obstacle_test", screen, (gw, gh))
    white = np.full((gh, gw, 3), 255, np.uint8)
    black = np.zeros((gh, gw, 3), np.uint8)
    cv2.rectangle(black, (0, 0), (gw - 1, gh - 1), (255, 255, 255), 24)

    cam = CameraStream(a.camera).start()
    try:
        # 1. find the projected area on a white image
        proj.show(white)
        cv2.waitKey(1500)
        area = ProjectionAreaDetector()
        last_seq = 0
        for _ in range(30):
            f = cam.wait_newer(last_seq, 0.5)
            if f is not None:
                last_seq = f.seq
                area.update(f.image)
            cv2.waitKey(1)
        if area.corners is None:
            sys.exit("FAIL: projected area not found")
        corners = area.corners.copy()

        # 2. calibrate on the empty dark surface
        proj.show(black)
        input("Clear the surface, then press Enter to calibrate...")
        cv2.waitKey(1500)
        f = cam.wait_newer(0, 0.5)
        det = CameraObstacleDetector()
        det.calibrate(f.image)

        fp, n_empty, t_empty = run_phase(cam, proj, black, det, corners, gw, gh,
                                         a.seconds, "EMPTY")
        input("Place an object (box / hand) inside the projection, then press Enter...")
        tp, n_obj, t_obj = run_phase(cam, proj, black, det, corners, gw, gh,
                                     a.seconds, "OBJECT")
    finally:
        cam.stop()
        cv2.destroyAllWindows()

    times = t_empty + t_obj
    print("\n=== obstacle_detection_test results ===")
    print(f"false positives (empty surface): {fp}/{n_empty} frames")
    print(f"detected with object present  : {tp}/{n_obj} frames "
          f"({100 * tp / max(n_obj, 1):.0f}%)")
    print(f"processing time: mean {statistics.mean(times):.1f} ms, max {max(times):.1f} ms")
    ok = fp <= 0.05 * n_empty and tp >= 0.9 * n_obj
    print("PASS" if ok else "CHECK: too many false positives or missed detections")


if __name__ == "__main__":
    main()
