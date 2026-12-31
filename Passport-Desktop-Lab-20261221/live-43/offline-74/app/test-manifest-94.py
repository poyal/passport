"""Validate synthetic plans with the exact helper definitions on stdin."""
import ast
import hashlib
import json
import os
from pathlib import Path
import re
import signal
import sys
import time

root = Path.cwd().resolve()
assert root.parent.name == "toolchains" and re.fullmatch("tabs68-[a-f0-9]{8}", root.name)
assert (root / ".manual-owner").is_file()
paths = [root / "stream" / name for name in
         ("mac-kit-90.py", "tree-93.py", "transfer-90.py", "control-window-90.py", "shell-91.py")]
kit, tree, transfer, window, shell = [path.read_bytes() for path in paths]
for parts in ((kit, tree, transfer), (kit, shell, tree, transfer), (kit, window), (kit, shell, window)):
    source = b"".join(part + b"\n" for part in parts)
    assert len(source) <= 65536
    compile(source, "<lab>", "exec")
# Load definitions only. No signal handlers, PIDs, permissions or Apple APIs.
mod = ast.parse(tree + b"\n" + transfer)
mod.body = [node for node in mod.body if isinstance(node, (ast.Assign, ast.FunctionDef, ast.ClassDef, ast.Import))]
exec(compile(mod, "<contract>", "exec"))
for line in sys.stdin.buffer:
    rows = json.loads(line)
    try:
        roots, size = tree_plan(rows)
        print(json.dumps([len(roots), size]))
    except (Stop, ValueError, TypeError):
        print("false")
