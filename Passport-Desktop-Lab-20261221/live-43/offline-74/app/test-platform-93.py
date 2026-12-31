"""Windows-only offline adapter. Never imported by the SSH bootstrap.

Run behind an in-process pipe or an isolated loopback fixture only. Confine all
operations to one new test home. Reuse both real protocol implementations.
Replace Cocoa, POSIX dir_fd operations and signals not present on Windows.
"""
import hashlib
import json
import os
import re
import signal
import stat
import sys
import time
from pathlib import Path
from types import SimpleNamespace

lab = Path.cwd().resolve()
assert os.name == "nt" and lab.parent.name == "toolchains" and re.fullmatch(r"tabs68-[a-f0-9]{8}", lab.name)
assert (lab / ".manual-owner").is_file()
base = (lab / sys.argv[1]).resolve()
assert base.parent == lab and re.fullmatch("tree-[a-zA-Z0-9_-]{6}", base.name)
home = (base / "home").resolve()
assert home.parent == base and home.is_dir()
config = json.loads((base / "mock.json").read_text(encoding="utf-8"))
RECEIVE_FOLDER = "received"
system_probe = False
pool = None
os.getuid = lambda: 0
os.O_NOFOLLOW = 0
os.O_NONBLOCK = 0
signal.SIGHUP = 1
signal.SIGALRM = 14
signal.signal = lambda *args: None
signal.alarm = lambda *args: None


def send(**data):
    try:
        print(json.dumps(data, ensure_ascii=True, separators=(",", ":")), flush=True)
    except OSError as exc:
        # A Windows peer closing its pipe returns EINVAL instead of EPIPE.
        if exc.errno == 22:
            raise BrokenPipeError() from exc
        raise


def board(trial):
    assert trial == "user"
    return config


def change(pb):
    return int((base / "revision").read_text(encoding="ascii"))


def get_files(pb):
    paths = [(home / p) for p in pb["paths"]]
    if any(home not in p.resolve().parents for p in paths):
        raise ValueError("scope")
    return [str(p) for p in paths]


def put_files(pb, paths):
    if config.get("refuse"):
        raise ValueError("synthetic clipboard")
    pb["paths"] = [str(Path(p).relative_to(home)) for p in paths]
    (base / "copied").write_text(json.dumps(pb["paths"]), encoding="ascii")


def get_text(pb):
    return pb["text"]


def put_text(pb, text):
    if not text or "\0" in text or len(text.encode()) > 1048576:
        raise ValueError("synthetic text")
    pb["text"] = text
    (base / "text").write_bytes(text.encode())


def cls(name):
    return name


def msg(*args):
    return 5


c = SimpleNamespace(c_int=int)
send(peer=os.getpid())
exec(compile((lab / "stream" / "tree-93.py").read_bytes(), "<tree>", "exec"))

# On this NTFS Python build a path stat exposes creation time through
# st_ctime_ns while a handle can expose the change time. For the Windows
# adapter use an explicit birth time on both sides. Mac retains ctime.
_tree_stat = tree_stat


def tree_stat(st):
    original = _tree_stat(st)
    return original[:4] + (st.st_birthtime_ns,) + original[5:]


def tree_home():
    return str(home)


class WinTestDir(TreeDir):
    def __init__(self, path):
        assert home in Path(path).resolve().parents
        self.path = path
        self.identity = tree_id(os.lstat(path))
        self.guard()

    def at(self, name):
        self.guard()
        assert os.path.basename(name) == name and name not in (".", "..")
        return os.path.join(self.path, name)

    def close(self):
        pass

    def stat(self, name):
        result = os.lstat(self.at(name))
        if name.endswith(".resume") and stat.S_ISREG(result.st_mode):
            # NTFS does not expose private Unix mode bits.
            return SimpleNamespace(st_dev=result.st_dev, st_ino=result.st_ino, st_uid=result.st_uid,
                                   st_nlink=result.st_nlink, st_mode=stat.S_IFREG | 0o600)
        return result

    def create(self, name):
        return open(self.at(name), "x+b")

    def reopen(self, name):
        return open(self.at(name), "r+b")

    def reader(self, name):
        if config.pop("corruptSplit", False):
            with open(self.at(name), "r+b") as stream:
                stream.write(b"X")
        return open(self.at(name), "rb")

    def children(self):
        self.guard()
        return os.scandir(self.path)

    def link(self, name, folder, target):
        os.link(self.at(name), folder.at(target))
        if target == "tail.txt" and config.get("savedEdit"):
            other = Path(folder.at("owned.txt"))
            before = other.stat()
            other.write_bytes(b"final")
            os.utime(other, ns=(before.st_atime_ns, before.st_mtime_ns))
            assert tree_stat(other.stat())[:4] == tree_stat(before)[:4]
            if config.get("addExtra"):
                with open(folder.at("other.txt"), "xb") as added:
                    added.write(b"other")
        if target == "owned.txt":
            if config.get("addChild"):
                Path(folder.at("other.txt")).write_bytes(b"other")
            if config.get("editChild"):
                Path(folder.at(target)).write_bytes(b"external edit")

    def remove(self, name, directory):
        (os.rmdir if directory else os.unlink)(self.at(name))

    def mkdir(self, name):
        os.mkdir(self.at(name))


TreeDir = WinTestDir
if "capacity" in config:
    shutil.disk_usage = lambda path: SimpleNamespace(free=config["capacity"])
if config.get("shortLease"):
    TREE_GRACE = .6
if config.get("noSpace"):
    import itertools
    calls = itertools.count(1)
    flush = os.fsync

    def fail_one_sync(fd):
        if next(calls) == 6:
            raise OSError(28, "synthetic full disk")
        flush(fd)

    os.fsync = fail_one_sync
source = (lab / "stream" / "transfer-90.py").read_text(encoding="utf-8")
# The only allowed destination is this disposable synthetic home.
os.path.expanduser = lambda path: str(home) if path == "~" else sys.exit(3)
exec(compile(source, "<transfer>", "exec"))
