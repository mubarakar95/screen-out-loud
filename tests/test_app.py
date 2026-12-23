import time

import cv2
import pytest
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from screenoutloud import app as server
from test_core import slide

jpg = lambda img: cv2.imencode(".jpg", img)[1].tobytes()


@pytest.fixture(scope="module")
def client():
    with TestClient(server.app) as c:
        for _ in range(200):
            if c.get("/ready").status_code == 200:
                break
            time.sleep(0.1)
        yield c


def test_reads_a_new_slide_and_then_only_what_was_added(client):
    with client.websocket_connect("/live") as ws:
        def show(img):
            for _ in range(8):
                ws.send_bytes(jpg(img))
                time.sleep(0.25)
            return ws.receive_json()
        assert "Results" in show(slide())["text"]
        second = show(slide(extra=["Sales went up"]))["text"]
        assert second.startswith("Added") and "Sales" in second and "Results" not in second
        ws.send_json({"ask": "everything"})
        everything = ws.receive_json()["text"]
        assert "Results" in everything and "Sales" in everything


def test_bad_input_does_not_end_the_session(client):
    with client.websocket_connect("/live") as ws:
        ws.send_bytes(b"not a picture")
        ws.send_text("not json")
        ws.send_text("[1]")
        ws.send_json({"ask": "everything"})
        assert "can't read" in ws.receive_json()["text"]


def test_other_websites_are_refused(client):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect("/live", headers={"origin": "https://example.com"}) as ws:
            ws.receive_json()


def test_huge_pictures_are_refused(client):
    with client.websocket_connect("/live") as ws:
        ws.send_bytes(b"x" * (server.MAX_FRAME + 1))
        with pytest.raises(WebSocketDisconnect):
            ws.receive_json()


def test_metrics_count_sessions_down_again(client):
    time.sleep(0.2)
    assert "screenoutloud_sessions 0" in client.get("/metrics").text
