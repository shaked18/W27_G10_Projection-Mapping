"""Start the projection-mapping web app: projection on the projector, controls on the laptop.

    python web/launch.py              # serve web/, open projector + control windows
    python web/launch.py --list       # show the detected screens
    python web/launch.py --screen 1   # choose the projector screen by index from --list
    python web/launch.py --no-browser # only run the server (open the URLs yourself)

What it does (standard library only, like the legacy displays.py):
  * serves web/ on http://localhost:<port> with caching disabled, so edits show on reload
  * relays messages between the two windows (/api/events, /api/send), see src/bus.js
  * smart pen (ESP32/smart_pen): receives its UDP touch packets "PEN,<seq>,<1|0>" on port
    5005 and passes them to the projector page; serves the pen camera's calibration
  * media for the Media mode: uploads, downloads from a link, and image/video search with
    free APIs (Wikimedia Commons, Openverse); files are kept in web/media/
  * finds the monitors (Windows API; the projector must be in *Extend* mode, not Duplicate)
  * opens Chrome/Edge twice, as separate app windows with their own profiles:
      - projector (index.html): fullscreen on the projector; the camera is allowed
        automatically, because nobody can click "Allow" on the projector
      - control (control.html): normal window on the laptop screen

Stop with Ctrl+C in this terminal (closes the server and both windows).
"""

from __future__ import annotations

import argparse
import base64
import functools
import hashlib
import http.server
import json
import queue
import os
import platform
import shutil
import socket
import struct
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path

WEB_DIR = Path(__file__).resolve().parent
PROFILE_DIR = Path.home() / ".projection-mapping-browser"  # one sub-folder per window
IS_WINDOWS = platform.system() == "Windows"
MEDIA_DIR = WEB_DIR / "media"   # uploaded / downloaded images and videos (not in git)
MEDIA_MAX_BYTES = 500 * 1024 * 1024
PEN_UDP_PORT = 5005   # must match pc_port in ESP32/smart_pen/smart_pen.ino
# Written by "python legacy/python-opencv/src/pen_tools.py calibrate" (checkerboard)
PEN_CAMERA_FILE = WEB_DIR.parent / "legacy" / "python-opencv" / "src" / "camera_calibration.npz"
USER_AGENT = "ProjectionMappingWebApp/1.0 (university IoT project; python-urllib)"
IMAGE_EXT = {".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".svg", ".avif"}
VIDEO_EXT = {".mp4", ".webm", ".ogv", ".ogg", ".mov", ".m4v"}
MIME_EXT = {"image/jpeg": ".jpg", "image/png": ".png", "image/gif": ".gif", "image/webp": ".webp",
            "image/bmp": ".bmp", "image/svg+xml": ".svg", "image/avif": ".avif",
            "video/mp4": ".mp4", "video/webm": ".webm", "video/ogg": ".ogv",
            "video/quicktime": ".mov", "video/x-m4v": ".m4v"}


# ---------------------------------------------------------------- screens
@dataclass
class Screen:
    x: int
    y: int
    width: int
    height: int
    primary: bool


def detect_screens() -> list[Screen]:
    if IS_WINDOWS:
        import ctypes
        from ctypes import wintypes

        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)  # real pixels with 125%/150% scaling
        except Exception:
            pass

        class MONITORINFO(ctypes.Structure):
            _fields_ = [("cbSize", wintypes.DWORD), ("rcMonitor", wintypes.RECT),
                        ("rcWork", wintypes.RECT), ("dwFlags", wintypes.DWORD)]

        user32 = ctypes.windll.user32
        out: list[Screen] = []
        proc = ctypes.WINFUNCTYPE(ctypes.c_int, wintypes.HMONITOR, wintypes.HDC,
                                  ctypes.POINTER(wintypes.RECT), wintypes.LPARAM)

        def callback(hmon, hdc, rect, lparam):
            info = MONITORINFO()
            info.cbSize = ctypes.sizeof(MONITORINFO)
            user32.GetMonitorInfoW(hmon, ctypes.byref(info))
            r = info.rcMonitor
            out.append(Screen(r.left, r.top, r.right - r.left, r.bottom - r.top, bool(info.dwFlags & 1)))
            return 1

        user32.EnumDisplayMonitors(None, None, proc(callback), 0)
        return out

    # Linux: xrandr --listmonitors  (" 1: +HDMI-1 1920/510x1080/290+1920+0  HDMI-1")
    import re
    try:
        text = subprocess.run(["xrandr", "--listmonitors"], capture_output=True, text=True,
                              timeout=5, check=True).stdout
    except Exception:
        return []
    out = []
    for line in text.splitlines()[1:]:
        m = re.search(r"(\d+)/\d+x(\d+)/\d+\+(-?\d+)\+(-?\d+)", line)
        if m:
            w, h, x, y = map(int, m.groups())
            out.append(Screen(x, y, w, h, "*" in line.split()[1]))
    return out


