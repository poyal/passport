"""Foreground test target, joined to mac-kit-90 by the controller. No global event tap."""
import tempfile
import stat
import unicodedata


def expire(sig, frame):
    raise TimeoutError("trial")


for signum in (signal.SIGALRM, signal.SIGHUP, signal.SIGTERM):
    signal.signal(signum, expire)


class Rect(c.Structure):
    _fields_ = [("x", F), ("y", F), ("w", F), ("h", F)]


class Point(c.Structure):
    _fields_ = [("x", F), ("y", F)]


class Range(c.Structure):
    _fields_ = [("location", c.c_ulong), ("length", c.c_ulong)]


# The standard control test uses a fresh private pasteboard. The explicitly
# selected system test has its own command loop, scope and revision checks.
# Return match flags and counts, never text or input values.
trial = sys.stdin.buffer.readline(48).strip().decode("ascii")
if not re.fullmatch("[a-f0-9]{32}", trial):
    raise SystemExit(2)
private = board(trial)
general = msg(cls("NSPasteboard"), "generalPasteboard")
baseline = change(general)  # Compare the revision only. Never read clipboard data.
app = msg(cls("NSApplication"), "sharedApplication")
msg(app, "setActivationPolicy:", B, (I,), 1)
msg(app, "finishLaunching", None)
screen = msg(cls("NSScreen"), "mainScreen")
frame = msg(screen, "frame", Rect)
if (frame.x, frame.y, frame.w, frame.h) != (0, 0, 2560, 1440):
    raise SystemExit(3)
win = msg(msg(cls("NSWindow"), "alloc"), "initWithContentRect:styleMask:backing:defer:",
          P, (Rect, I, I, B), Rect(140, 100, 2280, 1240), 1, 2, False)
msg(win, "setTitle:", None, (P,), string("Passport Lab  ·  Mac mini 입력 시험  ·  자동 종료"))
msg(win, "setReleasedWhenClosed:", None, (B,), False)
msg(win, "setAcceptsMouseMovedEvents:", None, (B,), True)
msg(win, "setLevel:", None, (I,), 3)
editor = msg(msg(cls("NSTextView"), "alloc"), "initWithFrame:", P, (Rect,), Rect(0, 0, 2280, 1240))
msg(editor, "setRichText:", None, (B,), False)
msg(editor, "setAllowsUndo:", None, (B,), False)
msg(editor, "setAutomaticSpellingCorrectionEnabled:", None, (B,), False)
msg(editor, "setContinuousSpellCheckingEnabled:", None, (B,), False)
msg(editor, "setFont:", None, (P,), msg(cls("NSFont"), "systemFontOfSize:", P, (F,), 26.0))
msg(win, "setContentView:", None, (P,), editor)
msg(editor, "setString:", None, (P,), string("Passport Lab   /   Windows → Mac mini   ·   입력 확인 중"))
msg(win, "makeKeyAndOrderFront:", None, (P,), None)
msg(win, "makeFirstResponder:", B, (P,), editor)
msg(app, "activateIgnoringOtherApps:", None, (B,), True)
msg(win, "orderFrontRegardless", None)
counts = [0] * 19
mode = string("kCFRunLoopDefaultMode")
active = False
armed = False
where = None
inbound = "Windows → Mac 한글 English 🌏\n둘째 줄\t0123"
outbound = "Mac → Windows 복사 Passport 🚀\n입력 확인\t789"
copy_files = False
ignore_copy = False
root = None
owned = {}
created = {}
directories = {}
inbox = {}
pasted = {}
pc_names = ["PC 한글 (1).txt", "PC zero.bin", "PC 여러 바이트.bin"]
mac_names = ["Mac 한글 (2).txt", "Mac zero.bin", "Mac 여러 바이트.bin"]


def samples(label):
    return [(label + " 한글 test 🌏\n123").encode(), b"",
            bytes(range(256)) * 8192 + (label + " 끝").encode()]


def create_folder(name):
    os.mkdir(name, 0o700)
    directories[name] = os.lstat(name)


def prepare():
    global root
    root = os.path.join(os.path.realpath(tempfile.gettempdir()), "passport-control-" + trial)
    create_folder(root)
    send(folder=root)
    for side in ("from-mac", "pasted"):
        create_folder(os.path.join(root, side))
    for name, value in zip(mac_names, samples("Mac")):
        path = os.path.join(root, "from-mac", name)
        with open(path, "xb") as f:
            created[path] = os.fstat(f.fileno())
            f.write(value)
        owned[path] = hashlib.sha256(value).hexdigest()


