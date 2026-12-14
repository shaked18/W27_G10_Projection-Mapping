// Central settings. Change values here, not inside the modules.
const CONFIG = {
  // ---- Startup marker ("barcode") calibration ----
  markers: {
    enabled: true,        // run marker calibration at startup
    // js-aruco2 default dictionary (6x6 bits). Detection and drawing both use it,
    // so the projected markers always match what the detector looks for.
    dictionary: "ARUCO_MIP_36h12",
    ids: [0, 1, 2, 3],    // order: top-left, top-right, bottom-right, bottom-left of the projection
    sizeFrac: 0.24,       // marker side as a fraction of min(canvas width, height)
    marginFrac: 0.04,     // gap from the canvas edge, fraction of min(width, height)
    stableFrames: 6,      // all markers must be seen this many detections in a row
    detectEveryMs: 120,   // how often a camera frame is analysed
    // Frames are scaled to this width before detection. 640 was too small in tests
    // (markers far from the camera were missed); lower it only if detection is slow.
    detectWidth: 1280,
    storageKey: "pm.cameraCalibration",
  },

  // ---- Camera (browser getUserMedia) ----
  camera: {
    // Part of the camera's name. Only this camera is used; if it is missing calibration shows
    // an error instead of using another camera. Empty = browser default camera.
    // The browser console lists the connected camera names.
    labelContains: "Arducam", // USB camera "Arducam_16MP" (not the laptop's "Integrated Camera")
    width: 1280,
    height: 720,
  },

  // ---- Smart pen (ESP32/smart_pen + ArUco marker on the pen, seen by the USB camera) ----
  // Same pen as legacy/python-opencv/src/pen_config.py: keep the numbers in step with it.
  pen: {
    dictionary: "ARUCO_4X4_50", // OpenCV DICT_4X4_50 (src/pen/penGeometry.js)
    markerSize: 0.05,           // printed black square WITHOUT the white margin, metres (measure it!)
    // Tip (touch sensor) as seen from each marker's centre, metres:
    // x = marker's right, y = marker's top, z = out of the marker towards the viewer.
    tipOffsets: {
      5: [0, 0, -0.17],         // marker 5 on the back end, pen length 17 cm
    },
    detectEveryMs: 50,          // how often a camera frame is searched for the marker
    smoothing: 0.5,             // 0..1, lower = steadier but slower tip
    lostMs: 250,                // marker hidden longer than this: the line is not joined across
    buttonTimeoutMs: 500,       // no packet from the pen for this long: pen counts as lifted
  },

  // ---- Snapping while adjusting shapes (projector pixels) ----
  snap: {
    enabled: true,      // default for the "Snap points" checkbox; hold Alt while dragging to skip
    distance: 15,       // a point this close to another shape's point lands exactly on it
    alignDistance: 8,   // otherwise: this close to level/plumb with any point -> lined up
  },

  // ---- Games ----
  snake: {
    cell: 32,           // grid cell size in projector pixels
    startSpeed: 6,      // cells per second
    speedStep: 0.3,     // added per food eaten
    maxSpeed: 16,
    startLength: 4,
  },
  breakout: {
    width: 1280,        // resolution of the main screen's playfield (stretched onto the shape)
    height: 800,
    lives: 3,
    ballSpeed: 620,     // playfield pixels per second
    ballSpeedStep: 12,  // added per brick
    ballSpeedMax: 1000,
    paddleSpeed: 900,   // keyboard paddle speed, pixels per second
  },
};
