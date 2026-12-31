"""Explicit real-clipboard trial only. Joined to the in-memory SSH helper.
No Apple Events, accessibility privileges, global input tap, or screen capture.
"""
import stat
import unicodedata

system_probe = True
SHELL_OUTBOUND = "Mac → Windows 복사 Passport 🚀\n입력 확인\t789"
SHELL_INBOUND = "Windows → Mac 한글 English 🌏\n둘째 줄\t0123"
cg = c.CDLL("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics")
cg.CGWindowListCopyWindowInfo.argtypes = [c.c_uint32, c.c_uint32]
cg.CGWindowListCopyWindowInfo.restype = P
cg.CGSessionCopyCurrentDictionary.restype = P


def number(row, key):
    return msg(msg(row, "objectForKey:", P, (P,), string(key)), "longLongValue", c.c_longlong)


def unlocked():
    session = cg.CGSessionCopyCurrentDictionary()
    if not session:
        return False
    try:
        return not number(session, "CGSSessionScreenIsLocked") and os.stat("/dev/console").st_uid == os.getuid()
    finally:
        msg(session, "release", None)


def shell_windows():
    # Record IDs only. No window names, paths, screenshots or text.
    rows = cg.CGWindowListCopyWindowInfo(1 | 16, 0)
    result = []
    try:
        for i in range(msg(rows, "count", I)):
            item = msg(rows, "objectAtIndex:", P, (I,), i)
            if number(item, "kCGWindowLayer") == 0:
                result.append((number(item, "kCGWindowOwnerPID"), number(item, "kCGWindowNumber")))
        return result
    finally:
        if rows:
            msg(rows, "release", None)


def shell_front(pid, window):
    front = msg(msg(cls("NSWorkspace"), "sharedWorkspace"), "frontmostApplication")
    if not unlocked() or msg(front, "processIdentifier", c.c_int) != pid:
        return False
    if not window:
        return True
    windows = shell_windows()
    return (text(msg(front, "bundleIdentifier"), 80) == "com.apple.finder" and
            bool(windows) and windows[0] == (pid, window))


def shell_scope(folder, nonce):
    path = os.path.join(folder, ".shell-scope")
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as f:
        st = os.fstat(f.fileno())
        return (stat.S_ISREG(st.st_mode) and st.st_uid == os.getuid() and
                stat.S_IMODE(st.st_mode) == 0o600 and f.read(33) == nonce.encode("ascii"))


def canonical(paths):
    return sorted(unicodedata.normalize("NFC", p) for p in paths)


def shell_files(folder, paths):
    # Neither an unexpected clipboard nor an unrelated selection can be sent.
    names = (("Mac", "2", "from-mac"), ("PC", "1", RECEIVE_FOLDER))
    return any(canonical(paths) == canonical([os.path.join(folder, sub, side + s)
               for s in (" 한글 (" + n + ").txt", " zero.bin", " 여러 바이트.bin")])
               for side, n, sub in names)


def shell_reveal():
    running = msg(cls("NSRunningApplication"), "runningApplicationsWithBundleIdentifier:",
                  P, (P,), string("com.apple.finder"))
    if msg(running, "count", I) != 1:
        raise RuntimeError("finder unavailable")
    pid = msg(msg(running, "firstObject"), "processIdentifier", c.c_int)
    earlier = set(shell_windows())
    urls = msg(cls("NSMutableArray"), "array")
    for path in owned:
        url = msg(cls("NSURL"), "fileURLWithPath:", P, (P,), string(path))
        msg(urls, "addObject:", None, (P,), url)
    msg(win, "orderOut:", None, (P,), None)
    msg(msg(cls("NSWorkspace"), "sharedWorkspace"), "activateFileViewerSelectingURLs:", None, (P,), urls)
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        poll()
        new = [(p, n) for p, n in shell_windows() if p == pid and (p, n) not in earlier]
        if len(new) == 1 and new[0][1] > 1 and shell_front(*new[0]):
            return new[0]
    raise RuntimeError("no dedicated Finder window")


def shell_pasted():
    folder = os.path.join(root, "from-mac")
    if not os.path.samestat(os.lstat(folder), directories[folder]):
        raise RuntimeError("directory")
    for name, expected in zip(pc_names, samples("PC")):
        path = os.path.join(folder, name)
        if not os.path.lexists(path):
            continue
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            st = os.fstat(f.fileno())
            if not stat.S_ISREG(st.st_mode) or st.st_uid != os.getuid() or st.st_size > len(expected):
                raise RuntimeError("unexpected Finder file")
            if st.st_size == len(expected) and f.read(len(expected) + 1) == expected:
                if not os.path.samestat(st, pasted.setdefault(path, st)):
                    raise RuntimeError("replaced")
    return len(pasted)


def shell_state(pid, window):
    active = shell_front(pid, window) and (window != 0 or foreground())
    send(active=active, owner=pid, window=window, change=change(general),
         finderClosed=bool(window and (pid, window) not in shell_windows()))


