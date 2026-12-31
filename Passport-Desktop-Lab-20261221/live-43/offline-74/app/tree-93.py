"""Resumable file streams. Loaded into the one-shot SSH helper before transfer-90.py."""
import contextlib
import concurrent.futures
import shutil
import stat
import unicodedata

# No listener, background service or command arguments containing file data.
# Resume tickets are scoped to one existing transfer and the same home directory.

TREE_BYTES = 4 * 1024 ** 3
TREE_ROWS = 1024
TREE_BLOCK = 256 * 1024
TREE_GRACE = 45


class TreeLost(Exception):
    """An interrupted stream before publication, distinct from explicit cancellation."""


def tree_lost(sig, frame):
    raise TreeLost()


def tree_header():
    line = sys.stdin.buffer.readline(65537)
    if not line or not line.endswith(b"\n") and len(line) <= 65536:
        raise TreeLost()
    require(len(line) <= 65536)
    value = json.loads(line)
    require(isinstance(value, dict))
    require(value != {"cancel": True}, "cancelled")
    return value


def tree_read(n):
    data = sys.stdin.buffer.read(n)
    if len(data) != n:
        raise TreeLost()
    return data


def tree_write(data):
    view = memoryview(data)
    while view:
        try:
            size = sys.stdout.buffer.write(view)
        except OSError as error:
            raise TreeLost() from error
        if not size:
            raise TreeLost()
        view = view[size:]


def tree_hash(obj):
    data = json.dumps(obj, ensure_ascii=True, sort_keys=True, separators=(",", ":"))
    return hashlib.sha256(data.encode("ascii")).hexdigest()


def tree_name(name):
    require(isinstance(name, str) and unicodedata.normalize("NFC", name) == name, "unsafe")
    require(not name.startswith("."), "hidden")
    require(not re.match(r"(?i)^(conin\$|conout\$) *(\.|$)", name), "unsafe")
    count_ok([dict(name=name, size=0)])
    return name


def tree_plan(rows):
    require(0 < len(rows) <= TREE_ROWS, "treeLimit")
    roots, names, depth, paths, size = [], set(), [], [], 0
    for i, row in enumerate(rows):
        require(isinstance(row, dict) and set(row) == {"name", "parent", "size", "directory"})
        name, parent, directory, length = tree_name(row["name"]), row["parent"], row["directory"], row["size"]
        require(type(parent) is int and -1 <= parent < i and (parent < 0 or rows[parent]["directory"]), "unsafe")
        require(type(directory) is bool and type(length) is int and length >= 0 and (not directory or length == 0))
        key = parent, unicodedata.normalize("NFC", name.lower().upper())
        require(key not in names, "exists")
        names.add(key)
        if parent < 0:
            roots.append(i)
        depth.append(1 if parent < 0 else depth[parent] + 1)
        paths.append(name if parent < 0 else paths[parent] + "/" + name)
        size += length
        require(len(roots) <= 16 and depth[-1] <= 16 and size <= TREE_BYTES, "treeLimit")
        require(len(paths[-1].encode()) <= 1024, "pathLimit")
    return roots, size


def tree_id(st):
    return st.st_dev, st.st_ino


def tree_stat(st):
    return tree_id(st) + (st.st_size, st.st_mtime_ns, st.st_ctime_ns, st.st_nlink, st.st_mode)


def tree_ordinary(st):
    return stat.S_ISREG(st.st_mode) and st.st_nlink == 1 and st.st_ino and st.st_uid == os.getuid()


def tree_home():
    return os.path.realpath(os.path.expanduser("~"))


def tree_select(paths, revision):
    home = tree_home()
    require(0 < len(paths) <= 16, "treeLimit")
    device = os.lstat(home).st_dev
    rows, sources, seen = [], [], set()
    total = 0

    def visit(path, parent, level):
        nonlocal total
        require(level <= 16, "treeLimit")
        require(os.path.normpath(path) == path and os.path.realpath(path) == path and
                path != home and os.path.commonpath((home, path)) == home, "unsafe")
        st = os.lstat(path)
        directory = stat.S_ISDIR(st.st_mode)
        require(st.st_uid == os.getuid() and st.st_dev == device and st.st_ino and
                (directory or tree_ordinary(st)), "unsafe")
        raw = os.path.basename(path)
        if parent >= 0 and not directory and raw.lower() in (".ds_store", "thumbs.db", "desktop.ini"):
            return
        name = tree_name(unicodedata.normalize("NFC", raw))
        require(tree_id(st) not in seen, "exists")
        seen.add(tree_id(st))
        size = 0 if directory else st.st_size
        total += size
        require(len(rows) < TREE_ROWS and total <= TREE_BYTES, "treeLimit")
        index = len(rows)
        rows.append(dict(name=name, parent=parent, directory=directory, size=size))
        sources.append((path, tree_stat(st)))
        if directory:
            names = []
            with os.scandir(path) as entries:
                for entry in entries:
                    require(len(names) < TREE_ROWS + 3, "treeLimit")
                    names.append(entry.name)
            for child in sorted(names):
                visit(os.path.join(path, child), index, level + 1)
            require(tree_stat(os.lstat(path)) == tree_stat(st), "treeChanged")

    for path in paths:
        visit(path, -1, 1)
    roots, size = tree_plan(rows)
    return rows, roots, size, sources, tree_hash([rows, sources, revision])


