## This folder contains Validation tests done to check sensors/hardware parts

Report: `UNIT TESTS REPORT - Projection Mapping - GROUP 10.docx`

Run from the repo root (needs `pip install -r src/requirements.txt`).

| Test | Needs | Command |
|---|---|---|
| Software modules (games, detectors) | nothing | `python "Unit Tests/test_software_units.py"` |
| USB camera + USB video stream | camera | `python "Unit Tests/camera_test.py" --camera N` (add `--no-mjpg` for raw) |
| Projector / HDMI extended display | projector in *Extend* mode | `python "Unit Tests/projector_display_test.py"` |
| Projected-area detection | camera + projector | `python "Unit Tests/projection_area_test.py" --camera N` |
| Physical object detection | camera + projector + a box | `python "Unit Tests/obstacle_detection_test.py" --camera N` |
| End-to-end latency | camera aimed at projection | `python "Unit Tests/latency_test.py" --camera N` |

`python "Unit Tests/camera_test.py" --list` shows the available camera indices.
