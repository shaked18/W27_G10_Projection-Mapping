"""HARDWARE + COMMUNICATION unit test: USB (UVC) camera.

Checks that the camera opens, which resolution / frame rate it really delivers
over USB (MJPG vs raw YUY2), and the driver-to-application frame latency.

    python "Unit Tests/camera_test.py"                 # camera 0, 1280x720@60, MJPG
    python "Unit Tests/camera_test.py" --camera 1 --seconds 20 --no-mjpg
    python "Unit Tests/camera_test.py" --list

Press q in the preview window to stop early.
"""

from __future__ import annotations

import argparse
import statistics
import sys
import time
from pathlib import Path

import cv2

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))
from camera import CameraStream, list_cameras  # noqa: E402


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--camera", type=int, default=0)
    p.add_argument("--width", type=int, default=1280)
    p.add_argument("--height", type=int, default=720)
    p.add_argument("--fps", type=int, default=60)
    p.add_argument("--seconds", type=float, default=10.0)
    p.add_argument("--no-mjpg", action="store_true")
    p.add_argument("--list", action="store_true")
    a = p.parse_args()

    if a.list:
        for idx, w, h in list_cameras():
            print(f"camera {idx}: {w}x{h}")
        return

    t_open = time.perf_counter()
    cam = CameraStream(a.camera, a.width, a.height, a.fps, mjpg=not a.no_mjpg).start()
    open_ms = (time.perf_counter() - t_open) * 1000
    print(f"opened camera {a.camera} in {open_ms:.0f} ms: requested {a.width}x{a.height}@{a.fps} "
          f"{'MJPG' if not a.no_mjpg else 'raw'} -> got {cam.width}x{cam.height}")

    latencies, gaps, frames, last_seq, skipped = [], [], 0, 0, 0
    t_end = time.perf_counter() + a.seconds
    last_t = None
    try:
        while time.perf_counter() < t_end and cam.running:
            f = cam.wait_newer(last_seq, timeout=0.5)
            if f is None:
                continue
            now = time.perf_counter()
            if last_seq:
                skipped += f.seq - last_seq - 1
            last_seq = f.seq
            frames += 1
            latencies.append((now - f.t_capture) * 1000)
            if last_t is not None:
                gaps.append((f.t_capture - last_t) * 1000)
            last_t = f.t_capture
            cv2.imshow("camera_test", f.image)
            if cv2.waitKey(1) & 0xFF == ord("q"):
                break
    finally:
        cam.stop()
        cv2.destroyAllWindows()

    if cam.error:
        print("ERROR:", cam.error)
    if not gaps:
        print("FAIL: no frames received")
        sys.exit(1)
    fps = 1000 / statistics.mean(gaps)
    print("\n=== camera_test results ===")
    print(f"resolution          : {cam.width}x{cam.height}")
    print(f"capture fps         : {fps:.1f} (requested {a.fps})")
    print(f"frame interval      : mean {statistics.mean(gaps):.1f} ms, max {max(gaps):.1f} ms")
    print(f"driver->app latency : mean {statistics.mean(latencies):.2f} ms, "
          f"max {max(latencies):.2f} ms")
    print(f"frames shown/skipped: {frames}/{skipped} (skipped = stale frames dropped on purpose)")
    print("PASS" if cam.width >= a.width * 0.9 and fps >= 25 else "CHECK: below 25 fps or lower resolution")


if __name__ == "__main__":
    main()