def tree_download(req, paths, revision):
    rows, roots, total, sources, stamp = tree_select(paths, revision)
    require("stamp" not in req or req["stamp"] == stamp, "treeChanged")
    require(change(pasteboard) == revision, "treeChanged")
    send(tree=len(rows), stamp=stamp)
    for row in rows:
        send(row=row)
    want = tree_header()
    offset = want.get("offset")
    require(want.get("read") is True and type(offset) is int and 0 <= offset <= total)
    digest = hashlib.sha256()

    def resume():
        require(digest.hexdigest() == want.get("prefix"), "integrity")
        require(change(pasteboard) == revision, "treeChanged")
        send(accepted=True)

    if not offset:
        resume()
    sums = []
    done = 0
    for row, (path, identity) in zip(rows, sources):
        if row["directory"]:
            continue
        require(os.path.realpath(path) == path and tree_stat(os.lstat(path)) == identity, "treeChanged")
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as stream:
            require(tree_stat(os.fstat(fd)) == identity, "treeChanged")
            left = row["size"]
            sha = hashlib.sha256()
            while left:
                signal.alarm(140)
                skip = done < offset
                part = stream.read(min(TREE_BLOCK, left, offset - done if skip else TREE_BLOCK))
                require(part, "treeChanged")
                sha.update(part)
                done += len(part)
                left -= len(part)
                if skip:
                    digest.update(part)
                    if done == offset:
                        resume()
                else:
                    send(block=len(part))
                    tree_write(part)
            require(tree_stat(os.fstat(fd)) == identity, "treeChanged")
            sums.append(sha.digest())
    require(done == total, "integrity")
    send(hashes=len(sums))
    tree_write(b"".join(sums))
    for path, identity in sources:
        require(tree_stat(os.lstat(path)) == identity and os.path.realpath(path) == path, "treeChanged")
    require(change(pasteboard) == revision, "treeChanged")
    send(done=len(roots))


class TreeDir:
    """POSIX operations are relative to an open, verified directory."""
    def __init__(self, path):
        self.path = path
        self.fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            self.identity = tree_id(os.fstat(self.fd))
            self.guard()
        except BaseException:
            os.close(self.fd)
            raise

    def guard(self):
        st = os.lstat(self.path)
        require(stat.S_ISDIR(st.st_mode) and st.st_uid == os.getuid() and
                tree_id(st) == self.identity and os.path.realpath(self.path) == self.path, "unsafe")

    def close(self):
        os.close(self.fd)

    def stat(self, name):
        return os.stat(name, dir_fd=self.fd, follow_symlinks=False)

    def create(self, name):
        fd = os.open(name, os.O_RDWR | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=self.fd)
        return os.fdopen(fd, "w+b")

    def reopen(self, name):
        fd = os.open(name, os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.fd)
        return os.fdopen(fd, "r+b")

    def reader(self, name):
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=self.fd)
        return os.fdopen(fd, "rb")

    def children(self):
        return os.scandir(self.fd)

    def link(self, name, folder, target):
        os.link(name, target, src_dir_fd=self.fd, dst_dir_fd=folder.fd, follow_symlinks=False)

    def remove(self, name, directory):
        if directory:
            os.rmdir(name, dir_fd=self.fd)
        else:
            os.unlink(name, dir_fd=self.fd)

    def mkdir(self, name):
        os.mkdir(name, 0o700, dir_fd=self.fd)

    def exists(self, name, identity=None):
        try:
            st = self.stat(name)
            return identity is None or tree_id(st) == identity
        except FileNotFoundError:
            return False

    def discard(self, name, identity, directory=False):
        try:
            st = self.stat(name)
            require(tree_id(st) == identity and (stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode)),
                    "cleanup")
            self.remove(name, directory)
        except FileNotFoundError:
            pass

