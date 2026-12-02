"""RoAnime local server (Python stdlib only).

Serves the editor in ./web and a tiny API:
  GET  /api/inbox            -> list of .bvh files in mocap/exports (newest first)
  GET  /api/inbox/<name>     -> raw text of one exported .bvh
  POST /api/save?name=<file> -> save body into ./exports (rbxmx / lua / json)
  POST /api/gif-to-mp4?name=  -> convert a dropped GIF to an MP4 the browser can seek frame by frame (ffmpeg)
  POST /api/fetch-url {url}   -> download a video from a link (YouTube, Shorts, ...) with yt-dlp into mocap/videos

Usage:  python server.py [port]
"""
import json
import os
import shutil
import subprocess
import tempfile
from urllib.parse import quote
import sys
import webbrowser
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse, parse_qs

ROOT = Path(__file__).resolve().parent
WEB = ROOT / "web"
INBOX = ROOT / "mocap" / "exports"   # point RGBMocap's File > Export here
OUT = ROOT / "exports"
# RGBMocap lives at a short path because its installer exceeds Windows' 260-char path limit otherwise
MOCAP_DIR = Path(os.environ.get("ROANIME_MOCAP_DIR", r"C:\RGBMocap"))
INBOX.mkdir(parents=True, exist_ok=True)
OUT.mkdir(parents=True, exist_ok=True)
ALLOWED_SAVE = {".rbxmx", ".lua", ".json", ".bvh"}
VIDEOS = ROOT / "mocap" / "videos"   # GIFs converted to MP4 (so RGBMocap can open them too)


def find_ffmpeg():
    """ffmpeg from ROANIME_FFMPEG, PATH, or the copy that ships with RGBMocap."""
    cands = [os.environ.get("ROANIME_FFMPEG"), shutil.which("ffmpeg"), str(MOCAP_DIR / "tools" / "bin" / "ffmpeg.exe")]
    cands += [str(p) for p in MOCAP_DIR.glob(".setup/*/*/bin/ffmpeg.exe")]
    return next((c for c in cands if c and Path(c).is_file()), None)


def fetch_url(url: str) -> Path:
    """Download one video (no playlists) with yt-dlp as a browser-friendly MP4 (H.264, <=1080p, no audio)."""
    if not url.lower().startswith(("http://", "https://")):
        raise RuntimeError("Paste a full link starting with https://")
    try:
        import yt_dlp  # noqa: F401
    except ImportError:
        raise RuntimeError("yt-dlp is not installed. Run:  python -m pip install --user \"yt-dlp[default]\"")
    VIDEOS.mkdir(parents=True, exist_ok=True)
    cmd = [sys.executable, "-m", "yt_dlp", "--no-playlist", "--no-progress", "--quiet", "--no-warnings",
           "--match-filter", "duration<=900",  # 15 min max: it all gets tracked frame by frame
           "--remux-video", "mp4", "--restrict-filenames", "--trim-filenames", "80",
           "-o", str(VIDEOS / "%(title)s [%(id)s].%(ext)s"), "--print", "after_move:filepath"]
    ff = find_ffmpeg()
    if ff:
        cmd += ["--ffmpeg-location", ff]
    if shutil.which("node") and not shutil.which("deno"):
        cmd += ["--js-runtimes", "node"]  # YouTube needs a JavaScript runtime; Node is already here
    # H.264 up to 1080p on the short side (Shorts are 1080x1920). YouTube sometimes answers 403 on its direct
    # (DASH) streams, so a second try uses the HLS streams, which carry the same video.
    fmts = ["bv*[vcodec^=avc1][height<=1920][width<=1920]/b[vcodec^=avc1]/bv*/b",
            "bv*[vcodec^=avc1][protocol^=m3u8][height<=1920][width<=1920]/bv*[protocol^=m3u8]/b"]
    for fmt in fmts:
        r = subprocess.run(cmd + ["-f", fmt, "--", url], capture_output=True, text=True, timeout=600)
        lines = [l for l in r.stdout.strip().splitlines() if l.strip()]
        if r.returncode == 0 and lines and Path(lines[-1]).is_file():
            break
    if r.returncode != 0 or not lines or not Path(lines[-1]).is_file():
        err = (r.stderr.strip() or r.stdout.strip() or "unknown error").splitlines()[-1]
        if not lines and r.returncode == 0:
            err = "the video is longer than 15 minutes - trim it on the site or use a shorter clip"
        raise RuntimeError("Download failed: " + err[-300:])
    return Path(lines[-1])