def inspect_pc():
    hashes = []
    folder = os.path.join(root, RECEIVE_FOLDER)
    if not os.path.lexists(folder):
        return hashes
    info = os.lstat(folder)
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or os.path.realpath(folder) != folder:
        raise RuntimeError("destination")
    if not os.path.samestat(directories.setdefault(folder, info), info):
        raise RuntimeError("directory identity")
    for name, value in zip(pc_names, samples("PC")):
        path = os.path.join(folder, name)
        try:
            st = os.lstat(path)
        except FileNotFoundError:
            continue
        if not stat.S_ISREG(st.st_mode) or st.st_size != len(value) or st.st_uid != os.getuid():
            raise RuntimeError("file")
        with open(path, "rb") as f:
            if not os.path.samestat(os.fstat(f.fileno()), st):
                raise RuntimeError("identity")
            digest = hashlib.sha256(f.read(len(value)+1)).hexdigest()
        if digest != hashlib.sha256(value).hexdigest():
            raise RuntimeError("content")
        inbox[path] = st
        hashes.append(digest)
    return hashes


def paste_urls(paths):
    manager = msg(cls("NSFileManager"), "defaultManager")
    if paths != list(inbox) or len(paths) != 3 or pasted:
        raise RuntimeError("paste files")
    for path, value in zip(paths, samples("PC")):
        dst = os.path.join(root, "pasted", os.path.basename(path))
        if not msg(manager, "copyItemAtPath:toPath:error:", B, (P, P, P),
                   string(path), string(dst), None):
            raise RuntimeError("file copy")
        pasted[dst] = os.lstat(dst)
        with open(dst, "rb") as f:
            if f.read(len(value)+1) != value:
                raise RuntimeError("pasted file mismatch")


def reset_inbox():
    if len(inspect_pc()) != 3 or len(pasted) != 3:
        raise RuntimeError("missing sample")
    for path, info in inbox.items():
        if not os.path.samestat(os.lstat(path), info):
            raise RuntimeError("identity")
        os.unlink(path)
    inbox.clear()


def cleanup():
    if root is None or root not in directories:
        return True
    if not all(os.path.samestat(os.lstat(p), info) for p, info in directories.items()):
        return False
    inspect_pc()
    large = os.path.join(root, RECEIVE_FOLDER, "edge-64.bin")
    if os.path.lexists(large):
        props = os.lstat(large)
        if not stat.S_ISREG(props.st_mode) or props.st_size != 67108864:
            return False
        with open(large, "rb") as f:
            if not os.path.samestat(props, os.fstat(f.fileno())):
                return False
            for index in range(64):
                if f.read(1048576) != bytes([index]) * 1048576:
                    return False
        inbox[large] = props
    for path, info in {**created, **inbox, **pasted}.items():
        if not os.path.samestat(os.lstat(path), info):
            return False
        os.unlink(path)
    for path in reversed(directories):
        os.rmdir(path)
    return not os.path.lexists(root)


def foreground():
    return bool(msg(app, "isActive", B) and msg(win, "isKeyWindow", B) and
                msg(win, "isVisible", B) and msg(win, "firstResponder") == editor)


def copy_selection():
    msg(editor, "selectAll:", None, (P,), None)
    types = msg(editor, "writablePasteboardTypes")
    msg(private, "clearContents", I)
    return msg(editor, "writeSelectionToPasteboard:types:", B, (P, P), private, types)


def event(e):
    global where
    kind = msg(e, "type", I)
    if not armed or not foreground() or msg(e, "window") != win:
        return
    if kind in (1, 2, 3, 4, 5, 6, 7, 22, 25, 26):
        counts[{1: 0, 2: 1, 3: 2, 4: 3, 5: 4, 6: 5, 7: 5, 22: 6, 25: 7, 26: 8}[kind]] += 1
        at = msg(e, "locationInWindow", Point)
        rect = msg(win, "frame", Rect)
        where = [round(at.x+rect.x), round(1440-at.y-rect.y)]
        if kind == 22:
            counts[17 if msg(e, "scrollingDeltaY", F) > 0 else 18] += 1
        return
    if kind not in (10, 11, 12):
        return
    flags = msg(e, "modifierFlags", c.c_ulong)
    if kind == 12:
        counts[11] += 1
        counts[12] = (flags >> 17) & 15
        return
    if kind == 11:
        counts[10] += 1
        return
    counts[9] += 1
    key = msg(e, "keyCode", c.c_ushort)
    if flags & (1 << 20):
        if system_probe:
            if key in (8, 9):
                msg(editor, "copy:" if key == 8 else "paste:", None, (P,), None)
                counts[13 if key == 8 else 14] += 1
            return
        if key == 8:
            if ignore_copy:
                counts[13] += 1
                return
            if copy_files:
                put_files(private, list(owned))
            else:
                if not copy_selection():
                    raise RuntimeError("copy")
            counts[13] += 1
        elif key == 9:
            links = get_files(private)
            if root and inbox and links:
                paste_urls([unicodedata.normalize("NFC", p) for p in links])
                counts[14] += 1
                return
            if not msg(editor, "readSelectionFromPasteboard:", B, (P,), private):
                raise RuntimeError("paste")
            counts[14] += 1
        elif key == 0:
            msg(editor, "selectAll:", None, (P,), None)
            counts[15] += 1
        return
    if key in (0, 11, 18, 51, 123, 124, 36) and not flags & (3 << 18):
        msg(editor, "keyDown:", None, (P,), e)
        counts[16] += 1