def tree_ticket(value):
    require(isinstance(value, str) and re.fullmatch("[a-f0-9]{32}", value), "unsafe")
    return ".passport-" + value


def tree_bind(dest, st, rows, revision, clipboard):
    return tree_hash([dest.identity, tree_id(st), rows, revision, clipboard])


def tree_claim(dest, name, resume, rows, revision, clipboard):
    if resume is None:
        return dest.create(name), False
    ticket = tree_ticket(resume.get("ticket"))
    old, fresh = ticket + ".resume", ticket + ".created.resume"
    # A previous SSH connection can still be unwinding. Never truncate or
    # restart on an unknown ticket. Only the matching file can change hands.
    end = time.monotonic() + 3
    while not (dest.exists(old) or dest.exists(fresh)):
        if time.monotonic() >= end:
            send(waiting=True)
            return None, False
        time.sleep(.05)
    # Only the previous helper can mark a directory as created here. Do
    # not accept a cleanup directive from a client or a transferred path.
    inherit = dest.exists(fresh)
    previous = fresh if inherit else old
    st = dest.stat(previous)
    while st.st_nlink == 2 and time.monotonic() < end:
        time.sleep(.015)
        st = dest.stat(previous)
    require(tree_ordinary(st) and stat.S_IMODE(st.st_mode) == 0o600 and
            tree_bind(dest, st, rows, revision, clipboard) == resume.get("binding"), "treeChanged")
    identity = tree_id(st)
    dest.link(previous, dest, name)
    try:
        require(dest.exists(name, identity), "unsafe")
        dest.discard(previous, identity)
        f = dest.reopen(name)
        try:
            current = os.fstat(f.fileno())
            require(tree_id(current) == identity and tree_ordinary(current), "unsafe")
            return f, inherit
        except BaseException:
            f.close()
            raise
    except BaseException:
        dest.discard(name, identity)
        raise


def tree_lease(dest, name, identity, ticket, created):
    # This same foreground helper owns cleanup until the new helper takes
    # the file. There is no daemon and no persistent ticket or directory list.
    ready = tree_ticket(ticket) + (".created.resume" if created else ".resume")
    require(dest.exists(name, identity), "unsafe")
    dest.link(name, dest, ready)
    try:
        dest.discard(name, identity)
        end = time.monotonic() + TREE_GRACE
        while time.monotonic() < end and dest.exists(ready, identity):
            time.sleep(.05)
    finally:
        dest.discard(ready, identity)


def tree_progress():
    # Keep a long disk operation distinct from a broken pipe. The peer
    # only sees bounded counts. Never send paths or other source data.
    due = time.monotonic() + 1

    def report(complete, force=False):
        nonlocal due
        if force or time.monotonic() >= due:
            send(checking=complete)
            signal.alarm(140)
            # Poll only at bounded intervals. Explicit cancellation can
            # then interrupt local splitting or hashing without a lease.
            require(tree_header() == {"proceed": True})
            due = time.monotonic() + 1

    return report


def tree_stage(dest, stream, rows, parts, notice):
    # One hidden stream holds the resume point. Only batches need a split.
    sizes = [row["size"] for row in rows if not row["directory"]]
    expected = tree_header()
    require(type(expected.get("hashes")) is int and expected["hashes"] == len(sizes))
    digests = tree_read(32 * len(sizes))
    stream.flush()
    os.fsync(stream.fileno())
    require(os.fstat(stream.fileno()).st_size == sum(sizes), "integrity")
    if len(sizes) <= 1:
        return sizes, digests
    stream.seek(0)
    for first in range(0, len(sizes), 16):
        with contextlib.ExitStack() as stack:
            pending = []
            for left in sizes[first:first + 16]:
                notice(0)
                name = tree_ticket(os.urandom(16).hex()) + ".part"
                output = stack.enter_context(dest.create(name))
                identity = tree_id(os.fstat(output.fileno()))
                parts.append((name, identity))
                while left:
                    signal.alarm(140)
                    notice(0)
                    data = stream.read(min(TREE_BLOCK, left))
                    require(data, "integrity")
                    output.write(data)
                    left -= len(data)
                output.flush()
                pending.append(output.fileno())
            # Shutdown waits for all workers even on error or signal,
            # before the enclosing stack can close or reuse any fd.
            with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
                list(pool.map(os.fsync, pending))
    require(not stream.read(1), "integrity")
    return sizes, digests


