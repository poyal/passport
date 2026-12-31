"""One user-initiated pasteboard operation. Joined to mac-kit-90.py on stdin."""
import contextlib
import errno
import stat
import tempfile
import unicodedata

MAX_BYTES = 64 * 1024 * 1024


class Stop(Exception):
    pass


def require(value, code="invalid"):
    if not value:
        raise Stop(code)


def interrupt(sig, frame):
    raise Stop("cancelled")


def read_exact(n):
    data = sys.stdin.buffer.read(n)
    require(len(data) == n, "cancelled")
    return data


def header():
    data = sys.stdin.buffer.readline(65537)
    require(data and len(data) <= 65536 and data.endswith(b"\n"), "cancelled")
    result = json.loads(data)
    require(isinstance(result, dict))
    return result


def count_ok(files):
    require(isinstance(files, list) and 0 < len(files) <= 16, "limit")
    names = set()
    size = 0
    for row in files:
        require(isinstance(row, dict) and type(row.get("size")) is int and row["size"] >= 0)
        size += row["size"]
        name = row.get("name")
        require(isinstance(name, str) and 0 < len(name.encode()) <= 200 and
                not name.endswith((" ", ".")) and not name.startswith(".") and
                not re.search(r'[\x00-\x1f\x7f\\/<>:"|?*\u202a-\u202e\u2066-\u2069]', name) and
                not re.match(r'(?i)^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³]) *(\.|$)', name), "unsafe")
        folded = unicodedata.normalize("NFC", name).casefold()
        require(folded not in names, "exists")
        names.add(folded)
    require(size <= MAX_BYTES, "limit")


def check_active():
    current = msg(msg(cls("NSWorkspace"), "sharedWorkspace"), "frontmostApplication")
    pid = msg(current, "processIdentifier", c.c_int)
    require(pid > 1 and (trial == "user" or pid == owner), "focus")
    if system_probe:
        require(shell_front(pid, guard["window"]), "focus")
    return pid


def test_root():
    root = os.path.join(os.path.realpath(tempfile.gettempdir()), "passport-control-" + trial)
    props = os.lstat(root)
    require(stat.S_ISDIR(props.st_mode) and stat.S_IMODE(props.st_mode) == 0o700 and
            props.st_uid == os.getuid() and os.path.realpath(root) == root, "unsafe")
    return root


def destination():
    base = os.path.realpath(os.path.expanduser("~")) if trial == "user" else test_root()
    return os.path.join(base, RECEIVE_FOLDER)


def same_at(fd, name, ident):
    try:
        item = os.stat(name, dir_fd=fd, follow_symlinks=False)
        return (item.st_dev, item.st_ino) == ident and stat.S_ISREG(item.st_mode)
    except FileNotFoundError:
        return False


def upload(request):
    files = request.get("files")
    count_ok(files)
    folder = destination()
    created = False
    try:
        os.mkdir(folder, 0o700)
        created = True
    except FileExistsError:
        pass
    dest = os.open(folder, os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY)
    staged = {}
    published = {}
    keep = False
    try:
        here = os.fstat(dest)
        require(here.st_uid == os.getuid() and os.path.realpath(folder) == folder, "unsafe")
        for row in files:
            try:
                os.stat(row["name"], dir_fd=dest, follow_symlinks=False)
                raise Stop("exists")
            except FileNotFoundError:
                pass
        send(ready=True)
        for row in files:
            name = ".passport-" + os.urandom(12).hex() + ".part"
            output = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=dest)
            with os.fdopen(output, "wb") as f:
                ident = os.fstat(f.fileno())
                staged[name] = (ident.st_dev, ident.st_ino)
                digest = hashlib.sha256()
                left = row["size"]
                while left:
                    block = read_exact(min(left, 128*1024))
                    left -= len(block)
                    digest.update(block)
                    f.write(block)
                f.flush()
                os.fsync(f.fileno())
                require(digest.digest() == read_exact(32), "integrity")
        send(verified=True)
        require(header() == {"publish": True}, "cancelled")
        for row, (temporary, ident) in zip(files, staged.items()):
            name = row["name"]
            require(same_at(dest, temporary, ident), "unsafe")
            os.link(temporary, name, src_dir_fd=dest, dst_dir_fd=dest, follow_symlinks=False)
            published[name] = ident
            require(same_at(dest, name, ident), "unsafe")
        require(os.path.samestat(here, os.lstat(folder)), "unsafe")
        if request.get("clipboard") is True:
            paths = [os.path.join(folder, n) for n in published]
            if system_probe:
                check_active()
                require(change(pasteboard) == guard["change"], "changed")
            put_files(pasteboard, paths)
            def norm(values):
                return [unicodedata.normalize("NFC", path) for path in values]
            require(norm(get_files(pasteboard)) == norm(paths), "clipboard")
        keep = True
        send(done=len(published))
    finally:
        for entries in (staged, {} if keep else published):
            for name, ident in entries.items():
                if same_at(dest, name, ident):
                    os.unlink(name, dir_fd=dest)
        os.close(dest)
        if created and not keep:
            with contextlib.suppress(OSError):
                if os.path.samestat(here, os.lstat(folder)):
                    os.rmdir(folder)


