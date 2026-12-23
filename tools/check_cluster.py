"""Checks a running copy on Kubernetes: reads a slide, survives a killed pod, updates without downtime, can't reach out.

    python tools/check_cluster.py --context colima-sol
"""
import argparse
import subprocess
import sys
import threading
import time
import urllib.request
from pathlib import Path

import cv2
from websockets.sync.client import connect

sys.path[:0] = [str(Path(__file__).parent.parent), str(Path(__file__).parent.parent / "tests")]
from test_core import slide  # noqa: E402

p = argparse.ArgumentParser()
p.add_argument("--context", required=True)
p.add_argument("--port", type=int, default=30080)
a = p.parse_args()
HOST = f"127.0.0.1:{a.port}"
k = lambda *args, ok=True: subprocess.run(["kubectl", "--context", a.context, "-n", "screen-out-loud", *args], capture_output=True, text=True, check=ok)
jpg = lambda img: cv2.imencode(".jpg", img)[1].tobytes()


def read_a_slide():
    with connect(f"ws://{HOST}/live", open_timeout=10) as ws:
        for _ in range(12):
            ws.send(jpg(slide("Quarterly sales")))
            time.sleep(0.4)
        return "Quarterly sales" in ws.recv(timeout=20)


def patiently(check, seconds=40):
    last = "no answer yet"
    end = time.time() + seconds
    while time.time() < end:
        try:
            if check():
                return True
        except Exception as e:
            last = e
        time.sleep(1)
    print("      last problem:", repr(last))
    return False


def report(name, passed):
    print(("ok    " if passed else "FAILED"), name, flush=True)
    results.append(passed)


results = []
report("reads a slide through the cluster", patiently(read_a_slide))

reach = "import socket; socket.create_connection(('1.1.1.1', 443), 4)"
out = k("exec", "deploy/web", "--", "python", "-c", reach, ok=False)
report("a pod can't reach the internet", out.returncode != 0 and ("timed out" in out.stderr or "refused" in out.stderr))
report("a pod isn't root and can't write to its own files",
       k("exec", "deploy/web", "--", "sh", "-c", "id -u; touch /app/x 2>&1 || true").stdout.startswith("10001\ntouch"))

pod = k("get", "pods", "-l", "app=web", "-o", "jsonpath={.items[0].metadata.name}").stdout
k("delete", "pod", pod, "--grace-period=0", "--force", ok=False)
report("still reads slides after a pod is killed", patiently(read_a_slide))
k("rollout", "status", "deploy/web", "--timeout=90s")

good, bad, stop = [0], [0], threading.Event()


def ping():
    while not stop.is_set():
        try:
            urllib.request.urlopen(f"http://{HOST}/ready", timeout=3).read()
            good[0] += 1
        except Exception:
            bad[0] += 1
        time.sleep(0.1)


t = threading.Thread(target=ping)
t.start()
k("rollout", "restart", "deploy/web")
k("rollout", "status", "deploy/web", "--timeout=120s")
time.sleep(2)
stop.set()
t.join()
report(f"no downtime during an update ({good[0]} requests answered, {bad[0]} failed)", good[0] > 20 and bad[0] == 0)
sys.exit(not all(results))
