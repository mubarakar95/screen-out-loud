"""Live server: a browser sends pictures of the shared screen, and gets back sentences to speak.

Each meeting lives in one WebSocket. Pictures are kept in memory only while they are being looked at.
"""
import asyncio
import json
import os
import time
from contextlib import asynccontextmanager
from pathlib import Path
from urllib.parse import urlparse

import cv2
import numpy as np
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse, JSONResponse, PlainTextResponse

from .narrate import Narrator
from .text import Reader
from .watch import ScreenWatcher

MAX_FRAME = 1_500_000
MAX_SESSIONS = int(os.environ.get("SOL_MAX_SESSIONS", "8"))
SPEECH_WINDOW = 20.0
WEB = Path(__file__).resolve().parent.parent / "web"

stats = {"sessions": 0, "frames": 0, "dropped": 0, "spoken": 0, "skipped": 0, "errors": 0, "work_seconds": 0.0}
state = {"ready": False, "reader": None, "describer": None}


def load():
    reader = Reader()
    reader.read(np.zeros((64, 256, 3), np.uint8))
    state["reader"] = reader
    if os.environ.get("SOL_PICTURES") == "mac":
        from .picture import MacDescriber
        state["describer"] = MacDescriber()
    state["ready"] = True


@asynccontextmanager
async def lifespan(_):
    # one worker thread: the models aren't safe to call from several at once
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(1) as pool:
        state["pool"] = pool
        loading = asyncio.get_running_loop().run_in_executor(pool, load)
        yield
        await asyncio.wait([loading])


app = FastAPI(title="Screen Out Loud", lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)


@app.get("/")
def home():
    return FileResponse(WEB / "index.html", headers={
        "Content-Security-Policy": "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'"})


@app.get("/health")
def health():
    return {"status": "ok"}


@app.get("/ready")
def ready():
    return JSONResponse({"ready": state["ready"], "pictures": state["describer"] is not None}, 200 if state["ready"] else 503)


@app.get("/metrics")
def metrics():
    return PlainTextResponse("".join(f"screenoutloud_{k} {v}\n" for k, v in stats.items()))


class Session:
    def __init__(self):
        self.watcher = ScreenWatcher()
        self.narrator = Narrator(state["reader"], state["describer"])
        self.speech = []
        self.detail = ""

    def look(self, data, at):
        started = time.perf_counter()
        frame = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
        if frame is None or max(frame.shape[:2]) > 4096 or min(frame.shape[:2]) < 72:
            stats["errors"] += 1
            return None
        change = self.watcher.feed(frame, at)
        message = None
        if change:
            heard = " ".join(t for when, t in self.speech if when > at - SPEECH_WINDOW)
            message = self.narrator.tell(change, heard)
            self.detail = message.detail
            stats["spoken" if message.text else "skipped"] += 1
        stats["work_seconds"] += time.perf_counter() - started
        return message


def same_site(ws):
    """Browsers let any page open a WebSocket to localhost, so check who is asking."""
    origin = ws.headers.get("origin")
    return origin is None or urlparse(origin).netloc == ws.headers.get("host")


@app.websocket("/live")
async def live(ws: WebSocket):
    if not same_site(ws):
        return await ws.close(4403)
    await ws.accept()
    if not state["ready"] or stats["sessions"] >= MAX_SESSIONS:
        return await ws.close(1013)
    stats["sessions"] += 1
    loop, session, began = asyncio.get_running_loop(), Session(), time.monotonic()
    working = None

    async def work(data, at):
        try:
            message = await loop.run_in_executor(state["pool"], session.look, data, at)
            if message and message.text:
                await ws.send_json({"time": round(message.time, 1), "text": message.text, "source": message.source})
        except (WebSocketDisconnect, RuntimeError):
            pass

    try:
        while True:
            got = await ws.receive()
            if got["type"] == "websocket.disconnect":
                break
            at = time.monotonic() - began
            if got.get("bytes"):
                if len(got["bytes"]) > MAX_FRAME:
                    await ws.close(1009)
                    break
                stats["frames"] += 1
                if working and not working.done():
                    stats["dropped"] += 1       # still busy: the next picture will be fresher
                    continue
                working = asyncio.create_task(work(got["bytes"], at))
            elif got.get("text"):
                try:
                    note = json.loads(got["text"][:4000])
                except ValueError:
                    continue
                if not isinstance(note, dict):
                    continue
                if note.get("speech"):
                    session.speech = [s for s in session.speech if s[0] > at - 60] + [(at, str(note["speech"]))]
                if note.get("ask") == "everything":
                    await ws.send_json({"time": round(at, 1), "text": session.detail or "I can't read any words on the screen.", "source": "asked"})
    except WebSocketDisconnect:
        pass
    finally:
        stats["sessions"] -= 1
        if working:
            await asyncio.wait([working])
