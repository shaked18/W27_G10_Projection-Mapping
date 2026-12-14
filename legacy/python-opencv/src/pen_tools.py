"""One-time setup for the smart pen.

  python src/pen_tools.py print                  make the pages to print (A4)
  python src/pen_tools.py calibrate --camera 1   calibrate the camera with the checkerboard
"""

from __future__ import annotations

import argparse
from pathlib import Path

import cv2
import numpy as np

import pen_config as cfg
from camera import CameraStream

OUT = Path(__file__).resolve().parent / "print"
PX_PER_MM = 300 / 25.4               # 300 DPI
A4 = (3508, 2480)                    # portrait, rows x cols
BOARD = (9, 6)                       # inner corners of the checkerboard
VIEWS = 20


def make_pages() -> None:
    OUT.mkdir(exist_ok=True)
    dic = cv2.aruco.getPredefinedDictionary(cfg.ARUCO_DICT)
    size_mm = cfg.MARKER_SIZE_M * 1000
    size = round(size_mm * PX_PER_MM)
    margin = round(10 * PX_PER_MM)
    for marker_id in cfg.TIP_OFFSETS_M:
        page = np.full(A4, 255, np.uint8)
        y, x = 500, (A4[1] - size) // 2
        page[y:y + size, x:x + size] = cv2.aruco.generateImageMarker(dic, marker_id, size)
        # Cut line: keeps the white margin the detector needs.
        cv2.rectangle(page, (x - margin, y - margin),
                      (x + size + margin, y + size + margin), 190, 2)
        cv2.putText(page, f"ID {marker_id}  black square = {size_mm:.0f} mm  (cut on the gray line)",
                    (300, y + size + margin + 120), cv2.FONT_HERSHEY_SIMPLEX, 2, 0, 4)
        path = OUT / f"pen_marker_{marker_id}.png"
        cv2.imwrite(str(path), page)
        print(f"Saved {path}")

    sq = round(25 * PX_PER_MM)
    rows, cols = BOARD[1] + 1, BOARD[0] + 1
    page = np.full(A4[::-1], 255, np.uint8)
    y0, x0 = (page.shape[0] - rows * sq) // 2, (page.shape[1] - cols * sq) // 2
    for r in range(rows):
        for c in range(cols):
            if (r + c) % 2 == 0:
                page[y0 + r * sq:y0 + (r + 1) * sq, x0 + c * sq:x0 + (c + 1) * sq] = 0
    path = OUT / "checkerboard.png"
    cv2.imwrite(str(path), page)
    print(f"Saved {path}")
    print("Print on A4 at 100% (no 'fit to page'), then measure the black square.")


def find_board(gray: np.ndarray) -> np.ndarray | None:
    ok, corners = cv2.findChessboardCorners(
        gray, BOARD, flags=cv2.CALIB_CB_ADAPTIVE_THRESH | cv2.CALIB_CB_NORMALIZE_IMAGE
        | cv2.CALIB_CB_FAST_CHECK)
    if not ok:
        return None
    return cv2.cornerSubPix(gray, corners, (7, 7), (-1, -1),
                            (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 30, 0.01))


def solve(views: list[np.ndarray], size: tuple[int, int]):
    """Returns (rms error in pixels, camera matrix, distortion)."""
    obj = np.zeros((BOARD[0] * BOARD[1], 3), np.float32)
    obj[:, :2] = np.mgrid[0:BOARD[0], 0:BOARD[1]].T.reshape(-1, 2)
    rms, K, dist, _, _ = cv2.calibrateCamera([obj] * len(views), views, size, None, None)
    return rms, K, dist


def calibrate(camera: int, resolution: tuple[int, int]) -> None:
    win = "Calibration"
    print(f"Move and TILT the checkerboard around the whole image. {VIEWS} views are "
          "taken automatically. q cancels.")
    cam = CameraStream(camera, *resolution).start()
    views: list[np.ndarray] = []
    seq = 0
    prev = None
    try:
        while len(views) < VIEWS and cam.running:
            f = cam.wait_newer(seq)
            if f is not None:
                seq = f.seq
                corners = find_board(cv2.cvtColor(f.image, cv2.COLOR_BGR2GRAY))
                img = f.image.copy()
                if corners is not None:
                    cv2.drawChessboardCorners(img, BOARD, corners, True)
                    still = prev is not None and np.abs(corners - prev).max() < 2
                    new = all(np.linalg.norm(corners - v, axis=2).mean() > 40 for v in views)
                    if still and new:
                        views.append(corners)
                prev = corners
                cv2.putText(img, f"{len(views)}/{VIEWS}  hold still, then move + tilt", (20, 40),
                            cv2.FONT_HERSHEY_SIMPLEX, 1, (0, 255, 255), 2, cv2.LINE_AA)
                cv2.imshow(win, img)
            if cv2.waitKey(1) & 0xFF in (ord("q"), 27):
                break
    finally:
        cam.stop()
        cv2.destroyAllWindows()
    if len(views) < VIEWS:
        print(cam.error or "Cancelled, nothing saved.")
        return
    rms, K, dist = solve(views, (cam.width, cam.height))
    np.savez(cfg.CALIBRATION_FILE, camera_matrix=K, dist_coeffs=dist,
             img_shape=[cam.width, cam.height])
    print(f"Saved {cfg.CALIBRATION_FILE}\nError: {rms:.2f} px "
          + ("(good)" if rms < 1 else "(high - try again with a flatter board and more tilt)"))


def main() -> None:
    p = argparse.ArgumentParser(description="Smart pen setup")
    p.add_argument("command", choices=["print", "calibrate"])
    p.add_argument("--camera", type=int, default=0)
    p.add_argument("--resolution", default="1280x720", help="same value as for main.py")
    a = p.parse_args()
    if a.command == "print":
        make_pages()
    else:
        w, h = a.resolution.lower().split("x")
        calibrate(a.camera, (int(w), int(h)))


if __name__ == "__main__":
    main()
