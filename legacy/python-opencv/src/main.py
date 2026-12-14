"""Projection-mapping game launcher.

Two windows:
  "Camera"    — live camera feed with the detected projection border overlaid.
                Drag the corner dots with the mouse to adjust the border.
  "Projector" — fullscreen on the projector; shows the menu / active game.

Keys
  1 / 2 / 3    select game from menu (or use arrows + Enter)
  Esc          return to menu from any game
  q            quit

Snake keys:  arrows steer  |  Space pause  |  Enter / n new game
Breakout keys: mouse (or ←→) moves paddle  |  Space launch  |  Enter new game
               c  calibrate camera obstacles (remove objects then press c)
Draw:          draw with the smart pen  |  c / Enter  clear
               (lock the area with l first; pen sizes are in pen_config.py)

Camera / detection keys (always active):
  w  white screen        d  toggle detection    l  lock area
  o  dim outside         r  reset detection     f  fullscreen camera window
  h  toggle HUD          s  snapshot            p  toggle projector fullscreen
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

import cv2
import numpy as np

import pen_config
from aruco_localizer import ArucoDetector
from breakout import BG as BREAKOUT_BG, BreakoutGame
from camera import CameraStream, list_cameras
from camera_obstacles import CameraObstacleDetector
from displays import ProjectorWindow, find_projector
from projection_area import ProjectionAreaDetector
from smart_pen import DrawingCanvas, PenButton
from snake import DOWN, LEFT, RIGHT, UP, SnakeGame

WINDOW           = "Camera"
PROJECTOR_WINDOW = "Projector"

ARROWS = {
    63232: UP,   63233: DOWN,   63234: LEFT,  63235: RIGHT,
    65362: UP,   65364: DOWN,   65361: LEFT,  65363: RIGHT,
    2490368: UP, 2621440: DOWN, 2424832: LEFT, 2555904: RIGHT,
}
ROOT = Path(__file__).resolve().parent

GAMES = ["Snake", "Breakout", "Draw"]


def parse_size(text: str) -> tuple[int, int]:
    w, h = text.lower().split("x")
    return int(w), int(h)


def parse_args() -> argparse.Namespace:
    p = argparse.ArgumentParser(description="Projection-mapping games")
    p.add_argument("--camera", type=int, default=0)
    p.add_argument("--list-cameras", action="store_true")
    p.add_argument("--resolution", type=parse_size, default=(1280, 720))
    p.add_argument("--fps", type=int, default=60)
    p.add_argument("--no-mjpg", action="store_true")
    p.add_argument("--projector-size", type=parse_size, default=None)
    p.add_argument("--projector-pos",  type=parse_size, default=None, metavar="XxY")
    return p.parse_args()


class App:
    def __init__(self, args: argparse.Namespace):
        self.cam = CameraStream(args.camera, *args.resolution, fps=args.fps,
                                mjpg=not args.no_mjpg).start()
        print(f"camera {args.camera}: {self.cam.width}x{self.cam.height}")

        cv2.namedWindow(WINDOW, cv2.WINDOW_NORMAL)
        cv2.resizeWindow(WINDOW, min(self.cam.width, 1280), min(self.cam.height, 720))
        self.fullscreen   = False
        self.show_hud     = True
        self.frame: np.ndarray | None = None
        self.render_fps   = 0.0
        self.latency_ms   = 0.0
        self.detector     = ProjectionAreaDetector()
        self.detect_on    = True
        self.dim_outside  = False
        self.drag_corner: int | None = None
        cv2.setMouseCallback(WINDOW, self._on_mouse)

        screen = find_projector()
        if args.projector_pos is not None:
            from displays import Screen
            size   = args.projector_size or (1280, 720)
            screen = Screen(*args.projector_pos, *size, False)
        proj_size = args.projector_size or (
            (screen.width, screen.height) if screen else (1280, 720)
        )
        if screen is None:
            print("Projector window opens on the main screen — drag it onto the "
                  "projector and press 'p'.")
        else:
            print(f"Projector: {screen.width}x{screen.height} at "
                  f"({screen.x},{screen.y})")
        self.proj_size  = proj_size
        self.projector  = ProjectorWindow(PROJECTOR_WINDOW, screen, proj_size)
        self.white      = False
        self.white_img  = np.full((proj_size[1], proj_size[0], 3), 255, np.uint8)
        self.redraw     = True

        # Games
        self.snake      = SnakeGame(*proj_size)
        self.breakout   = BreakoutGame(*proj_size)
        self.obs_det    = CameraObstacleDetector()
        self.canvas     = DrawingCanvas(*proj_size)
        self.pen_loc    = ArucoDetector(pen_config)
        self.pen_tip: np.ndarray | None = None   # camera pixels
        self.pen_down   = False
        try:
            self.pen_button = PenButton(pen_config.PEN_UDP_PORT)
        except OSError as e:
            self.pen_button = None
            print(f"Smart pen disabled, UDP port {pen_config.PEN_UDP_PORT} unavailable: {e}")
        self._game_frame:   np.ndarray | None = None
        self._calibrate_at: float | None      = None  # perf_counter target for auto-cal

        # Obstacle persistence — keep last detections for OBS_PERSIST seconds so
        # brief misses don't instantly clear the game obstacles.
        self._persist_contours:     list[np.ndarray] = []
        self._persist_cam_contours: list[np.ndarray] = []
        self._last_obs_time:        float            = 0.0
        self._OBS_PERSIST = 2.0

        # State machine: 'menu' | 'snake' | 'breakout' | 'draw'
        self.state    = 'menu'
        self.menu_sel = 0   # index into GAMES

    # ------------------------------------------------------------------ menu
    def _render_menu(self) -> np.ndarray:
        w, h  = self.proj_size
        img   = np.full((h, w, 3), (60, 60, 60), np.uint8)
        cv2.rectangle(img, (0, 0), (w - 1, h - 1), (255, 255, 255), 24)

        def txt(text, org, scale, thickness=2, color=(255, 255, 255)):
            cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX,
                        scale, (0, 0, 0), thickness + 3, cv2.LINE_AA)
            cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX,
                        scale, color, thickness, cv2.LINE_AA)

        (tw, _), _ = cv2.getTextSize("SELECT GAME", cv2.FONT_HERSHEY_SIMPLEX, 2.0, 3)
        txt("SELECT GAME", ((w - tw) // 2, h // 2 - 100), 2.0, 3)

        for i, name in enumerate(GAMES):
            selected = (i == self.menu_sel)
            color    = (0, 220, 255) if selected else (200, 200, 200)
            prefix   = "> " if selected else "  "
            label    = f"{prefix}{i + 1}.  {name}"
            (tw, _), _ = cv2.getTextSize(label, cv2.FONT_HERSHEY_SIMPLEX, 1.4, 2)
            txt(label, ((w - tw) // 2, h // 2 - 10 + i * 70), 1.4, 2, color)

        txt("arrows / 1-3 to select   Enter to start",
            (w // 2 - 320, h // 2 + 210), 0.75, 1, (180, 180, 180))
        return img

    # ------------------------------------------------------------------ projector
    def _show_projector(self) -> None:
        if self.white:
            self.projector.show(self.white_img)
            self.redraw = False
            return

        if self.state == 'menu':
            img = self._render_menu()
        elif self.state == 'snake':
            img = self.snake.render()
        elif self.state == 'draw':
            img = self.canvas.img
        else:  # breakout
            img = self.breakout.render()
            self._game_frame = img

        self.projector.show(img)
        self.redraw = False

    # ------------------------------------------------------------------ camera window
    def _render_camera(self, frame: np.ndarray) -> np.ndarray:
        if self.detect_on:
            self.detector.update(frame)

        if self.state == 'breakout':
            # Fire auto-calibration after the projector has stabilised on solid BG
            if self._calibrate_at is not None and time.perf_counter() >= self._calibrate_at:
                self.obs_det.calibrate(frame)
                self._calibrate_at         = None
                self._persist_contours     = []
                self._persist_cam_contours = []
                self._last_obs_time        = 0.0
                self.redraw = True   # switch projector back to game frame
                print("Background calibrated — place objects to play!")

            # Detect objects only after calibration and when we have a game frame
            if (self.obs_det.calibrated
                    and self._game_frame is not None
                    and self.detector.corners is not None):
                contours = self.obs_det.detect(
                    frame, self._game_frame,
                    self.detector.corners, *self.proj_size,
                    bg_color=BREAKOUT_BG,
                )
                now = time.perf_counter()
                if contours:
                    self._persist_contours     = contours
                    self._persist_cam_contours = list(self.obs_det.cam_contours)
                    self._last_obs_time        = now
                elif now - self._last_obs_time > self._OBS_PERSIST:
                    self._persist_contours     = []
                    self._persist_cam_contours = []

                self.breakout.set_obstacles(self._persist_contours)
                self.redraw = True

        if self.state == 'draw':
            self.pen_tip  = self.pen_loc.find_tip(frame)
            self.pen_down = self.pen_button is not None and self.pen_button.pressed()
            if self.canvas.update(self.pen_tip, self.detector.corners, self.pen_down):
                self.redraw = True

        img = frame.copy()
        if self.detect_on:
            self.detector.draw(img, self.dim_outside)

        # Overlay detected obstacles on the camera view
        if self.state == 'breakout' and self._persist_cam_contours:
            overlay = img.copy()
            cv2.fillPoly(overlay, self._persist_cam_contours, (200, 80, 255))
            cv2.addWeighted(overlay, 0.35, img, 0.65, 0, img)
            cv2.drawContours(img, self._persist_cam_contours, -1, (220, 120, 255), 2, cv2.LINE_AA)

        # Cross where the pen tip is computed to be (green = pressed)
        if self.state == 'draw' and self.pen_tip is not None:
            x, y = (int(v) for v in np.clip(self.pen_tip, -10000, 10000))
            cv2.drawMarker(img, (x, y), (0, 255, 0) if self.pen_down else (0, 0, 255),
                           cv2.MARKER_CROSS, 24, 2, cv2.LINE_AA)

        if self.show_hud:
            self._draw_hud(img)
        return img

    def _draw_hud(self, img: np.ndarray) -> None:
        det = self.detector
        if not self.detect_on:
            area = "detection off"
        elif det.corners is None:
            area = "searching for projected area..."
        else:
            area = "area LOCKED" if det.locked else "area detected (l to lock)"

        if self.state == 'breakout':
            if self._calibrate_at is not None:
                remaining = max(0.0, self._calibrate_at - time.perf_counter())
                cal = f"calibrating in {remaining:.1f}s — keep surface clear"
            elif not self.obs_det.calibrated:
                cal = "press c to calibrate (remove objects first)"
            else:
                n = len(self._persist_cam_contours)
                cal = f"{n} obstacle{'s' if n != 1 else ''} active  |  c recalibrate"
            keys = f"{cal}  |  drag corners  d l o r  q"
        elif self.state == 'snake':
            keys = "arrows steer  Space pause  Enter new  |  drag corners  d l o r  f h s  q"
        elif self.state == 'draw':
            if self.pen_button is None or not self.pen_button.connected:
                touch = "NO SIGNAL from pen"
            else:
                touch = "pen DOWN" if self.pen_down else "pen up"
            marker = "marker seen" if self.pen_tip is not None else "marker NOT seen"
            keys = f"{touch}, {marker}  |  c clear  |  drag corners  d l o r  q"
        else:
            keys = "1 Snake  2 Breakout  3 Draw  |  drag corners  d l o r  f h s  q"

        lines = [
            area,
            f"{self.cam.width}x{self.cam.height} @ {self.cam.capture_fps:4.1f} fps  "
            f"render {self.render_fps:4.1f} fps  latency {self.latency_ms:4.1f} ms",
            keys,
        ]
        y = img.shape[0] - 12 - 24 * (len(lines) - 1)
        for line in lines:
            cv2.putText(img, line, (12, y), cv2.FONT_HERSHEY_SIMPLEX,
                        0.5, (0, 0, 0), 4, cv2.LINE_AA)
            cv2.putText(img, line, (12, y), cv2.FONT_HERSHEY_SIMPLEX,
                        0.5, (255, 255, 255), 1, cv2.LINE_AA)
            y += 24

    # ------------------------------------------------------------------ mouse
    def _on_mouse(self, event: int, x: int, y: int, flags: int, param) -> None:
        # Corner dragging (highest priority)
        if event == cv2.EVENT_LBUTTONDOWN and self.detector.corners is not None:
            dists = np.linalg.norm(self.detector.corners - [x, y], axis=1)
            idx   = int(np.argmin(dists))
            if dists[idx] < 25:
                self.drag_corner = idx
                self.detector.locked = True
                return

        if event == cv2.EVENT_MOUSEMOVE and (flags & cv2.EVENT_FLAG_LBUTTON):
            if self.drag_corner is not None and self.detector.corners is not None:
                self.detector.corners[self.drag_corner] = [x, y]
                self.redraw = True
                return

        if event == cv2.EVENT_LBUTTONUP:
            self.drag_corner = None

        # Breakout: mouse x controls paddle position
        if self.state == 'breakout' and event == cv2.EVENT_MOUSEMOVE:
            cam_w  = self.cam.width
            game_x = int(x * self.proj_size[0] / cam_w)
            self.breakout.set_paddle(game_x)

    # ------------------------------------------------------------------ keys
    def handle_key(self, code: int) -> bool:
        """Returns False to quit."""
        key = code & 0xFF

        if key in (ord("q"),):
            return False

        # Escape: quit from menu, return to menu from game
        if key == 27:
            if self.state == 'menu':
                return False
            self.state  = 'menu'
            self.redraw = True
            return True

        # ---- shared camera/display keys ----
        if key == ord("w"):
            self.white  = not self.white
            self.redraw = True
        elif key == ord("p"):
            self.projector.toggle_fullscreen()
        elif key == ord("d"):
            self.detect_on = not self.detect_on
        elif key == ord("l") and self.detector.corners is not None:
            self.detector.locked = not self.detector.locked
        elif key == ord("o"):
            self.dim_outside = not self.dim_outside
        elif key == ord("r"):
            self.detector.reset()
        elif key == ord("f"):
            self.fullscreen = not self.fullscreen
            cv2.setWindowProperty(
                WINDOW, cv2.WND_PROP_FULLSCREEN,
                cv2.WINDOW_FULLSCREEN if self.fullscreen else cv2.WINDOW_NORMAL,
            )
        elif key == ord("h"):
            self.show_hud = not self.show_hud
        elif key == ord("s") and self.frame is not None:
            out  = ROOT / "snapshots"
            out.mkdir(exist_ok=True)
            path = out / time.strftime("snap_%Y%m%d_%H%M%S.png")
            cv2.imwrite(str(path), self.frame)
            print(f"Saved {path}")

        # ---- menu ----
        if self.state == 'menu':
            if key == ord("1"):
                self._start_game(0)
            elif key == ord("2"):
                self._start_game(1)
            elif key == ord("3"):
                self._start_game(2)
            elif code in ARROWS:
                d = ARROWS[code]
                if d == UP:
                    self.menu_sel = (self.menu_sel - 1) % len(GAMES)
                elif d == DOWN:
                    self.menu_sel = (self.menu_sel + 1) % len(GAMES)
                self.redraw = True
            elif key in (13, 10):   # Enter
                self._start_game(self.menu_sel)

        # ---- snake ----
        elif self.state == 'snake':
            if code in ARROWS:
                self.snake.turn(ARROWS[code])
            elif key == ord(" "):
                self.snake.toggle_pause()
                self.redraw = True
            elif key in (13, 10, ord("n")):
                self.snake.reset()
                self.redraw = True

        # ---- breakout ----
        elif self.state == 'breakout':
            if code in ARROWS:
                d = ARROWS[code]
                if d == LEFT:
                    self.breakout.move_paddle(-20)
                elif d == RIGHT:
                    self.breakout.move_paddle(20)
            elif key == ord(" "):
                self.breakout.launch()
                self.redraw = True
            elif key in (13, 10, ord("n")):
                self.breakout.reset()
                self.redraw = True
            elif key == ord("c") and self.frame is not None:
                # Recalibrate: project solid BG for 2 s, then snapshot
                self._calibrate_at         = time.perf_counter() + 2.0
                self._persist_contours     = []
                self._persist_cam_contours = []
                self._last_obs_time        = 0.0
                self.redraw = True
                print("Recalibrating — keep surface clear for 2 s...")

        # ---- draw ----
        elif self.state == 'draw':
            if key in (ord("c"), 13, 10):
                self.canvas.clear()
                self.redraw = True

        return True

    def _start_game(self, idx: int) -> None:
        self.menu_sel    = idx
        self.state       = GAMES[idx].lower()
        self.redraw      = True
        self._game_frame = None
        if self.state == 'snake':
            self.snake.reset()
        elif self.state == 'draw':
            self.canvas.clear()
        elif self.state == 'breakout':
            self.breakout.reset()
            self._persist_contours     = []
            self._persist_cam_contours = []
            self._last_obs_time        = 0.0
            # Project solid BG for 2 s so the wall is fully lit before snapshot
            self._calibrate_at = time.perf_counter() + 2.0

    # ------------------------------------------------------------------ loop
    def run(self) -> None:
        last_seq = 0
        last_t   = time.perf_counter()
        try:
            while self.cam.running:
                # Tick the active game
                if self.state == 'snake':
                    if self.snake.update():
                        self.redraw = True
                elif self.state == 'breakout':
                    if self.breakout.update():
                        self.redraw = True

                if self.redraw:
                    self._show_projector()

                f = self.cam.wait_newer(last_seq, timeout=0.005)
                if f is not None:
                    last_seq   = f.seq
                    self.frame = f.image
                    cv2.imshow(WINDOW, self._render_camera(f.image))

                    now = time.perf_counter()
                    lat = (now - f.t_capture) * 1000
                    self.latency_ms = (0.9 * self.latency_ms + 0.1 * lat
                                       if self.latency_ms else lat)
                    dt  = now - last_t
                    last_t = now
                    if dt > 0:
                        self.render_fps = (0.9 * self.render_fps + 0.1 / dt
                                           if self.render_fps else 1 / dt)
                    # Breakout needs to redraw every camera frame (live obstacles)
                    if self.state == 'breakout':
                        self.redraw = True

                code = cv2.waitKeyEx(1)
                if code != -1 and not self.handle_key(code):
                    break
                if cv2.getWindowProperty(WINDOW, cv2.WND_PROP_VISIBLE) < 1:
                    break

            if self.cam.error:
                print(self.cam.error, file=sys.stderr)
        finally:
            self.cam.stop()
            if self.pen_button is not None:
                self.pen_button.close()
            cv2.destroyAllWindows()


def main() -> None:
    args = parse_args()
    if args.list_cameras:
        cams = list_cameras()
        if not cams:
            print("No cameras found.")
        for idx, w, h in cams:
            print(f"camera {idx}: {w}x{h}")
        return
    try:
        App(args).run()
    except RuntimeError as e:
        sys.exit(str(e))


if __name__ == "__main__":
    main()
