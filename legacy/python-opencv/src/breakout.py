"""Breakout game rendered with OpenCV.

Call `set_obstacles(contours)` each frame with contours in game-pixel space
(produced by CameraObstacleDetector) to make the ball bounce off real objects.
"""

from __future__ import annotations

import math
import random
import time

import cv2
import numpy as np

BG           = (0, 0, 0)         # black — objects appear bright against dark wall (v_rise)
BORDER_COL   = (255, 255, 255)
PADDLE_COL   = (60,  60,  60)
BALL_COL     = (60, 220, 255)
OBSTACLE_COL = (160, 80, 255)
TEXT_COL     = (255, 255, 255)
BRICK_COLS   = [
    ( 60,  60, 255),
    ( 60, 160, 255),
    ( 60, 255, 160),
    (200, 255,  60),
    (255, 180,  60),
]

BORDER = 12   # border thickness in px


class BreakoutGame:
    PADDLE_W    = 140
    PADDLE_H    = 14
    BALL_R      = 9
    BRICK_ROWS  = 5
    BRICK_COLS_N = 10
    BRICK_H     = 24
    BRICK_GAP   = 4
    BALL_SPEED  = 15.0
    BALL_SPEED_MAX = 22.0
    MIN_VY      = 3.0    # prevent nearly-horizontal bouncing

    def __init__(self, width: int, height: int):
        self.width  = width
        self.height = height
        self.obstacles: list[np.ndarray] = []
        self._obs_mask: np.ndarray | None = None
        self.best = 0
        self.reset()

    # ------------------------------------------------------------------ reset
    def reset(self) -> None:
        self.paddle_x = float(self.width // 2 - self.PADDLE_W // 2)
        self.paddle_y = self.height - 50
        self.ball_x   = float(self.width // 2)
        self.ball_y   = float(self.paddle_y - self.BALL_R - 2)
        angle = random.uniform(-40, 40)
        self.ball_vx  =  self.BALL_SPEED * math.sin(math.radians(angle))
        self.ball_vy  = -self.BALL_SPEED * math.cos(math.radians(angle))
        self._init_bricks()
        self.score     = 0
        self.lives     = 3
        self.launched  = False
        self.game_over = False
        self.won       = False
        self.last_t    = time.perf_counter()

    def _init_bricks(self) -> None:
        n = self.BRICK_COLS_N
        total_gap = (n + 1) * self.BRICK_GAP
        bw = (self.width - 2 * BORDER - total_gap) // n
        self.bricks: list[list] = []
        top = 60
        for row in range(self.BRICK_ROWS):
            y = top + row * (self.BRICK_H + self.BRICK_GAP)
            for col in range(n):
                x = BORDER + self.BRICK_GAP + col * (bw + self.BRICK_GAP)
                self.bricks.append(
                    [x, y, bw, self.BRICK_H, BRICK_COLS[row % len(BRICK_COLS)], True]
                )

    # ------------------------------------------------------------------ state
    def set_obstacles(self, contours: list[np.ndarray]) -> None:
        self.obstacles = contours
        mask = np.zeros((self.height, self.width), np.uint8)
        for c in contours:
            cv2.fillPoly(mask, [c.astype(np.int32)], 255)
        self._obs_mask = mask

    def set_paddle(self, cx: int) -> None:
        self.paddle_x = float(
            max(BORDER, min(self.width - BORDER - self.PADDLE_W, cx - self.PADDLE_W // 2))
        )

    def move_paddle(self, dx: int) -> None:
        self.set_paddle(int(self.paddle_x + self.PADDLE_W // 2 + dx))

    def launch(self) -> None:
        if not self.launched and not self.game_over and not self.won:
            self.launched = True
            self.last_t   = time.perf_counter()

    # ------------------------------------------------------------------ update
    def update(self) -> bool:
        if not self.launched or self.game_over or self.won:
            return False
        self.last_t = time.perf_counter()

        speed = math.hypot(self.ball_vx, self.ball_vy)
        steps = max(1, int(speed) + 1)
        for _ in range(steps):
            self.ball_x += self.ball_vx / steps
            self.ball_y += self.ball_vy / steps
            if self._collide():
                break

        if not any(b[5] for b in self.bricks):
            self.won  = True
            self.best = max(self.best, self.score)
        return True

    def _reset_ball(self) -> None:
        self.ball_x  = self.paddle_x + self.PADDLE_W / 2
        self.ball_y  = float(self.paddle_y - self.BALL_R - 2)
        angle = random.uniform(-30, 30)
        self.ball_vx =  self.BALL_SPEED * math.sin(math.radians(angle))
        self.ball_vy = -self.BALL_SPEED * math.cos(math.radians(angle))
        self.launched = False

    def _collide(self) -> bool:
        r  = self.BALL_R
        bx = self.ball_x
        by = self.ball_y

        # Walls
        if bx - r < BORDER:
            self.ball_x = BORDER + r
            self.ball_vx = abs(self.ball_vx)
        elif bx + r > self.width - BORDER:
            self.ball_x = self.width - BORDER - r
            self.ball_vx = -abs(self.ball_vx)
        if by - r < BORDER:
            self.ball_y = BORDER + r
            self.ball_vy = abs(self.ball_vy)

        # Fell off bottom
        if by + r > self.height:
            self.lives -= 1
            if self.lives <= 0:
                self.game_over = True
                self.best = max(self.best, self.score)
            else:
                self._reset_ball()
            return True

        # Paddle — only when ball is moving downward, to avoid sticking
        px, py = int(self.paddle_x), self.paddle_y
        if (self.ball_vy > 0 and
                px <= bx <= px + self.PADDLE_W and
                py <= by + r <= py + self.PADDLE_H):
            self.ball_y  = float(py - r)
            rel   = (bx - (px + self.PADDLE_W / 2)) / (self.PADDLE_W / 2)
            speed = min(
                max(math.hypot(self.ball_vx, self.ball_vy), self.BALL_SPEED),
                self.BALL_SPEED_MAX,
            )
            angle = rel * 60   # ±60° from vertical
            self.ball_vx = speed * math.sin(math.radians(angle))
            self.ball_vy = -abs(speed * math.cos(math.radians(angle)))
            self._clamp_vy()

        # Bricks
        for b in self.bricks:
            if not b[5]:
                continue
            bkx, bky, bkw, bkh = b[0], b[1], b[2], b[3]
            if not (bkx - r < bx < bkx + bkw + r and
                    bky - r < by < bky + bkh + r):
                continue
            b[5] = False
            self.score += 10
            ovlp_x = min(bx + r, bkx + bkw) - max(bx - r, bkx)
            ovlp_y = min(by + r, bky + bkh) - max(by - r, bky)
            if ovlp_x < ovlp_y:
                self.ball_vx = -self.ball_vx
                # push ball clear of the brick so the next substep can't re-enter
                self.ball_x = bkx - r - 0.5 if bx < bkx + bkw / 2 else bkx + bkw + r + 0.5
            else:
                self.ball_vy = -self.ball_vy
                self.ball_y = bky - r - 0.5 if by < bky + bkh / 2 else bky + bkh + r + 0.5
            self._clamp_vy()
            break

        # Camera obstacles — pick dominant axis on corner hit to avoid 180° reversal
        if self._obs_mask is not None:
            hit_x = hit_y = False
            for ox, oy in [(r, 0), (-r, 0), (0, r), (0, -r)]:
                px2, py2 = int(bx + ox), int(by + oy)
                if (0 <= px2 < self.width and 0 <= py2 < self.height and
                        self._obs_mask[py2, px2] > 0):
                    if ox != 0:
                        hit_x = True
                    else:
                        hit_y = True
            if hit_x and hit_y:
                # Corner: reflect only the dominant velocity component
                if abs(self.ball_vx) >= abs(self.ball_vy):
                    self.ball_vx = -self.ball_vx
                else:
                    self.ball_vy = -self.ball_vy
            elif hit_x:
                self.ball_vx = -self.ball_vx
            elif hit_y:
                self.ball_vy = -self.ball_vy

        return False

    def _clamp_vy(self) -> None:
        """Ensure the ball always has a meaningful vertical component."""
        if abs(self.ball_vy) < self.MIN_VY:
            speed = math.hypot(self.ball_vx, self.ball_vy)
            self.ball_vy = math.copysign(self.MIN_VY, self.ball_vy)
            vx_sq = max(0.0, speed ** 2 - self.ball_vy ** 2)
            self.ball_vx = math.copysign(math.sqrt(vx_sq), self.ball_vx)

    # ------------------------------------------------------------------ render
    def render_calibration(self) -> np.ndarray:
        """Solid BG frame used while taking the obstacle detector's snapshot."""
        img = np.full((self.height, self.width, 3), BG, np.uint8)
        cv2.rectangle(img, (0, 0), (self.width - 1, self.height - 1),
                      BORDER_COL, BORDER * 2)
        return img

    def render(self) -> np.ndarray:
        img = np.full((self.height, self.width, 3), BG, np.uint8)
        cv2.rectangle(img, (0, 0), (self.width - 1, self.height - 1),
                      BORDER_COL, BORDER * 2)

        for c in self.obstacles:
            cv2.fillPoly(img, [c.astype(np.int32)], OBSTACLE_COL)

        for b in self.bricks:
            if b[5]:
                cv2.rectangle(img, (b[0], b[1]), (b[0] + b[2], b[1] + b[3]), b[4], -1)

        px, py = int(self.paddle_x), self.paddle_y
        cv2.rectangle(img, (px, py), (px + self.PADDLE_W, py + self.PADDLE_H),
                      PADDLE_COL, -1)

        cv2.circle(img, (int(self.ball_x), int(self.ball_y)), self.BALL_R,
                   BALL_COL, -1, cv2.LINE_AA)

        self._text(img,
                   f"score {self.score}   lives {self.lives}   best {self.best}",
                   (BORDER + 16, BORDER + 36), 0.9)

        if not self.launched and not self.game_over and not self.won:
            self._center(img, "Space to launch  |  move mouse to steer paddle", 0.7, 0)
        if self.game_over:
            self._center(img, "GAME OVER", 2.0, -30)
            self._center(img, "Enter to play again", 0.9, 30)
        elif self.won:
            self._center(img, "YOU WIN!", 2.0, -30)
            self._center(img, "Enter to play again", 0.9, 30)

        return img

    def _text(self, img: np.ndarray, text: str, org: tuple, scale: float) -> None:
        cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, TEXT_COL, 2, cv2.LINE_AA)

    def _center(self, img: np.ndarray, text: str, scale: float, dy: int) -> None:
        (tw, th), _ = cv2.getTextSize(text, cv2.FONT_HERSHEY_SIMPLEX, scale, 3)
        org = ((self.width - tw) // 2, (self.height + th) // 2 + dy)
        cv2.putText(img, text, org, cv2.FONT_HERSHEY_SIMPLEX, scale, TEXT_COL, 3, cv2.LINE_AA)