def poll():
    temporary = msg(cls("NSAutoreleasePool"), "new")
    try:
        until = msg(cls("NSDate"), "dateWithTimeIntervalSinceNow:", P, (F,), 0.01)
        e = msg(app, "nextEventMatchingMask:untilDate:inMode:dequeue:", P,
                (c.c_ulong, P, P, B), 2**64 - 1, until, mode, True)
        if e:
            if msg(e, "type", I) in (1, 2, 3, 4, 5, 6, 7, 10, 11, 12, 22, 25, 26):
                event(e)
            else:
                msg(app, "sendEvent:", None, (P,), e)
        msg(app, "updateWindows", None)
    finally:
        msg(temporary, "drain", None)


def report():
    value = text(msg(editor, "string"))
    send(active=foreground(), counts=counts, at=where,
         matches=[value == x for x in ("a", "aB", "aB1", "a1", inbound, outbound, "", "한글 조합 시험!",
                                      "ab1" * 16, "file:///tmp/Passport%20Lab.txt")])


def target():
    global armed, where, copy_files, ignore_copy
    deadline = time.monotonic()+6
    while not foreground() and time.monotonic()<deadline:
        poll()
    send(ready=foreground())
    if not foreground():
        return
    deadline = time.monotonic()+115
    last = time.monotonic()
    while time.monotonic()<deadline and time.monotonic()-last<32:
        poll()
        if not select.select([sys.stdin.buffer], [], [], 0)[0]:
            continue
        command = sys.stdin.buffer.readline(64).strip()
        if not command or command == b"close":
            return
        last = time.monotonic()
        if command == b"check":
            msg(editor, "setString:", None, (P,), string(outbound))
            wrote = copy_selection()
            send(wrote=wrote, matches=bool(wrote and get_text(private) == outbound),
                 selected=bool(msg(editor, "selectedRange", Range).length))
            continue
        if command == b"prepare" and root is None:
            prepare()
            send(prepared=True)
            continue
        if command == b"inspect" and root:
            hashes = inspect_pc()
            urls = [unicodedata.normalize("NFC", p) for p in get_files(private)]
            folder = os.path.join(root, RECEIVE_FOLDER)
            send(verified=len(hashes), urls=urls == list(inbox), sourceUrls=urls == list(owned), pasted=len(pasted),
                 entries=len(os.listdir(folder)) if os.path.isdir(folder) else 0, folder=os.path.isdir(folder))
            continue
        if command == b"reset" and root:
            reset_inbox()
            send(reset=True)
            continue
        if command == b"export" and root:
            put_files(private, list(owned))
            send(exported=len(get_files(private)))
            continue
        if command in (b"clear", b"source", b"files", b"empty"):
            if not foreground():
                send(active=False)
                return
            msg(editor, "setString:", None, (P,), string(outbound if command == b"source" else ""))
            copy_files = command == b"files" and bool(owned)
            ignore_copy = command == b"empty"
            armed = True
            counts[:] = [0]*len(counts)
            where = None
        elif command != b"state":
            raise RuntimeError("command")
        report()


try:
    if system_probe:
        shell_target()
    else:
        target()
except Exception as e:
    send(targetError=1 if str(e) == "copy" else 2 if str(e) == "paste" else 3)
finally:
    armed = False
    msg(win, "orderOut:", None, (P,), None)
    msg(win, "close", None)
    msg(private, "releaseGlobally", None)
    try:
        if system_probe:
            shell_finish()
        clean = cleanup()
        send(closed=True, clean=clean, generalUnchanged=change(general) == baseline)
    finally:
        msg(pool, "drain", None)