def pick_screen(screens: list[Screen], index: int | None) -> Screen | None:
    if not screens:
        return None
    if index is not None:
        return screens[index]
    return next((s for s in screens if not s.primary), None)


# ---------------------------------------------------------------- media
def media_type(path: Path) -> str | None:
    ext = path.suffix.lower()
    return "image" if ext in IMAGE_EXT else "video" if ext in VIDEO_EXT else None


def safe_name(name: str) -> str:
    keep = "".join(c if c.isalnum() or c in "._-" else "_" for c in name).strip("._")
    return keep[-80:] or "file"


def http_get(url: str, timeout: float = 20):
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    return urllib.request.urlopen(req, timeout=timeout)


def get_json(url: str, tries: int = 2) -> dict:
    """JSON from a free API; tries again once when it is briefly overloaded."""
    for attempt in range(tries):
        try:
            with http_get(url) as r:
                data = json.load(r)
            if "error" in data and "busy" in str(data["error"]) and attempt + 1 < tries:
                time.sleep(1.5)
                continue
            return data
        except urllib.error.HTTPError as err:
            if err.code < 500 or attempt + 1 == tries:
                raise
            time.sleep(1.5)
    return {}


def download(url: str) -> dict:
    """Saves an image/video from a link (or a data: URL, as Google Images sometimes copies)
    into web/media/ and returns {path, type, name}. The same link is only downloaded once."""
    MEDIA_DIR.mkdir(exist_ok=True)
    if url.startswith("data:"):
        head, _, data = url.partition(",")
        mime = head[5:].split(";")[0]
        ext = MIME_EXT.get(mime)
        if not ext or ";base64" not in head:
            raise ValueError("this data: link is not a base64 image or video")
        raw = base64.b64decode(data)
        target = MEDIA_DIR / f"link-{hashlib.sha1(raw).hexdigest()[:12]}{ext}"
        target.write_bytes(raw)
        return {"path": f"media/{target.name}", "type": media_type(target), "name": "pasted image"}

    if urllib.parse.urlsplit(url).scheme not in ("http", "https"):
        raise ValueError("only http(s) links can be downloaded")
    key = hashlib.sha1(url.encode()).hexdigest()[:12]
    for existing in MEDIA_DIR.glob(f"link-{key}*"):
        if media_type(existing) and not existing.name.endswith(".part"):
            return {"path": f"media/{existing.name}", "type": media_type(existing), "name": existing.name[18:] or existing.name}
    with http_get(url, timeout=30) as resp:
        mime = (resp.headers.get("Content-Type") or "").split(";")[0].strip().lower()
        base = safe_name(Path(urllib.parse.unquote(urllib.parse.urlsplit(resp.geturl()).path)).name)
        ext = Path(base).suffix.lower()
        if ext not in IMAGE_EXT | VIDEO_EXT:
            ext = MIME_EXT.get(mime, "")
            base = Path(base).stem + ext
        if not ext:
            raise ValueError(f"the link is not a direct image or video (it is {mime or 'unknown'}); "
                             "on Google Images open the picture, right-click it and use 'Copy image address'")
        target = MEDIA_DIR / f"link-{key}-{Path(base).stem[:40]}{ext}"
        part = target.with_name(target.name + ".part")
        size = 0
        with open(part, "wb") as f:
            while chunk := resp.read(1 << 16):
                size += len(chunk)
                if size > MEDIA_MAX_BYTES:
                    f.close()
                    part.unlink(missing_ok=True)
                    raise ValueError("file is larger than 500 MB")
                f.write(chunk)
        part.replace(target)
    return {"path": f"media/{target.name}", "type": media_type(target), "name": base}


