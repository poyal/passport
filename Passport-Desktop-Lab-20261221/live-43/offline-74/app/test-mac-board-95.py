"""Run the shipping helper's request logic with a synthetic pasteboard.

Only definitions are loaded. No AppKit calls, process signals, commands,
disk content, user accounts or OS clipboard reads are needed.
"""
import ast
import io
import json
import re
from pathlib import Path
from types import SimpleNamespace

source = Path(__file__).with_name("transfer-90.py")
module = ast.parse(source.read_bytes())
names = {"Stop", "require", "check_active", "header", "read_exact", "run"}
module.body = [n for n in module.body if isinstance(n, (ast.ClassDef, ast.FunctionDef)) and n.name in names]
assert {n.name for n in module.body} == names
body = compile(module, "<offline-board>", "exec")
sample = "한글 English 🧪"
payload = sample.encode()


def test(kind, fault, expected):
    clock = SimpleNamespace(now=0.0)
    state = SimpleNamespace(value="previous", seq=40, pid=5, writes=0, reads=0)
    replies, output = [], []

    def inject(phase):
        if fault == phase + "Focus":
            state.pid += 1
        if fault == phase + "Change":
            state.seq += 1
            state.value = "other"

    class Input(io.BytesIO):
        def read(self, n):
            inject("body")
            return super().read(n)

    def wait(seconds):
        clock.now += seconds
        if seconds == .075:
            inject("settle")

    def reply(**packet):
        if packet.get("armed") and fault != "timeout":
            state.seq += 1
            state.value = sample
        replies.append(packet)

    def put(pb, text):
        pb.value = text
        pb.seq += 1
        pb.writes += 1
        inject("write")

    def read(pb):
        pb.reads += 1
        text = pb.value
        inject("read")
        return text

    def files(_pb):
        inject("files")
        return []

    req = dict(op=kind, length=len(payload))
    stream = Input(b"user\n" + json.dumps(req).encode() + b"\n" + payload)
    stub = dict(sys=SimpleNamespace(stdin=SimpleNamespace(buffer=stream)), re=re, json=json,
                signal=SimpleNamespace(SIGHUP=1, signal=lambda *args: None), tree_lost=None,
                system_probe=False, cls=lambda _: 0, msg=lambda *args: state.pid, c=SimpleNamespace(c_int=int),
                change=lambda pb: pb.seq, board=lambda _: state, send=reply, put_text=put,
                get_text=read, get_files=files, time=SimpleNamespace(monotonic=lambda: clock.now, sleep=wait),
                tree_write=output.append)
    exec(body, stub)
    status = "ok"
    try:
        stub["run"]()
    except stub["Stop"] as exc:
        status = str(exc)
    assert status == expected, (kind, fault, status, expected)
    if kind == "put":
        assert replies == ([{"paste": True}] if status == "ok" else [])
        assert not output
        assert state.writes == int(not fault.startswith("body"))
        if fault == "bodyChange":
            assert state.value == "other"
    else:
        assert not state.writes
        assert replies == [{"armed": True}] + ([{"length": len(payload)}] if status == "ok" else [])
        assert output == ([payload] if status == "ok" else [])
        if fault.startswith("settle") or fault.startswith("files"):
            assert not state.reads


cases = [
    ("put", "stable", "ok"), ("put", "bodyChange", "changed"), ("put", "bodyFocus", "focus"),
    ("put", "writeFocus", "focus"), ("put", "readChange", "changed"), ("put", "readFocus", "focus"),
    ("treeCopy", "stable", "ok"), ("treeCopy", "timeout", "unchanged"),
    ("treeCopy", "settleChange", "changed"), ("treeCopy", "settleFocus", "focus"),
    ("treeCopy", "filesChange", "changed"), ("treeCopy", "filesFocus", "focus"),
    ("treeCopy", "readChange", "changed"), ("treeCopy", "readFocus", "focus")
]
errors = []
for case in cases:
    try:
        test(*case)
    except AssertionError:
        errors.append(case[1])
assert not errors, errors
print("macBoardEvents=" + json.dumps(cases, separators=(",", ":")))
