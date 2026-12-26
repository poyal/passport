"""Exercise only the local reference screen, never a Windows desktop."""
import json
import os
from pathlib import Path
import re
import subprocess
import time

root = Path.cwd()
os.environ["DYLD_LIBRARY_PATH"] = str(root / "deps/lib")
os.environ["WLOG_LEVEL"] = "ERROR"


def record(label, pid):
    with open("pids", "a") as log:
        print(label, pid, file=log)


def run(command, seconds=15):
    with subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as p:
        record("client", p.pid)
        try:
            stdout, stderr = p.communicate(timeout=seconds)
        except subprocess.TimeoutExpired:
            p.kill()
            p.wait()
            raise
        return p.returncode, stdout, stderr


def check(kind, expect):
    err = None
    env = os.environ.copy()
    if kind in ("no-screen", "cancel"):
        env["LAB_NO_SCREEN"] = "1"
    if kind == "peer-drop":
        env["LAB_DROP"] = "1"
    server = "./out/server/Sample/sfreerdp-server"
    with subprocess.Popen([server, "--port=43989"], env=env, stdin=subprocess.DEVNULL,
                          stdout=subprocess.DEVNULL, stderr=subprocess.PIPE, text=True) as peer:
        record("loopback", peer.pid)
        try:
            for _ in range(25):
                time.sleep(0.1)
                status = subprocess.run(["/usr/sbin/lsof", "-a", "-nP", "-p", str(peer.pid),
                                         "-iTCP", "-sTCP:LISTEN", "-Fn"],
                                        capture_output=True, text=True)
                if "n127.0.0.1:43989" in status.stdout:
                    assert [x for x in status.stdout.splitlines() if x.startswith("n")] == [
                        "n127.0.0.1:43989"]
                    break
            else:
                raise RuntimeError("peer not bound to loopback")
            args = ["./check", "other.crt" if kind == "bad-pin" else "server.crt", kind]
            if kind == "cocoa":
                args = ["./cocoa-check", "127.0.0.1", "localhost", "server.crt"]
            start = time.monotonic()
            rc, out, err = run(args)
            ms = round((time.monotonic() - start) * 1000)
            time.sleep(0.22)
        finally:
            peer.terminate()
            try:
                server_log = peer.communicate(timeout=4)[1]
            except subprocess.TimeoutExpired:
                peer.kill()
                peer.wait()
                raise
    summary = dict(re.findall(r"(\w+)=(\d+)", out))
    row = {"test": kind, "elapsedMs": ms, "exit": rc,
           "peerKeys": server_log.count("LAB_KEY"), "peerClicks": server_log.count("LAB_CLICK"),
           "peerCloseRequests": server_log.count("LAB_USER_CLOSE"),
           "peerTransportWarning": "ERRCONNECT_CONNECT_TRANSPORT_FAILED" in server_log,
           **{k: int(v) for k, v in summary.items()}}
    print(json.dumps(row), flush=True)
    assert summary.get("result") == str(expect) and rc == expect, err[-480:]
    if kind == "cocoa":
        assert "cocoa_image_ready" in out and row["cocoa_exit"] == 0
    else:
        assert row["retry_refused"] == 1 and row["auth"] == 0 and row["bad_size"] == 0
    if kind not in ("bad-pin", "peer-drop"):
        assert row["peerCloseRequests"] == 1 and not row["peerTransportWarning"]
    if expect == 0:
        assert row["frames"] > 0 and row["keys"] == row["clicks"] == 1
        assert row["peerKeys"] == row["peerClicks"] == 1
        if kind == "normal":
            assert row["varied_pixels"] == 1
    else:
        assert row["frames"] == row["keys"] == row["clicks"] == 0
        assert row["peerKeys"] == row["peerClicks"] == 0
        if kind == "no-screen":
            assert ms >= 1600 and ms < 5500 and row["transport"] == 1
    return row


if __name__ == "__main__":
    record("suite", os.getpid())
    # No default VM or unattended live connection.
    assert run(["./PassportLab", "192.0.2.1", "localhost", "server.crt"])[0] == 27
    trials = [("normal", 0), ("bad-pin", 22), ("draw-failure", 24),
              ("no-screen", 20), ("peer-drop", 20), ("cancel", 26), ("cocoa", 0)]
    for kind, result in trials:
        check(kind, result)
    for _ in range(5):
        check("normal", 0)
