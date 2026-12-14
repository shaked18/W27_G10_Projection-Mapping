"""Smart pen: touch state from the ESP32, and the canvas it draws on."""

import socket
import time

import cv2
import numpy as np


class PenButton:
    """Latest touch state sent by the ESP32 ("PEN,<seq>,<0|1>")."""
    TIMEOUT = 0.3   # no packets for this long -> treat the pen as lifted

    def __init__(self, port):
        self._sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        self._sock.bind(("0.0.0.0", port))
        self._sock.setblocking(False)
        self._down, self._t = False, float("-inf")

    def pressed(self):
        while True:
            try:
                parts = self._sock.recv(64).decode(errors="ignore").split(",")
            except BlockingIOError:
                break
            if len(parts) == 3 and parts[0] == "PEN":
                self._down, self._t = parts[2].strip() == "1", time.perf_counter()
        return self._down and self.connected

    @property
    def connected(self):
        return time.perf_counter() - self._t < self.TIMEOUT

    def close(self):
        self._sock.close()


class DrawingCanvas:
    MAX_GAP = 0.25   # marker hidden longer than this -> don't join the line across the gap

    def __init__(self, width, height):
        self.w, self.h = width, height
        self.clear()

    def clear(self):
        self.img = np.full((self.h, self.w, 3), 60, np.uint8)
        cv2.rectangle(self.img, (0, 0), (self.w - 1, self.h - 1), (255, 255, 255), 24)
        self._last = None
        self._last_t = 0.0

    def update(self, tip_px, area_corners, pressed):
        """Returns True if something was drawn."""
        if not pressed:
            self._last = None
            return False
        if tip_px is None or area_corners is None:
            return False          # marker hidden for a moment: keep the stroke open
        dst = np.float32([[0, 0], [self.w - 1, 0], [self.w - 1, self.h - 1], [0, self.h - 1]])
        H = cv2.getPerspectiveTransform(np.float32(area_corners), dst)
        x, y = cv2.perspectiveTransform(np.float32([[tip_px]]), H)[0, 0]
        if not (0 <= x < self.w and 0 <= y < self.h):
            self._last = None
            return False
        now = time.perf_counter()
        if now - self._last_t > self.MAX_GAP:
            self._last = None
        p = (int(x), int(y))
        cv2.line(self.img, self._last or p, p, (0, 255, 255), 6, cv2.LINE_AA)
        self._last, self._last_t = p, now
        return True
