"""Check local format conversion without loading the Objective-C runtime.

Use the actual marshalling helpers with an in-memory selector stub. No
system pasteboard, file paths from a user or external processes are used.
"""
import ast
import json
import re
from pathlib import Path
from types import SimpleNamespace

module = ast.parse(Path(__file__).with_name("mac-kit-90.py").read_bytes())
names = {"string", "text", "array", "board", "change", "put_text", "get_text", "put_files", "get_files"}
module.body = [n for n in module.body if isinstance(n, ast.FunctionDef) and n.name in names]
assert {node.name for node in module.body} == names
sample = SimpleNamespace(revision=0, text=None, files=None)
general = SimpleNamespace(revision=100)
local = "NSPasteboardURLReadingFileURLsOnlyKey"
marker = object()
P = SimpleNamespace(in_dll=lambda handle, name: SimpleNamespace(value=name if handle is marker else None))
c = SimpleNamespace(c_char_p=bytes, string_at=lambda data: data.split(b"\0")[0])


def url(path, host=None, file=True):
    return SimpleNamespace(file=file, host=host, path=path)


def msg(obj, selector, out=P, signature=(), *args):
    assert len(signature) == len(args)
    if selector == "stringWithUTF8String:":
        return args[0]
    if selector == "lengthOfBytesUsingEncoding:":
        assert args[0] == 4
        return len(obj)
    if selector == "UTF8String":
        return obj + b"\0"
    if selector == "generalPasteboard":
        return general
    if selector == "pasteboardWithName:":
        assert args == (b"app.passport.lab." + b"a" * 32,)
        return sample
    if selector == "changeCount":
        return obj.revision
    if selector == "clearContents":
        assert obj is sample
        obj.text = obj.files = None
        obj.revision += 1
        return obj.revision
    if selector == "setString:forType:":
        assert obj is sample and args[1] == b"public.utf8-plain-text"
        obj.text = args[0]
        return True
    if selector == "stringForType:":
        assert args == (b"public.utf8-plain-text",)
        return obj.text
    if selector == "types":
        return [] if obj.files is None else [b"public.file-url"]
    if selector == "containsObject:":
        return args[0] in obj
    if selector == "array":
        return []
    if selector == "arrayWithObject:":
        return list(args)
    if selector == "fileURLWithPath:":
        return url(args[0])
    if selector == "addObject:":
        return obj.append(args[0])
    if selector == "writeObjects:":
        assert obj is sample
        obj.files = args[0]
        return True
    if selector == "numberWithBool:":
        return args[0]
    if selector == "dictionaryWithObject:forKey:":
        return {args[1]: args[0]}
    if selector == "readObjectsForClasses:options:":
        assert args == (["NSURL"], {local: True})
        return obj.files
    if selector == "count":
        return len(obj)
    if selector == "objectAtIndex:":
        return obj[args[0]]
    if selector == "isFileURL":
        return obj.file
    if selector == "host":
        return obj.host
    if selector == "path":
        return obj.path
    raise AssertionError(selector)


env = dict(cls=str, msg=msg, c=c, P=P, I=int, B=bool, appkit=marker, re=re)
exec(compile(module, "<formats>", "exec"), env)
checks = []


def reject(name, fn, *args):
    try:
        env[fn](*args)
    except ValueError:
        checks.append(name)
        return
    raise AssertionError(name)


assert env["board"]("user") is general
assert env["board"]("a"*32) is sample
reject("trial", "board", "invalid")
for text in ("한글 · English 🧪\r\nA\u030a", "나"*349525 + "a"):
    env["put_text"](sample, text)
    assert env["get_text"](sample) == text
    assert env["get_files"](sample) == []
assert env["change"](sample) == 2
reject("empty", "put_text", sample, "")
reject("extra", "put_text", sample, text + "b")
reject("nul", "put_text", sample, "p\0q")
assert env["change"](sample) == 2
reject("embedded", "text", b"a\0b")
reject("malformed", "text", b"\xff")
reject("oversized", "text", b"a"*1048577)
paths = ["/synthetic/작업 🧪/묶음 " + str(i) for i in range(16)]
env["put_files"](sample, paths)
sample.files[1].host = b"localhost"
assert env["get_files"](sample) == paths and env["change"](sample) == 3
for name, items in [
    ("many", sample.files + [sample.files[0]]),
    ("scheme", [url(b"/example", file=False)]),
    ("otherHost", [url(b"/example", b"other")]),
    ("hostLength", [url(b"/example", b"h"*129)]),
    ("pathLength", [url(b"a"*4097)]),
    ("badPath", [url(b"\xff")]),
    ("missingPath", [url(None)]),
]:
    sample.files = items
    reject(name, "get_files", sample)
assert general.revision == 100 and sample.revision == 3
print("macFormats=" + json.dumps(dict(texts=2, paths=len(paths), writes=sample.revision, rejected=checks),
                                 separators=(",", ":")))
