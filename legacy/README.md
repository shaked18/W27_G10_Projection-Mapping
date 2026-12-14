# Legacy: Python/OpenCV version (archived)

This is the first version of the project. It was replaced by the web app in `web/` (p5.js + p5.mapper).
It is kept for reference and for the unit-test report.

- `python-opencv/src/`: desktop app (camera-based projection-area and obstacle detection, Breakout, Snake,
  and Draw with the smart pen: `smart_pen.py`, `aruco_localizer.py`, `pen_config.py`)
- `python-opencv/src/pen_tools.py`: still used by the web app's Draw mode. It prints the pen marker
  (`python src/pen_tools.py print`) and calibrates the camera lens with a checkerboard
  (`python src/pen_tools.py calibrate --camera N`); `web/launch.py` reads the saved
  `camera_calibration.npz`. Keep `pen_config.py` in step with `CONFIG.pen` in `web/src/config.js`.
- `python-opencv/tests/`: tests for that code (camera, projector display, projection area,
  obstacles, latency, software units)

Run from `legacy/python-opencv/`:

```bash
pip install -r src/requirements.txt
python src/main.py
python tests/test_software_units.py
```

Known: 2 of the 30 software tests (`TestProjectionAreaDetector`: dark frame, dropout) already
failed before the code was archived.
