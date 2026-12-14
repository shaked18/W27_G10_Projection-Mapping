"""Software unit tests for the projection-mapping PC code (src/).

No hardware needed: every test uses synthetic images, so it runs anywhere.

    python "Unit Tests/test_software_units.py"        (from the repo root)
"""

from __future__ import annotations

import math
import sys
import time
import unittest
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "src"))

from breakout import BORDER, BreakoutGame                       # noqa: E402
from camera_obstacles import CameraObstacleDetector             # noqa: E402
from main import parse_size                                     # noqa: E402
from projection_area import ProjectionAreaDetector, order_corners  # noqa: E402
from snake import DOWN, LEFT, RIGHT, UP, SnakeGame              # noqa: E402

CAM_W, CAM_H = 1280, 720


def projected_quad_frame(corners: np.ndarray, bg: int = 15, fg: int = 230) -> np.ndarray:
    """A dark camera frame with a bright projected quadrilateral."""
    img = np.full((CAM_H, CAM_W, 3), bg, np.uint8)
    cv2.fillConvexPoly(img, corners.astype(np.int32), (fg, fg, fg))
    return img


# --------------------------------------------------------------- parse_size
class TestParseSize(unittest.TestCase):
    def test_parses_resolution(self):
        self.assertEqual(parse_size("1280x720"), (1280, 720))
        self.assertEqual(parse_size("1920X1080"), (1920, 1080))

    def test_rejects_garbage(self):
        with self.assertRaises(ValueError):
            parse_size("1280-720")


# --------------------------------------------------------- projection area
class TestOrderCorners(unittest.TestCase):
    def test_orders_tl_tr_br_bl(self):
        tl, tr, br, bl = [100, 80], [1100, 60], [1150, 650], [90, 700]
        shuffled = np.array([br, tl, bl, tr], np.float32)
        np.testing.assert_allclose(order_corners(shuffled), [tl, tr, br, bl])


class TestProjectionAreaDetector(unittest.TestCase):
    CORNERS = np.float32([[200, 120], [1080, 100], [1100, 620], [180, 640]])

    def test_detects_quad_corners(self):
        det = ProjectionAreaDetector()
        found = det.detect(projected_quad_frame(self.CORNERS))
        self.assertIsNotNone(found)
        err = np.linalg.norm(found - self.CORNERS, axis=1).max()
        self.assertLess(err, 10.0, f"max corner error {err:.1f}px")

    def test_dark_frame_returns_none(self):
        det = ProjectionAreaDetector()
        self.assertIsNone(det.detect(np.full((CAM_H, CAM_W, 3), 10, np.uint8)))

    def test_small_blob_is_ignored(self):
        small = np.float32([[600, 300], [650, 300], [650, 340], [600, 340]])  # < 5% of frame
        self.assertIsNone(ProjectionAreaDetector().detect(projected_quad_frame(small)))

    def test_keeps_last_result_through_dropout(self):
        det = ProjectionAreaDetector()
        first = det.update(projected_quad_frame(self.CORNERS)).copy()
        again = det.update(np.full((CAM_H, CAM_W, 3), 10, np.uint8))
        np.testing.assert_allclose(first, again)

    def test_lock_freezes_corners(self):
        det = ProjectionAreaDetector()
        before = det.update(projected_quad_frame(self.CORNERS)).copy()
        det.locked = True
        moved = self.CORNERS + 40
        np.testing.assert_allclose(det.update(projected_quad_frame(moved)), before)

    def test_reset_clears_state(self):
        det = ProjectionAreaDetector()
        det.update(projected_quad_frame(self.CORNERS))
        det.locked = True
        det.reset()
        self.assertIsNone(det.corners)
        self.assertFalse(det.locked)

    def test_detection_speed(self):
        det, frame = ProjectionAreaDetector(), projected_quad_frame(self.CORNERS)
        t0 = time.perf_counter()
        for _ in range(50):
            det.detect(frame)
        ms = (time.perf_counter() - t0) / 50 * 1000
        print(f"\n  projection-area detection: {ms:.2f} ms/frame", end=" ")
        self.assertLess(ms, 15.0)


# --------------------------------------------------------- camera obstacles
class TestCameraObstacleDetector(unittest.TestCase):
    GAME_W, GAME_H = 1280, 720
    # Projection fills the camera frame with a 40 px margin.
    CORNERS = np.float32([[40, 40], [CAM_W - 40, 40], [CAM_W - 40, CAM_H - 40], [40, CAM_H - 40]])
    BOX = (540, 260, 740, 410)   # x0, y0, x1, y1 in camera pixels (200x150)

    def setUp(self):
        self.det = CameraObstacleDetector()
        self.dark = np.full((CAM_H, CAM_W, 3), 20, np.uint8)
        self.black_game = np.zeros((self.GAME_H, self.GAME_W, 3), np.uint8)

    def frame_with_box(self) -> np.ndarray:
        img = self.dark.copy()
        x0, y0, x1, y1 = self.BOX
        img[y0:y1, x0:x1] = 170          # object lit by room light
        return img

    def detect(self, cam, game=None):
        return self.det.detect(cam, self.black_game if game is None else game,
                               self.CORNERS, self.GAME_W, self.GAME_H)

    def test_not_calibrated_returns_empty(self):
        self.assertFalse(self.det.calibrated)
        self.assertEqual(self.detect(self.frame_with_box()), [])

    def test_empty_surface_has_no_obstacles(self):
        self.det.calibrate(self.dark)
        self.assertEqual(self.detect(self.dark), [])

    def test_detects_box_and_maps_to_game_coords(self):
        self.det.calibrate(self.dark)
        result = self.detect(self.frame_with_box())
        self.assertEqual(len(result), 1)
        # Camera -> game homography: game = (cam - 40) * 1280/1200 (x), * 720/640 (y)
        x0, y0, x1, y1 = self.BOX
        exp_cx = ((x0 + x1) / 2 - 40) * self.GAME_W / (CAM_W - 80)
        exp_cy = ((y0 + y1) / 2 - 40) * self.GAME_H / (CAM_H - 80)
        cx, cy = result[0].mean(axis=0)
        self.assertLess(math.hypot(cx - exp_cx, cy - exp_cy), 25.0)
        self.assertEqual(len(self.det.cam_contours), 1)

    def test_ignores_object_under_game_element(self):
        """Pixels where the game draws a brick/paddle are not compared."""
        self.det.calibrate(self.dark)
        game = self.black_game.copy()
        game[:, :] = (60, 160, 255)      # whole game frame is non-background
        self.assertEqual(self.detect(self.frame_with_box(), game), [])

    def test_rejects_tiny_blob(self):
        self.det.calibrate(self.dark)
        img = self.dark.copy()
        img[350:370, 630:650] = 170      # 20x20 = 400 px < min_area
        self.assertEqual(self.detect(img), [])