def shell_target():
    global armed, shell_revision
    shell_revision = None
    deadline = time.monotonic() + 6
    while not foreground() and time.monotonic() < deadline:
        poll()
    ok = (foreground() and unlocked() and msg(msg(general, "types"), "count", I) == 0
          and baseline == change(general) and inbound == SHELL_INBOUND and outbound == SHELL_OUTBOUND)
    send(ready=ok, empty=msg(msg(general, "types"), "count", I) == 0)
    if not ok:
        return
    pid, window = os.getpid(), 0
    deadline = time.monotonic() + 117
    last = time.monotonic()
    while time.monotonic() < deadline and time.monotonic() - last < 38:
        poll()
        if not select.select([sys.stdin.buffer], [], [], 0)[0]:
            continue
        command = sys.stdin.buffer.readline(64).strip()
        if not command or command == b"close":
            return
        last = time.monotonic()
        if command == b"prepare" and root is None and foreground():
            prepare()
            tag = os.path.join(root, ".shell-scope")
            with os.fdopen(os.open(tag, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as f:
                created[tag] = os.fstat(f.fileno())
                f.write(trial.encode("ascii"))
            send(prepared=True)
        elif command == b"state":
            shell_state(pid, window)
        elif command in (b"editor-paste", b"editor-copy") and foreground() and not window and armed:
            # Login-free preflight only. Operate on our own NSTextView, never
            # post a keyboard event or target Finder from this path.
            if command == b"editor-paste":
                if get_text(general) != inbound:
                    raise RuntimeError("unexpected text")
                msg(editor, "paste:", None, (P,), None)
                counts[14] += 1
            else:
                if text(msg(editor, "string")) != outbound or change(general) != shell_revision:
                    raise RuntimeError("unexpected selection")
                msg(editor, "copy:", None, (P,), None)
                counts[13] += 1
            send(nativeEditor=True)
        elif command in (b"clear", b"source") and not window and foreground():
            msg(editor, "setString:", None, (P,), string(outbound if command == b"source" else ""))
            msg(editor, "selectAll:", None, (P,), None)
            counts[:] = [0] * len(counts)
            armed = True
            shell_state(pid, window)
        elif command == b"finder" and not window and root and foreground() and unlocked():
            armed = False
            pid, window = shell_reveal()
            shell_state(pid, window)
        elif command == b"editor" and window and (pid, window) not in shell_windows() and unlocked():
            msg(win, "makeKeyAndOrderFront:", None, (P,), None)
            msg(win, "makeFirstResponder:", B, (P,), editor)
            msg(app, "activateIgnoringOtherApps:", None, (B,), True)
            until = time.monotonic() + 3
            while not foreground() and time.monotonic() < until:
                poll()
            pid, window = os.getpid(), 0
            shell_state(pid, window)
        elif command == b"pasted" and window and root:
            send(pasted=shell_pasted(), active=shell_front(pid, window))
        elif command in (b"pc-files", b"mac-files", b"pc-text", b"mac-text") and root:
            rev = change(general)
            if command.endswith(b"files"):
                count = len(inspect_pc()) if command == b"pc-files" else len(owned)
                expected = inbox if command == b"pc-files" else owned
                match = count == 3 and canonical(get_files(general)) == canonical(expected)
            else:
                expected = inbound if command == b"pc-text" else outbound
                match = (counts[14 if command == b"pc-text" else 13] == 1 and
                         text(msg(editor, "string")) == expected and get_text(general) == expected)
            match = match and rev == change(general) and rev != baseline
            if match:
                shell_revision = rev
            send(match=match, change=rev)
        else:
            raise RuntimeError("shell test command")


def shell_finish():
    before = change(general)
    # A failure while publishing to Windows can happen immediately after
    # Finder has successfully copied its selection. Validate the URLs while
    # the files still exist. Finder file reference URLs expire after unlink.
    ours = shell_revision is not None and before == shell_revision
    if not ours and before != baseline and root and len(owned) == 3:
        try:
            refs = get_files(general)
            ours = bool(refs) and shell_files(root, refs)
        except (TypeError, ValueError):
            ours = False
    if ours and before == change(general):
        msg(general, "clearContents", I)
    send(boardCleared=msg(msg(general, "types"), "count", I) == 0)
    if not root or root not in directories:
        return
    if not all(os.path.samestat(os.lstat(p), item) for p, item in directories.items()):
        raise RuntimeError("replaced")
    shell_pasted()
    # All of these directories were exclusively created in this run. Finder
    # may write view metadata in them. Never follow or delete a replaced link.
    for folder in directories:
        path = os.path.join(folder, ".DS_Store")
        if os.path.lexists(path):
            item = os.lstat(path)
            if stat.S_ISREG(item.st_mode) and item.st_uid == os.getuid() and item.st_nlink == 1:
                created[path] = item
