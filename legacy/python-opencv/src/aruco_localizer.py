"""Find where the smart pen's tip is, using the ArUco marker glued to the pen.

marker corners -> marker pose (solvePnP) -> tip position in camera pixels.
Sizes and offsets come from pen_config.py. The result is only meaningful as a
point on the projection surface while the tip touches it.
"""
import os
import cv2
import numpy as np


class ArucoDetector:
    def __init__(self, config):
        params = cv2.aruco.DetectorParameters()
        params.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
        self._detector = cv2.aruco.ArucoDetector(
            cv2.aruco.getPredefinedDictionary(config.ARUCO_DICT), params)
        self._tips = {i: np.float32(t).reshape(1, 3)
                      for i, t in config.TIP_OFFSETS_M.items()}
        h = config.MARKER_SIZE_M / 2
        self._obj_points = np.float32([[-h, h, 0], [h, h, 0], [h, -h, 0], [-h, -h, 0]])
        self._calib = (np.load(config.CALIBRATION_FILE)
                       if os.path.exists(config.CALIBRATION_FILE) else None)

    def _intrinsics(self, frame):
        h, w = frame.shape[:2]
        if self._calib is None:   # rough guess; calibrate for real accuracy
            return np.array([[w, 0, w / 2], [0, w, h / 2], [0, 0, 1]], float), None
        K = self._calib["camera_matrix"].copy()
        cw, ch = self._calib["img_shape"]
        K[0] *= w / cw
        K[1] *= h / ch
        return K, self._calib["dist_coeffs"]

    def find_tip(self, frame):
        """Pen-tip position in camera pixels, or None if no pen marker is visible."""
        corners, ids, _ = self._detector.detectMarkers(frame)
        if ids is None:
            return None
        pen = [(cv2.contourArea(c[0]), c[0], int(i))
               for c, i in zip(corners, ids.ravel()) if int(i) in self._tips]
        if not pen:
            return None
        _, quad, marker_id = max(pen, key=lambda p: p[0])   # biggest = most reliable
        K, dist = self._intrinsics(frame)
        ok, rvec, tvec = cv2.solvePnP(self._obj_points, quad, K, dist,
                                      flags=cv2.SOLVEPNP_IPPE_SQUARE)
        if not ok:
            return None
        px, _ = cv2.projectPoints(self._tips[marker_id], rvec, tvec, K, dist)
        return px.reshape(2)