def search_media(query: str, kind: str) -> list[dict]:
    """Free image/video search without API keys: Wikimedia Commons (images + videos) and
    Openverse (images). Results: {title, thumb, url, type, source, license}."""
    results: list[dict] = []
    errors: list[str] = []
    try:
        filetype = "video" if kind == "video" else "bitmap"
        params = urllib.parse.urlencode({
            "action": "query", "format": "json", "generator": "search", "gsrnamespace": 6,
            "gsrsearch": f"{query} filetype:{filetype}", "gsrlimit": 24, "prop": "videoinfo",
            "viprop": "url|mime|size|derivatives|extmetadata", "viurlwidth": 320,
        })
        data = get_json(f"https://commons.wikimedia.org/w/api.php?{params}")
        if "error" in data:
            raise RuntimeError(data["error"].get("info", "error"))
        pages = sorted(data.get("query", {}).get("pages", {}).values(), key=lambda p: p.get("index", 0))
        for page in pages:
            info = (page.get("videoinfo") or [{}])[0]
            url = info.get("url", "").split("?")[0]
            if kind == "video":
                # a transcoded copy of about 720p plays smoothly and downloads faster
                webm = [d for d in info.get("derivatives", []) if "webm" in d.get("type", "")]
                webm.sort(key=lambda d: abs(d.get("height", 0) - 720))
                if webm:
                    url = webm[0]["src"]
            elif info.get("size", 0) > 15_000_000 or not info.get("mime", "").startswith("image/"):
                url = info.get("thumburl", "").replace("/330px-", "/1920px-").split("?")[0] or url
            meta = info.get("extmetadata", {})
            results.append({
                "title": page.get("title", "").removeprefix("File:"),
                "thumb": info.get("thumburl", ""), "url": url, "type": kind, "source": "Wikimedia Commons",
                "license": meta.get("LicenseShortName", {}).get("value", ""),
            })
    except Exception as err:
        errors.append(f"Wikimedia Commons: {err}")
    if kind != "video":
        try:
            params = urllib.parse.urlencode({"q": query, "page_size": 20})
            data = get_json(f"https://api.openverse.org/v1/images/?{params}")
            verse = [{
                "title": x.get("title") or "image", "thumb": x.get("thumbnail") or x.get("url"),
                "url": x.get("url"), "type": "image", "source": "Openverse",
                "license": f"CC {x.get('license', '').upper()} {x.get('license_version') or ''}".strip(),
            } for x in data.get("results", []) if x.get("url")]
            # interleave the two sources
            mixed = []
            for i in range(max(len(results), len(verse))):
                mixed += results[i:i + 1] + verse[i:i + 1]
            results = mixed
        except Exception as err:
            errors.append(f"Openverse: {err}")
    if not results and errors:
        raise RuntimeError("; ".join(errors))
    return results


# ---------------------------------------------------------------- smart pen
def pen_listener(port: int) -> None:
    """Receives the ESP32 pen's UDP packets and passes the touch state to the projector page.
    The pen sends every 20 ms; the page gets every change at once and otherwise 10 per second
    (it treats the pen as lifted when nothing arrives for a moment)."""
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        sock.bind(("0.0.0.0", port))
    except OSError as err:
        print(f"Smart pen disabled: UDP port {port} unavailable ({err})")
        return
    print(f"Smart pen: listening for UDP on port {port}")
    last_down, last_sent, first = None, 0.0, True
    while True:
        try:
            data, addr = sock.recvfrom(64)
        except OSError:
            continue
        parts = data.decode(errors="ignore").strip().split(",")
        if len(parts) != 3 or parts[0] != "PEN":
            continue
        if first:
            print(f"Smart pen connected from {addr[0]}")
            first = False
        down = parts[2].strip() == "1"
        now = time.monotonic()
        if down != last_down or now - last_sent > 0.1:
            msg = {"from": "pen", "to": "projector", "type": "pen",
                   "data": {"down": down, "seq": int(parts[1]) if parts[1].isdigit() else 0}}
            RELAY.publish("projector", json.dumps(msg))
            last_down, last_sent = down, now