def tree_check_file(folder, name, snapshot, expected, notice=None, index=0):
    # After a file is linked it can be edited in place by another app.
    # Matching inode, size and timestamp alone do not prove ownership.
    folder.guard()
    require(tree_stat(folder.stat(name)) == snapshot, "integrity")
    left = snapshot[2]
    sha = hashlib.sha256()
    with folder.reader(name) as stream:
        require(tree_stat(os.fstat(stream.fileno())) == snapshot, "integrity")
        while left:
            signal.alarm(140)
            if notice:
                notice(index)
            data = stream.read(min(TREE_BLOCK, left))
            require(data, "integrity")
            sha.update(data)
            left -= len(data)
        require(sha.digest() == expected, "integrity")
        require(tree_stat(os.fstat(stream.fileno())) == snapshot, "integrity")
    folder.guard()
    require(tree_stat(folder.stat(name)) == snapshot, "integrity")


def tree_check_parts(dest, parts, sizes, digests, notice):
    # Hash each final staged file after all writes and flushes. Hashing
    # just the input stream would miss errors while splitting a batch.
    require(len(parts) == len(sizes), "integrity")
    snapshots = []
    for index, (name, identity) in enumerate(parts):
        notice(index)
        dest.guard()
        st = dest.stat(name)
        snapshot = tree_stat(st)
        require(tree_ordinary(st) and tree_id(st) == identity and st.st_size == sizes[index], "integrity")
        digest = digests[32 * index:32 * index + 32]
        tree_check_file(dest, name, snapshot, digest, notice, index)
        snapshots.append((snapshot, digest))
    notice(len(parts), True)
    return snapshots


@contextlib.contextmanager
def tree_parent(dest, parents, parent):
    if parent == -1:
        dest.guard()
        yield dest
    else:
        path, identity = parents[parent]
        with contextlib.closing(TreeDir(path)) as folder:
            require(folder.identity == identity, "unsafe")
            yield folder


def tree_publish(dest, rows, roots, parts, snapshots, revision, clipboard):
    parents, created = {}, []
    children, published = {}, {}
    keep = False
    files = iter(zip(parts, snapshots))
    try:
        for i, row in enumerate(rows):
            name = row["name"]
            children.setdefault(row["parent"], set()).add(name)
            with tree_parent(dest, parents, row["parent"]) as folder:
                if row["directory"]:
                    folder.mkdir(name)
                    st = folder.stat(name)
                    require(stat.S_ISDIR(st.st_mode) and st.st_uid == os.getuid(), "unsafe")
                    identity = tree_id(st)
                    parents[i] = os.path.join(folder.path, name), identity
                    created.append((i, identity))
                else:
                    (part, identity), (snapshot, expected) = next(files)
                    current = dest.stat(part)
                    require(tree_id(current) == identity and tree_ordinary(current) and
                            tree_stat(current) == snapshot and current.st_size == row["size"], "integrity")
                    dest.link(part, folder, name)
                    created.append((i, identity))
                    published[i] = snapshot, expected
                    saved = folder.stat(name)
                    require(tree_id(saved) == identity and stat.S_ISREG(saved.st_mode) and
                            saved.st_nlink == 2 and tree_stat(saved)[:4] == snapshot[:4], "treeChanged")
                    published[i] = tree_stat(saved), expected
        dest.guard()
        # Verify the actual linked bytes before handing any path to Finder.
        for i, (snapshot, expected) in published.items():
            row = rows[i]
            with tree_parent(dest, parents, row["parent"]) as folder:
                tree_check_file(folder, row["name"], snapshot, expected)
        # A folder clipboard entry would also copy unexpected children.
        # Inspect only the exact directories created by this transaction.
        for i in parents:
            with tree_parent(dest, parents, i) as folder:
                remaining = children.get(i, set())
                with folder.children() as entries:
                    for entry in entries:
                        name = unicodedata.normalize("NFC", entry.name)
                        require(name in remaining, "treeChanged")
                        remaining.remove(name)
                require(not remaining, "treeChanged")
        for i, identity in created:
            row = rows[i]
            with tree_parent(dest, parents, row["parent"]) as folder:
                current = folder.stat(row["name"])
                require(tree_id(current) == identity and
                        (row["directory"] or tree_stat(current) == published[i][0]), "treeChanged")
        keep = True
        copied = False
        if clipboard and change(pasteboard) == revision:
            # A failed copy cannot invalidate a completed file publication.
            # Do not replace a clipboard changed during a large transfer.
            paths = [os.path.join(dest.path, rows[i]["name"]) for i in roots]
            try:
                put_files(pasteboard, paths)
                actual = [unicodedata.normalize("NFC", p) for p in get_files(pasteboard)]
                copied = actual == [unicodedata.normalize("NFC", p) for p in paths]
            except (ValueError, RuntimeError, OSError):
                pass
        return copied
    finally:
        if not keep:
            failed = False
            for i, identity in reversed(created):
                row = rows[i]
                try:
                    with tree_parent(dest, parents, row["parent"]) as folder:
                        if not row["directory"] and folder.exists(row["name"]):
                            # An independently edited file is not ours to undo.
                            snapshot, expected = published[i]
                            require(snapshot[5] == 2, "cleanup")
                            tree_check_file(folder, row["name"], snapshot, expected)
                        folder.discard(row["name"], identity, row["directory"])
                except (Stop, OSError):
                    failed = True
            require(not failed, "cleanup")