def download(paths):
    folder = os.path.realpath(os.path.expanduser("~")) if trial == "user" else test_root()
    files = []
    with contextlib.ExitStack() as stack:
        handles = []
        for raw in paths:
            # Accept only a file URL below the user's home (or the private test
            # directory), never a link, device, directory, alias or mounted URL.
            path = os.path.normpath(raw)
            require(path == raw and os.path.commonpath([folder, path]) == folder and
                    os.path.realpath(path) == path, "unsafe")
            info = os.lstat(path)
            require(stat.S_ISREG(info.st_mode) and info.st_uid == os.getuid(), "unsafe")
            fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            stream = stack.enter_context(os.fdopen(fd, "rb"))
            require(os.path.samestat(info, os.fstat(fd)), "unsafe")
            handles.append((stream, info))
            files.append(dict(name=unicodedata.normalize("NFC", os.path.basename(path)), size=info.st_size))
        count_ok(files)
        send(files=files)
        require(header() == {"read": True}, "cancelled")
        for f, before in handles:
            digest = hashlib.sha256()
            left = before.st_size
            while left:
                part = f.read(min(left, 128*1024))
                require(part, "changed")
                sys.stdout.buffer.write(part)
                digest.update(part)
                left -= len(part)
            after = os.fstat(f.fileno())
            require(before.st_mtime_ns == after.st_mtime_ns and before.st_size == after.st_size, "changed")
            sys.stdout.buffer.write(digest.digest())
        send(done=len(handles))


def run():
    global trial, pasteboard, owner, guard
    trial = sys.stdin.buffer.readline(48).strip().decode("ascii")
    req = header()
    owner = req.get("owner")
    op = req.get("op")
    guard = req.get("shell")
    require(system_probe == (guard is not None))
    if system_probe:
        require(re.fullmatch("[a-f0-9]{32}", trial) and isinstance(guard, dict)
                and all(type(guard.get(k)) is int for k in ("change", "window"))
                and shell_scope(test_root(), trial), "unsafe")
    pasteboard = board("user" if system_probe else trial)
    require((trial == "user" and owner is None) or
            (trial != "user" and type(owner) is int and owner > 1), "focus")
    if system_probe:
        check_active()
        require(change(pasteboard) == guard["change"], "changed")
    if op in ("treePut", "treeCopy", "treeGet"):
        require(trial == "user" and not system_probe and owner is None, "unsafe")
        signal.signal(signal.SIGHUP, tree_lost)
    if op == "put":
        length = req.get("length")
        require(type(length) is int and 1 <= length <= 1048576, "limit")
        # A large body can outlive the foreground app or clipboard that
        # was present when this operation reached the helper.
        front = check_active()
        initial = change(pasteboard)
        if system_probe:
            require(initial == guard["change"], "changed")
        value = read_exact(length).decode("utf-8")
        require(check_active() == front, "focus")
        require(change(pasteboard) == initial, "changed")
        put_text(pasteboard, value)
        written = change(pasteboard)
        require(get_text(pasteboard) == value, "clipboard")
        require(check_active() == front, "focus")
        require(change(pasteboard) == written, "changed")
        send(paste=True)
    elif op == "treePut":
        tree_upload(req)
    elif op == "upload":
        upload(req)
    elif op in ("copy", "receive", "treeCopy", "treeGet"):
        copying = op in ("copy", "treeCopy")
        if copying:
            before = current = change(pasteboard)
            front = check_active()
            send(armed=True)
            end = time.monotonic()+3
            while current == before:
                require(time.monotonic() < end, "unchanged")
                time.sleep(.015)
                current = change(pasteboard)
            # Do not adopt a second copy made during the settle interval.
            time.sleep(.075)
            require(check_active() == front, "focus")
            require(change(pasteboard) == current, "changed")
        else:
            current = change(pasteboard)
        files = get_files(pasteboard)
        if copying:
            require(check_active() == front, "focus")
        require(current == change(pasteboard), "changed")
        if files:
            if system_probe:
                require(shell_files(test_root(), files), "unsafe")
            if op in ("treeCopy", "treeGet"):
                tree_download(req, files, current)
            else:
                download(files)
        elif copying:
            if system_probe:
                require(guard["window"] == 0, "unsafe")
            value = get_text(pasteboard).encode("utf-8")
            if system_probe:
                require(value == SHELL_OUTBOUND.encode(), "changed")
            require(check_active() == front, "focus")
            require(0 < len(value) <= 1048576 and change(pasteboard) == current, "changed")
            send(length=len(value))
            tree_write(value)
        else:
            raise Stop("empty")
    else:
        raise Stop("invalid")


def fail(code):
    # Cancellation closes stdout before the helper can acknowledge cleanup.
    with contextlib.suppress(BrokenPipeError, ConnectionResetError, TreeLost):
        send(failure=code)


for sig in (signal.SIGALRM, signal.SIGHUP, signal.SIGTERM):
    signal.signal(sig, interrupt)
try:
    run()
except FileExistsError:
    fail("exists")
except PermissionError:
    fail("permission")
except Stop as reason:
    fail(str(reason))
except (TreeLost, BrokenPipeError, ConnectionResetError):
    pass
except OSError as reason:
    fail("space" if reason.errno == errno.ENOSPC else "unsupported")
except (ValueError, TypeError):
    fail("unsupported")
finally:
    msg(pool, "drain", None)