# --------------------------------------------------------------- snake
class TestSnake(unittest.TestCase):
    def setUp(self):
        self.g = SnakeGame(1280, 720)

    def step(self):
        self.g.last_step = time.perf_counter() - 10   # force a step to be due
        return self.g.update()

    def test_reset_state(self):
        self.assertEqual(len(self.g.snake), 3)
        self.assertEqual(self.g.direction, RIGHT)
        self.assertNotIn(self.g.food, self.g.snake)

    def test_moves_one_cell(self):
        hx, hy = self.g.snake[0]
        self.g.food = (0, 0)
        self.assertTrue(self.step())
        self.assertEqual(self.g.snake[0], (hx + 1, hy))
        self.assertEqual(len(self.g.snake), 3)

    def test_reverse_turn_ignored_and_buffer_limited(self):
        self.g.turn(LEFT)                # reverse of RIGHT
        self.assertEqual(self.g.pending, [])
        self.g.turn(UP); self.g.turn(LEFT); self.g.turn(DOWN)
        self.assertEqual(self.g.pending, [UP, LEFT])

    def test_eating_food_grows_and_scores(self):
        hx, hy = self.g.snake[0]
        self.g.food = (hx + 1, hy)
        self.step()
        self.assertEqual(self.g.score, 1)
        self.assertEqual(len(self.g.snake), 4)
        self.assertGreater(self.g.speed, self.g.start_speed)

    def test_wall_collision_ends_game(self):
        self.g.food = (0, 0)
        for _ in range(self.g.cols):
            self.step()
        self.assertTrue(self.g.game_over)
        self.assertFalse(self.step())   # no updates after game over

    def test_pause_stops_updates(self):
        self.g.toggle_pause()
        self.assertFalse(self.step())

    def test_render_size(self):
        self.assertEqual(self.g.render().shape, (720, 1280, 3))


# --------------------------------------------------------------- breakout
class TestBreakout(unittest.TestCase):
    def setUp(self):
        self.g = BreakoutGame(1280, 720)

    def test_reset_state(self):
        self.assertEqual(len(self.g.bricks), 50)
        self.assertEqual(self.g.lives, 3)
        self.assertFalse(self.g.launched)
        self.assertFalse(self.g.update())   # ball waits for launch

    def test_paddle_clamped_to_field(self):
        self.g.set_paddle(-500)
        self.assertEqual(self.g.paddle_x, BORDER)
        self.g.set_paddle(10_000)
        self.assertEqual(self.g.paddle_x, 1280 - BORDER - self.g.PADDLE_W)

    def test_brick_hit_scores_and_bounces(self):
        x, y, w, h = self.g.bricks[0][:4]
        r = self.g.BALL_R
        self.g.ball_x, self.g.ball_y = x + w / 2, y + h + r - 2
        self.g.ball_vx, self.g.ball_vy = 0.0, -10.0
        self.g._collide()
        self.assertFalse(self.g.bricks[0][5])
        self.assertEqual(self.g.score, 10)
        self.assertGreater(self.g.ball_vy, 0)

    def test_ball_lost_costs_life(self):
        self.g.launched = True
        self.g.ball_y = 800
        self.g._collide()
        self.assertEqual(self.g.lives, 2)
        self.assertFalse(self.g.launched)

    def test_game_over_after_three_lives(self):
        for _ in range(3):
            self.g.ball_y = 800
            self.g._collide()
        self.assertTrue(self.g.game_over)

    def test_ball_bounces_off_camera_obstacle(self):
        self.g.set_obstacles([np.array([[600, 300], [700, 300], [700, 400], [600, 400]])])
        r = self.g.BALL_R
        self.g.ball_x, self.g.ball_y = 600 - r + 3, 350
        self.g.ball_vx, self.g.ball_vy = 8.0, 5.0
        self.g._collide()
        self.assertLess(self.g.ball_vx, 0)

    def test_clamp_vy_keeps_speed(self):
        self.g.ball_vx, self.g.ball_vy = 15.0, 0.5
        self.g._clamp_vy()
        self.assertGreaterEqual(abs(self.g.ball_vy), self.g.MIN_VY)
        self.assertAlmostEqual(math.hypot(self.g.ball_vx, self.g.ball_vy),
                               math.hypot(15.0, 0.5), places=5)

    def test_win_when_all_bricks_cleared(self):
        for b in self.g.bricks:
            b[5] = False
        self.g.launched = True
        self.g.update()
        self.assertTrue(self.g.won)


if __name__ == "__main__":
    unittest.main(verbosity=2)
