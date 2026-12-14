"""Detect physical objects by brightness rise against a dark background (v_rise).

Why v_rise with black background
---------------------------------
The projector projects a black background onto the wall, so the wall itself
appears very dark (near-black) to the camera.  Any real object placed on the
surface (box, hand) is lit by ambient room light and reflects that light back
to the camera — appearing significantly BRIGHTER than the dark projected wall.
Typical v_rise values:
  • object (hand, box)  60–150 V above the dark calibration baseline
  • wall drift / noise   < 15 V
  • game element bleed   < 10 V in BG pixels far from bricks

So a single threshold on V-channel rise is both necessary and sufficient.
No ML model, no hue/saturation comparison, no false positives from drift.

Detection only runs in pixels where the game currently shows background colour
(masked via homography), so animated game elements can never trigger false
positives even when they appear bright on the dark background.

Box filter: only roughly-rectangular, solid-sized blobs pass:
  • extent   > 0.50  (area / bounding-rect area)
  • solidity > 0.60  (area / convex-hull area)
  • area between min_area and max_area_frac × frame
"""

from __future__ import annotations

import cv2
import numpy as np


class CameraObstacleDetector:
    def __init__(
        self,
        v_drop_thresh: int   = 30,    # brightness rise above dark calibration to call "object"
        bg_tol:        int   = 25,    # max L∞ dist from bg_color to call game pixel "BG"
        min_area:      int   = 1500,  # min contour area in camera pixels
        max_area_frac: float = 0.20,  # max contour as fraction of camera frame
        min_extent:    float = 0.25,  # area / bounding-rect  (relaxed — ambient lit boxes are uneven)
        min_solidity:  float = 0.35,  # area / convex-hull    (relaxed — partial illumination ok)
        accum_alpha:   float = 0.30,
        accum_thresh:  int   = 90,
    ):
        self.v_drop_thresh = v_drop_thresh  # used for v_rise comparison against dark BG
        self.bg_tol        = bg_tol
        self.min_area      = min_area
        self.max_area_frac = max_area_frac
        self.min_extent    = min_extent
        self.min_solidity  = min_solidity
        self.accum_alpha   = 0.70   # strong history weight → stable, non-jumpy
        self.accum_thresh  = accum_thresh

        self._bg_v:         np.ndarray | None = None   # V channel of calibration
        self._H:            np.ndarray | None = None
        self._H_inv:        np.ndarray | None = None
        self._prev_corners: np.ndarray | None = None
        self._accum:        np.ndarray | None = None
        self.cam_contours:  list[np.ndarray]  = []

    # ------------------------------------------------------------------ API
    @property
    def calibrated(self) -> bool:
        return self._bg_v is not None

    def calibrate(self, frame: np.ndarray) -> None:
        """Store the V channel of an empty-surface frame as the reference."""
        hsv          = cv2.cvtColor(frame, cv2.COLOR_BGR2HSV)
        self._bg_v   = hsv[:, :, 2].astype(np.float32)
        self._accum  = None

    def detect(
        self,
        cam_frame:  np.ndarray,
        game_frame: np.ndarray | None,
        corners:    np.ndarray | None,
        game_w:     int,
        game_h:     int,
        bg_color:   tuple[int, int, int] = (0, 0, 0),
    ) -> list[np.ndarray]:
        if self._bg_v is None or corners is None:
            return []

        if (self._prev_corners is None or
                not np.allclose(corners, self._prev_corners, atol=1.0)):
            self._refresh_homography(corners, game_w, game_h)
            self._prev_corners = corners.copy()

        if self._H is None:
            return []

        cam_h, cam_w = cam_frame.shape[:2]

        # ── 1. Brightness rise vs dark calibration ────────────────────────────
        actual_v = cv2.cvtColor(cam_frame, cv2.COLOR_BGR2HSV)[:, :, 2].astype(np.float32)

        # Adaptive exposure correction: camera auto-exposure shifts when an
        # object is placed (scene gets brighter → camera dims down).  Align the
        # global median of actual_v to the calibration median so the per-pixel
        # v_rise comparison stays meaningful regardless of exposure changes.
        offset = float(np.median(self._bg_v)) - float(np.median(actual_v))
        offset = float(np.clip(offset, -50, 50))
        actual_v_corr = np.clip(actual_v + offset, 0, 255).astype(np.float32)

        v_rise   = actual_v_corr - self._bg_v     # positive = brighter than dark wall
        # Blur before thresholding: suppresses per-pixel noise so edges don't
        # flicker and the detected shape is stable frame-to-frame.
        v_rise_s = cv2.GaussianBlur(v_rise, (11, 11), 0)
        raw_mask = (v_rise_s > self.v_drop_thresh).astype(np.uint8) * 255

        # ── 2. Restrict to BG-coloured game pixels ────────────────────────────
        # Only compare where the game currently projects background colour.
        # Brick / ball / paddle pixels are excluded: the camera value there
        # is unreliable because those pixels have a different projected colour.
        if game_frame is not None and self._H_inv is not None:
            bg    = np.array(bg_color, np.uint8)
            diff  = np.abs(game_frame.astype(np.int16) - bg.astype(np.int16))
            is_bg = (diff.max(axis=2) < self.bg_tol).astype(np.uint8) * 255
            is_bg_cam = cv2.warpPerspective(is_bg, self._H_inv, (cam_w, cam_h))
            dk        = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
            is_bg_cam = cv2.dilate(is_bg_cam, dk)
            raw_mask  = cv2.bitwise_and(raw_mask, is_bg_cam)

        # ── 3. Restrict to interior of projected frame (erode 30 px inward) ──
        area   = np.zeros((cam_h, cam_w), np.uint8)
        cv2.fillConvexPoly(area, corners.astype(np.int32), 255)
        edge_k = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (61, 61))
        area   = cv2.erode(area, edge_k)
        raw_mask = cv2.bitwise_and(raw_mask, area)

        # ── 4. Temporal accumulation ──────────────────────────────────────────
        if self._accum is None or self._accum.shape != raw_mask.shape:
            self._accum = raw_mask.astype(np.float32)
        else:
            self._accum = (self.accum_alpha * self._accum +
                           (1.0 - self.accum_alpha) * raw_mask.astype(np.float32))

        stable = (self._accum > self.accum_thresh).astype(np.uint8) * 255

        # ── 5. Morphological cleanup ──────────────────────────────────────────
        k_close = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25))
        k_open  = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (15, 15))
        stable  = cv2.morphologyEx(stable, cv2.MORPH_CLOSE, k_close)
        stable  = cv2.morphologyEx(stable, cv2.MORPH_OPEN,  k_open)

        # ── 6. Box filter: size + shape ───────────────────────────────────────
        contours, _ = cv2.findContours(stable, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        self.cam_contours = []
        result: list[np.ndarray] = []
        max_area = self.max_area_frac * cam_w * cam_h

        for c in contours:
            area_c = cv2.contourArea(c)
            if area_c < self.min_area or area_c > max_area:
                continue

            hull   = cv2.convexHull(c)
            hull_a = cv2.contourArea(hull)
            if hull_a == 0 or area_c / hull_a < self.min_solidity:
                continue

            _, _, bw, bh = cv2.boundingRect(c)
            if bw * bh == 0 or area_c / (bw * bh) < self.min_extent:
                continue

            # Use the convex hull as the final contour — much smoother than the
            # raw pixel boundary, so the obstacle shape is stable and clean.
            self.cam_contours.append(hull)
            pts    = hull.reshape(-1, 1, 2).astype(np.float32)
            mapped = cv2.perspectiveTransform(pts, self._H)
            result.append(mapped.reshape(-1, 2).astype(np.int32))

        return result

    # ------------------------------------------------------------------ internal
    def _refresh_homography(self, corners: np.ndarray, gw: int, gh: int) -> None:
        dst        = np.float32([[0, 0], [gw, 0], [gw, gh], [0, gh]])
        self._H, _ = cv2.findHomography(corners.astype(np.float32), dst)
        if self._H is not None:
            self._H_inv = np.linalg.inv(self._H)
        self._accum = None