def read_npz(path: Path) -> dict:
    """Arrays from a numpy .npz without numpy (float/int arrays only)."""
    out = {}
    kinds = {"<f8": "d", "<f4": "f", "<i8": "q", "<i4": "i"}
    with zipfile.ZipFile(path) as z:
        for name in z.namelist():
            raw = z.read(name)
            if raw[:6] != b"\x93NUMPY":
                continue
            if raw[6] == 1:
                hlen, start = struct.unpack("<H", raw[8:10])[0], 10
            else:
                hlen, start = struct.unpack("<I", raw[8:12])[0], 12
            header = __import__("ast").literal_eval(raw[start:start + hlen].decode("latin1"))
            code = kinds.get(header["descr"])
            if code is None or header.get("fortran_order"):
                continue
            count = 1
            for n in header["shape"]:
                count *= n
            data = raw[start + hlen:]
            out[name.removesuffix(".npy")] = {
                "shape": list(header["shape"]),
                "values": list(struct.unpack(f"<{count}{code}", data[:count * struct.calcsize(code)])),
            }
    return out


def pen_camera() -> dict | None:
    """The USB camera's measured focal length/centre, if pen_tools.py calibrate was run."""
    if not PEN_CAMERA_FILE.exists():
        return None
    arrays = read_npz(PEN_CAMERA_FILE)
    k = arrays["camera_matrix"]["values"]
    w, h = arrays["img_shape"]["values"][:2]
    return {"fx": k[0], "fy": k[4], "cx": k[2], "cy": k[5], "width": w, "height": h,
            "file": str(PEN_CAMERA_FILE.relative_to(WEB_DIR.parent))}


# ---------------------------------------------------------------- server
class Relay:
    """Passes JSON messages between the projector and control pages (Server-Sent Events)."""

    def __init__(self):
        self.lock = threading.Lock()
        self.clients: dict[str, list[queue.Queue]] = {}

    def subscribe(self, role: str) -> queue.Queue:
        q: queue.Queue = queue.Queue(maxsize=200)
        with self.lock:
            self.clients.setdefault(role, []).append(q)
        return q

    def unsubscribe(self, role: str, q: queue.Queue) -> None:
        with self.lock:
            if q in self.clients.get(role, []):
                self.clients[role].remove(q)

    def publish(self, role: str, payload: str) -> None:
        with self.lock:
            targets = list(self.clients.get(role, []))
        for q in targets:
            try:
                q.put_nowait(payload)
            except queue.Full:  # a stuck client must not block the others
                pass