def tree_upload(req):
    count = req.get("count")
    require(type(count) is int and 0 < count <= TREE_ROWS, "treeLimit")
    rows = [tree_header() for _ in range(count)]
    roots, total = tree_plan(rows)
    ticket = req.get("ticket")
    name = tree_ticket(ticket) + ".part"
    resume, clipboard = req.get("resume"), req.get("clipboard")
    require(type(clipboard) is bool and (resume is None or isinstance(resume, dict)))
    revision = resume.get("change") if resume is not None else change(pasteboard) if clipboard else 0
    require(type(revision) is int and revision >= 0)
    folder = destination()
    created = False
    try:
        os.mkdir(folder, 0o700)
        created = True
    except FileExistsError:
        pass
    keep = False
    dest = TreeDir(folder)
    try:
        for i in roots:
            require(not dest.exists(rows[i]["name"]), "exists")
        stream, inherited = tree_claim(dest, name, resume, rows, revision, clipboard)
        if stream is None:
            return
        created = created or inherited
        parts = []
        st = os.fstat(stream.fileno())
        identity = tree_id(st)
        files = sum(not row["directory"] for row in rows)
        if files == 1:
            parts.append((name, identity))
        lease, committing = False, False
        try:
            with stream:
                offset = st.st_size
                require(tree_ordinary(st) and 0 <= offset <= total, "unsafe")
                # A batch needs both the checkpoint and split files.
                # A single file is published directly by a no-replace link.
                needed = total - offset + (total if files > 1 else 0)
                require(shutil.disk_usage(folder).free >= needed, "space")
                digest = hashlib.sha256()
                left = offset
                while left:
                    signal.alarm(140)
                    previous = stream.read(min(TREE_BLOCK, left))
                    require(previous, "integrity")
                    digest.update(previous)
                    left -= len(previous)
                send(ready=True, offset=offset, prefix=digest.hexdigest(), change=revision,
                     binding=tree_bind(dest, st, rows, revision, clipboard))
                lease = True
                left = total - offset
                while left:
                    signal.alarm(140)
                    n = tree_header().get("block")
                    require(type(n) is int and 0 < n <= min(left, TREE_BLOCK))
                    stream.write(tree_read(n))
                    left -= n
                notice = tree_progress()
                sizes, digests = tree_stage(dest, stream, rows, parts, notice)
            snapshots = tree_check_parts(dest, parts, sizes, digests, notice)
            send(verified=True)
            require(tree_header() == {"publish": True}, "cancelled")
            signal.signal(signal.SIGHUP, signal.SIG_IGN)
            committing = True
            copied = tree_publish(dest, rows, roots, parts, snapshots, revision, clipboard)
            keep = True
        except (TreeLost, BrokenPipeError, ConnectionResetError):
            signal.signal(signal.SIGHUP, signal.SIG_IGN)
            if lease and not committing:
                tree_lease(dest, name, identity, ticket, created)
            return
        finally:
            signal.signal(signal.SIGHUP, signal.SIG_IGN)
            failed = False
            for path, ident in set(parts + [(name, identity)]):
                try:
                    dest.discard(path, ident)
                except (Stop, OSError):
                    failed = True
            require(not failed, "cleanup")
        send(done=len(roots), copied=copied)
    finally:
        dest.close()
        if created and not keep:
            with contextlib.suppress(OSError):
                if tree_id(os.lstat(folder)) == dest.identity:
                    os.rmdir(folder)
