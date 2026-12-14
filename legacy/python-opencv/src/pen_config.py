"""Smart pen settings. Measure your own pen and edit the numbers here."""

from pathlib import Path

import cv2

ARUCO_DICT = cv2.aruco.DICT_4X4_50
MARKER_SIZE_M = 0.05        # printed black square, WITHOUT the white margin (measure it!)
PEN_LENGTH_M = 0.17         # touch sensor -> marker on the back end

# Touch sensor position as seen from each marker's center, in meters:
#   x = marker's right, y = marker's top, z = out of the paper, towards the viewer.
TIP_OFFSETS_M = {
    5: (0, 0, -PEN_LENGTH_M),           # marker ID 5, centered on the back end
    # Optional side markers (IDs 1-4), printed top towards the back end of the pen:
    #   D = marker center -> sensor, along the pen;  T = box thickness at that side
    # 1: (0, -D, -T / 2),
}

PEN_UDP_PORT = 5005         # must match pc_port in ESP32/smart_pen/smart_pen.ino
CALIBRATION_FILE = str(Path(__file__).with_name("camera_calibration.npz"))