RELAY = Relay()


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        if self.path.startswith("/media/"):
            self.send_header("Accept-Ranges", "bytes")  # lets videos seek and loop (see _range)
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path == "/api/ping":
            return self._json(200, {"ok": True})
        if self.path == "/api/pen-camera":
            try:
                return self._json(200, {"camera": pen_camera()})
            except Exception as err:
                return self._json(200, {"camera": None, "error": f"could not read {PEN_CAMERA_FILE.name}: {err}"})
        if self.path.startswith("/api/events"):
            return self._events()
        if self.path.startswith("/api/search"):
            q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
            try:
                return self._json(200, {"results": search_media(q.get("q", [""])[0], q.get("type", ["image"])[0])})
            except Exception as err:
                return self._json(502, {"error": f"search failed: {err}"})
        if self.path.startswith("/media/") and self.headers.get("Range"):
            return self._range()
        return super().do_GET()

    def do_POST(self):
        if self.path.startswith("/api/upload"):
            return self._upload()
        if self.path == "/api/fetch":
            try:
                url = json.loads(self.rfile.read(int(self.headers.get("Content-Length", 0))))["url"]
                return self._json(200, download(str(url).strip()))
            except urllib.error.HTTPError as err:
                return self._json(400, {"error": f"the site refused the download ({err.code})"})
            except Exception as err:
                return self._json(400, {"error": str(err)})
        if self.path != "/api/send":
            return self._json(404, {"error": "not found"})
        try:
            body = self.rfile.read(int(self.headers.get("Content-Length", 0)))
            msg = json.loads(body)
            RELAY.publish(str(msg["to"]), body.decode("utf-8"))
        except Exception as err:
            return self._json(400, {"error": str(err)})
        return self._json(200, {"ok": True})

    def _json(self, code: int, obj) -> None:
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _upload(self) -> None:
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query)
        name = safe_name(q.get("name", ["file"])[0])
        length = int(self.headers.get("Content-Length", 0))
        if not media_type(Path(name)):
            return self._json(400, {"error": "choose an image or video file (jpg, png, gif, webp, mp4, webm, mov, ...)"})
        if length > MEDIA_MAX_BYTES:
            return self._json(400, {"error": "file is larger than 500 MB"})
        MEDIA_DIR.mkdir(exist_ok=True)
        target = MEDIA_DIR / f"upload-{int(time.time())}-{name}"
        with open(target, "wb") as f:
            left = length
            while left > 0:
                chunk = self.rfile.read(min(1 << 16, left))
                if not chunk:
                    break
                f.write(chunk)
                left -= len(chunk)
        return self._json(200, {"path": f"media/{target.name}", "type": media_type(target), "name": name})

    def _range(self) -> None:
        # Video files need partial responses (Range) so the browser can seek and loop.
        path = Path(self.translate_path(self.path))
        if not path.is_file() or MEDIA_DIR not in path.resolve().parents:
            return super().do_GET()
        size = path.stat().st_size
        try:
            start_s, end_s = self.headers["Range"].split("=", 1)[1].split(",")[0].split("-")
            start = int(start_s) if start_s else size - int(end_s)
            end = int(end_s) if start_s and end_s else size - 1
            end = min(end, size - 1)
            if start < 0 or start > end:
                raise ValueError
        except Exception:
            self.send_response(416)
            self.send_header("Content-Range", f"bytes */{size}")
            self.end_headers()
            return
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.send_header("Content-Length", str(end - start + 1))
        self.end_headers()
        try:
            with open(path, "rb") as f:
                f.seek(start)
                left = end - start + 1
                while left > 0 and (chunk := f.read(min(1 << 16, left))):
                    self.wfile.write(chunk)
                    left -= len(chunk)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            pass

    def _events(self) -> None:
        role = self.path.split("role=", 1)[-1].split("&")[0] or "unknown"
        self.send_response(200)
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        q = RELAY.subscribe(role)
        try:
            while True:
                try:
                    payload = q.get(timeout=15)
                    self.wfile.write(f"data: {payload}\n\n".encode("utf-8"))
                except queue.Empty:
                    self.wfile.write(b": keep-alive\n\n")
                self.wfile.flush()
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError, OSError):
            pass
        finally:
            RELAY.unsubscribe(role, q)

    def log_message(self, fmt, *args):  # keep the terminal quiet, show errors only
        expected_missing = ("favicon.ico", "layout.json")  # maps/layout.json is optional
        if len(args) > 1 and str(args[1])[:1] in "45" and not self.path.endswith(expected_missing):
            super().log_message(fmt, *args)


class Server(http.server.ThreadingHTTPServer):
    # The projector page loads ~30 files at once; Python's default queue of 5 waiting
    # connections makes some of them fail ("connection refused") on Windows.
    request_queue_size = 128


def start_server(port: int) -> http.server.ThreadingHTTPServer:
    handler = functools.partial(Handler, directory=str(WEB_DIR))
    server = Server(("127.0.0.1", port), handler)
    server.daemon_threads = True  # open event streams must not block Ctrl+C
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


