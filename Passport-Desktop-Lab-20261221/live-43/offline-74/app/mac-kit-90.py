"""Read over the existing SSH session. No installation or background service."""
import ctypes as c
import functools
import hashlib
import json
import os
import platform
import re
import select
import signal
import sys
import time

signal.alarm(140)
system_probe = False
RECEIVE_FOLDER = "Passport Lab 받은 파일"
if platform.machine() != "arm64" or os.stat("/dev/console").st_uid != os.getuid():
    raise SystemExit(2)

appkit = c.CDLL("/System/Library/Frameworks/AppKit.framework/AppKit")
objc = c.CDLL("/usr/lib/libobjc.A.dylib")
P, F, I, B = c.c_void_p, c.c_double, c.c_long, c.c_bool
objc.objc_getClass.argtypes = [c.c_char_p]
objc.objc_getClass.restype = P
objc.sel_registerName.argtypes = [c.c_char_p]
objc.sel_registerName.restype = P


@functools.lru_cache(None)
def cls(name):
    ref = objc.objc_getClass(name.encode())
    if not ref:
        raise RuntimeError("class")
    return ref


@functools.lru_cache(None)
def method(name, out, args):
    selector = objc.sel_registerName(name.encode())
    return selector, c.CFUNCTYPE(out, P, P, *args)(("objc_msgSend", objc))


def msg(obj, name, out=P, types=(), *values):
    sel, call = method(name, out, types)
    return call(obj, sel, *values)


def string(s):
    if "\x00" in s:
        raise ValueError("nul")
    return msg(cls("NSString"), "stringWithUTF8String:", P, (c.c_char_p,), s.encode())


def text(obj, size=1048576):
    if not obj or msg(obj, "lengthOfBytesUsingEncoding:", I, (I,), 4) > size:
        raise ValueError("text size")
    buf = msg(obj, "UTF8String", P)
    if not buf:
        raise ValueError("utf8")
    value = c.string_at(buf)
    if len(value) != msg(obj, "lengthOfBytesUsingEncoding:", I, (I,), 4):
        raise ValueError("embedded nul")
    return value.decode("utf-8")


def array(obj):
    return msg(cls("NSArray"), "arrayWithObject:", P, (P,), obj)


def board(trial):
    if trial == "user":
        return msg(cls("NSPasteboard"), "generalPasteboard")
    if not re.fullmatch(r"[a-f0-9]{32}", trial):
        raise ValueError("trial")
    return msg(cls("NSPasteboard"), "pasteboardWithName:", P, (P,),
               string("app.passport.lab." + trial))


def send(**data):
    print(json.dumps(data, ensure_ascii=True, separators=(",", ":")), flush=True)


def change(pasteboard):
    return msg(pasteboard, "changeCount", I)


def put_text(pasteboard, value):
    if not value or len(value.encode()) > 1048576:
        raise ValueError("text length")
    data = string(value)
    msg(pasteboard, "clearContents", I)
    if not msg(pasteboard, "setString:forType:", B, (P, P), data, string("public.utf8-plain-text")):
        raise ValueError("write text")


def get_text(pasteboard):
    return text(msg(pasteboard, "stringForType:", P, (P,), string("public.utf8-plain-text")))


def put_files(pasteboard, paths):
    urls = msg(cls("NSMutableArray"), "array")
    for path in paths:
        url = msg(cls("NSURL"), "fileURLWithPath:", P, (P,), string(path))
        msg(urls, "addObject:", None, (P,), url)
    msg(pasteboard, "clearContents", I)
    if not msg(pasteboard, "writeObjects:", B, (P,), urls):
        raise ValueError("write files")


def get_files(pasteboard):
    if not msg(msg(pasteboard, "types"), "containsObject:", B, (P,), string("public.file-url")):
        return []
    opts = msg(cls("NSDictionary"), "dictionaryWithObject:forKey:", P, (P, P),
               msg(cls("NSNumber"), "numberWithBool:", P, (B,), True),
               P.in_dll(appkit, "NSPasteboardURLReadingFileURLsOnlyKey").value)
    urls = msg(pasteboard, "readObjectsForClasses:options:", P, (P, P), array(cls("NSURL")), opts)
    count = msg(urls, "count", I)
    if count > 16:
        raise ValueError("file count")
    paths = []
    for i in range(count):
        url = msg(urls, "objectAtIndex:", P, (I,), i)
        if not msg(url, "isFileURL", B):
            raise ValueError("remote file")
        host = msg(url, "host")
        if host and text(host, 128) not in ("", "localhost"):
            raise ValueError("remote host")
        paths.append(text(msg(url, "path"), 4096))
    return paths


pool = msg(cls("NSAutoreleasePool"), "new")
send(peer=os.getpid())