def gif_to_mp4(data: bytes, name: str) -> Path:
    ff = find_ffmpeg()
    if not ff:
        raise RuntimeError("ffmpeg not found. Install it (winget install ffmpeg) or set ROANIME_FFMPEG.")
    VIDEOS.mkdir(parents=True, exist_ok=True)
    out = VIDEOS / (Path(name).stem + ".mp4")
    with tempfile.TemporaryDirectory() as td:
        src = Path(td) / "in.gif"
        src.write_bytes(data)
        # even size (H.264 needs it), small GIFs upscaled so the pose model can see the body, constant 30 fps
        vf = "scale=-2:'2*trunc(max(480\\,ih)/2)':flags=lanczos,format=yuv420p"
        cmd = [ff, "-hide_banner", "-loglevel", "error", "-y", "-i", str(src), "-vf", vf, "-r", "30",
               "-c:v", "libx264", "-crf", "17", "-preset", "veryfast", "-movflags", "+faststart", "-an", str(out)]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=180)
        if r.returncode != 0 or not out.is_file():
            raise RuntimeError("ffmpeg could not convert this GIF: " + (r.stderr.strip()[-300:] or "unknown error"))
    return out


def safe_name(name: str) -> str:
    name = os.path.basename(unquote(name)).strip()
    if not name or name.startswith("."):
        raise ValueError("bad name")
    return name


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **kw):
        super().__init__(*a, directory=str(WEB), **kw)

    def log_message(self, fmt, *args):
        if "/api/inbox" not in str(args[0] if args else ""):
            super().log_message(fmt, *args)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def _json(self, obj, code=200):
        data = json.dumps(obj).encode()
        self.send_response(code)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _send_video(self, out: Path):
        data = out.read_bytes()
        self.send_response(200)
        self.send_header("Content-Type", "video/mp4")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("X-Saved-Path", quote(str(out)))
        self.send_header("X-File-Name", quote(out.name))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/inbox":
            files = sorted(INBOX.glob("*.bvh"), key=lambda p: p.stat().st_mtime, reverse=True)
            return self._json([{"name": p.name, "mtime": p.stat().st_mtime, "size": p.stat().st_size} for p in files])
        if path.startswith("/api/inbox/"):
            try:
                p = INBOX / safe_name(path[len("/api/inbox/"):])
            except ValueError:
                return self._json({"error": "bad name"}, 400)
            if not p.is_file():
                return self._json({"error": "not found"}, 404)
            data = p.read_bytes()
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if path == "/api/info":
            return self._json({"inbox": str(INBOX), "exports": str(OUT)})
        return super().do_GET()

    def do_POST(self):
        u = urlparse(self.path)
        if u.path == "/api/launch-mocap":
            launcher = MOCAP_DIR / "RGBMoCap.cmd"
            if not launcher.is_file():
                return self._json({"ok": False, "error": f"RGBMocap not found at {MOCAP_DIR}. Set ROANIME_MOCAP_DIR or run setup."})
            if not (MOCAP_DIR / "runtime" / "python.exe").is_file():
                return self._json({"ok": False, "error": "RGBMocap is not installed yet - run install.cmd in " + str(MOCAP_DIR)})
            # Run the launcher in its own console window. (The old `start RGBMocap /D ...` form broke: `start`
            # only takes its first argument as a window title when quoted, so the /D path and the launcher
            # were passed on to RGBMocap as unknown arguments.)
            subprocess.Popen(["cmd.exe", "/c", str(launcher)], cwd=str(MOCAP_DIR),
                             creationflags=getattr(subprocess, "CREATE_NEW_CONSOLE", 0))
            return self._json({"ok": True})
        if u.path == "/api/gif-to-mp4":
            try:
                name = safe_name(parse_qs(u.query).get("name", ["clip.gif"])[0])
                length = int(self.headers.get("Content-Length", 0))
                if length <= 0 or length > 64 * 1024 * 1024:
                    return self._json({"error": "GIF is empty or larger than 64 MB"}, 413)
                out = gif_to_mp4(self.rfile.read(length), name)
            except Exception as e:  # noqa: BLE001 - report any conversion problem to the UI
                return self._json({"error": str(e)}, 500)
            return self._send_video(out)
        if u.path == "/api/fetch-url":
            try:
                length = int(self.headers.get("Content-Length", 0))
                body = json.loads(self.rfile.read(min(length, 8192)) or b"{}")
                out = fetch_url(str(body.get("url", "")).strip())
            except Exception as e:  # noqa: BLE001 - report any download problem to the UI
                return self._json({"error": str(e)}, 500)
            return self._send_video(out)
        if u.path != "/api/save":
            return self._json({"error": "not found"}, 404)
        try:
            name = safe_name(parse_qs(u.query).get("name", [""])[0])
        except ValueError:
            return self._json({"error": "bad name"}, 400)
        if Path(name).suffix.lower() not in ALLOWED_SAVE:
            return self._json({"error": "extension not allowed"}, 400)
        length = int(self.headers.get("Content-Length", 0))
        if length > 64 * 1024 * 1024:
            return self._json({"error": "too large"}, 413)
        target = OUT / name
        target.write_bytes(self.rfile.read(length))
        return self._json({"saved": str(target)})


def main():
    port = next((int(a) for a in sys.argv[1:] if a.isdigit()), 8765)
    srv = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    url = f"http://127.0.0.1:{port}/"
    print(f"RoAnime running at {url}")
    print(f"RGBMocap exports inbox: {INBOX}")
    print(f"Saved Roblox files go to: {OUT}")
    if "--no-browser" not in sys.argv:
        webbrowser.open(url)
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