# ---------------------------------------------------------------- browser
def find_browser(preferred: str | None) -> str | None:
    if preferred:
        return preferred
    candidates = []
    if IS_WINDOWS:
        for base in (os.environ.get("PROGRAMFILES"), os.environ.get("PROGRAMFILES(X86)"),
                     os.environ.get("LOCALAPPDATA")):
            if base:
                candidates += [Path(base) / "Google/Chrome/Application/chrome.exe",
                               Path(base) / "Microsoft/Edge/Application/msedge.exe"]
    for c in candidates:
        if c.exists():
            return str(c)
    for name in ("google-chrome", "chromium", "chromium-browser", "microsoft-edge"):
        if shutil.which(name):
            return shutil.which(name)
    return None


def common_args(url: str, profile: str) -> list[str]:
    return [
        f"--app={url}",
        f"--user-data-dir={PROFILE_DIR / profile}",
        "--no-first-run",
        "--no-default-browser-check",
        "--disable-session-crashed-bubble",
        "--disable-features=Translate",
    ]


def projector_args(url: str, screen: Screen | None, fullscreen: bool) -> list[str]:
    args = common_args(url, "projector") + [
        "--autoplay-policy=no-user-gesture-required",
        # Auto-accept permission prompts (camera, window management): nobody can click
        # "Allow" on the projector. Only this separate profile is affected.
        "--use-fake-ui-for-media-stream",
    ]
    if screen:
        # Put a window in the middle of the screen, then go fullscreen there. (The middle
        # point lands on the right monitor even if the browser reads the position in
        # scaled units.)
        w, h = 800, 600
        x = screen.x + screen.width // 2 - w // 2
        y = screen.y + screen.height // 2 - h // 2
        args += [f"--window-position={x},{y}", f"--window-size={w},{h}"]
    if fullscreen:
        args.append("--start-fullscreen")
    return args


def control_args(url: str, screen: Screen | None) -> list[str]:
    args = common_args(url, "control")
    if screen:
        args += [f"--window-position={screen.x + 40},{screen.y + 20}", "--window-size=460,780"]
    return args


# ---------------------------------------------------------------- main
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=8000)
    ap.add_argument("--screen", type=int, help="screen index from --list (default: first non-primary)")
    ap.add_argument("--list", action="store_true", help="list screens and exit")
    ap.add_argument("--browser", help="path to chrome.exe / msedge.exe")
    ap.add_argument("--no-browser", action="store_true", help="only run the server")
    ap.add_argument("--pen-port", type=int, default=PEN_UDP_PORT, help="UDP port of the smart pen (0 = off)")
    opts = ap.parse_args()

    screens = detect_screens()
    if opts.list:
        for i, s in enumerate(screens):
            print(f"[{i}] {s.width}x{s.height} at ({s.x},{s.y}){'  primary' if s.primary else ''}")
        return 0

    server = start_server(opts.port)
    if opts.pen_port:
        threading.Thread(target=pen_listener, args=(opts.pen_port,), daemon=True).start()
    base = f"http://localhost:{opts.port}"
    print(f"Serving {WEB_DIR}")
    print(f"  projector: {base}/index.html")
    print(f"  control:   {base}/control.html")

    procs: list[subprocess.Popen] = []
    if not opts.no_browser:
        laptop = next((s for s in screens if s.primary), None)
        projector = pick_screen(screens, opts.screen)
        fullscreen = projector is not None
        if projector is None:
            print("WARNING: no second screen found. Is the projector connected and set to *Extend*")
            print("         (Win+P -> Extend)? Opening the projector page as a normal window.")
            projector = laptop
        else:
            print(f"Projector screen: {projector.width}x{projector.height} at ({projector.x},{projector.y})")
        exe = find_browser(opts.browser)
        if not exe:
            print("No Chrome/Edge found; open the URLs above yourself (use --browser to set the path).")
        else:
            procs.append(subprocess.Popen([exe, *projector_args(f"{base}/index.html", projector, fullscreen)]))
            procs.append(subprocess.Popen([exe, *control_args(f"{base}/control.html", laptop)]))

    print("Press Ctrl+C to stop.")
    try:
        while True:
            time.sleep(1)
    except KeyboardInterrupt:
        pass
    finally:
        server.shutdown()
        for proc in procs:
            if proc.poll() is None:
                proc.terminate()
    return 0


if __name__ == "__main__":
    sys.exit(main())
