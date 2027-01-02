import ctypes
import json
import os
import subprocess
import sys
import time

root = int(sys.argv[1])
lib = ctypes.CDLL("/usr/lib/libSystem.B.dylib")
responsible = getattr(lib, "responsibility_get_pid_responsible_for_pid", None)
if responsible:
    responsible.argtypes = [ctypes.c_int]
    responsible.restype = ctypes.c_int
preexisting = set(json.loads(sys.argv[3]))
owner = responsible(root) if responsible else None
with open(sys.argv[2], "a", buffering=1) as out:
    while True:
        raw = subprocess.check_output(["ps", "-axo", "pid=,ppid=,rss=,time=,comm="], text=True)
        data = {}
        for row in raw.splitlines():
            pid, parent, rss, cpu, exe = row.split(None, 4)
            cpu_seconds = 0
            for field in cpu.split(":"):
                cpu_seconds = cpu_seconds * 60 + float(field)
            data[int(pid)] = (int(parent), int(rss)*1024, cpu_seconds*1000, os.path.basename(exe))
        if root not in data:
            break
        owned = {root: "app"}
        for pid, (_, _, _, exe) in data.items():
            if (owner and pid not in preexisting and "WebKit" in exe and responsible(pid) in (root,owner)):
                owned[pid] = "app"
        for _ in range(16):
            before = len(owned)
            for pid, (parent, _, _, name) in data.items():
                if pid not in owned and parent in owned:
                    owned[pid] = "terminal" if name in ("ssh","zsh","bash","sh","login") else owned[parent]
            if len(owned) == before:
                break
        rows = [dict(id=p,role=role,name=data[p][3],bytes=data[p][1],cpuMs=data[p][2]) for p, role in owned.items()]
        print(json.dumps(dict(at=round(time.time()*1000), processes=rows, responsibleApi=bool(responsible), responsiblePid=owner)),file=out)
        time.sleep(2)
