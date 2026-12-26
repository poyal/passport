"""Exercise both macOS builds with anonymous, synthetic-only buffers."""
import base64
import json
import mmap
import os
import statistics
import struct
import subprocess
import time
from tempfile import TemporaryFile

def run(args, stdin=None):
    with subprocess.Popen(args, stdin=stdin, stdout=subprocess.PIPE) as child:
        print("labPid=" + str(child.pid), flush=True)
        try:
            data, _ = child.communicate(timeout=90)
        except BaseException:
            child.kill()
            raise
        assert child.returncode == 0, args[0]
        return json.loads(data)

def exercise(exe, w, h, reduced, packets, count):
    size = ((w+1)//2)*((h+1)//2)*4 if reduced else w*h*4
    with TemporaryFile(dir=".") as f:
        f.truncate(size)
        fd = f.fileno()
        with mmap.mmap(fd, size, access=mmap.ACCESS_READ) as buf, subprocess.Popen(
            ["./"+exe], stdin=subprocess.PIPE, stdout=subprocess.PIPE, pass_fds=(fd,)
        ) as child:
            print("labPid=" + str(child.pid), flush=True)
            def invoke(args, pixels=b""):
                child.stdin.write(struct.pack("<6I", *args))
                child.stdin.write(pixels)
                child.stdin.flush()
                return struct.unpack("<7I", child.stdout.read(28))
            try:
                assert invoke([0x4d565336,w,h,int(reduced),fd,0]) == (0,0,0,w,h,size,0)
                assert invoke([1,0,0,2,2,0x80000010], bytes([1,2,3,255])*4)[0] == 1
                assert buf[:4] == bytes([1,2,3,255])
                costs, samples = [], []
                for i in range(count+4):
                    body = packets[i%4]
                    start = time.monotonic_ns()
                    reply = invoke([i+2,0,0,w,h,len(body)],body)
                    elapsed = (time.monotonic_ns()-start)/1000
                    div = 2 if reduced else 1
                    assert reply[:5] == (i+2,0,0,w//div,h//div)
                    if i < 4:
                        samples.append(buf[:])
                    else:
                        costs.append((reply[5], reply[6], int(elapsed)))
                        assert memoryview(buf) == samples[i%4]
                child.stdin.close()
                assert child.wait(timeout=10) == 0
                return samples, dict(zip(("coreUs","publishUs","roundTripUs"),
                                         map(statistics.median,zip(*costs))))
            except BaseException:
                child.kill()
                raise

print("labPid=" + str(os.getpid()), flush=True)
results = {}
with open("synthetic/packets.txt","rb") as f:
    data = [base64.b64decode(s.strip(),validate=True) for s in f]
assert len(data) == 12
for flavor in ("scalar","neon"):
    with open("synthetic/reference.bin","rb") as f:
        check = run(["./check-"+flavor], f)
    assert check == dict(frames=751,states=60,cacheWrites=70656,invalid=12)
    results[flavor] = dict(vectors=check)
for w,h,offset,reduced,count in [(1280,720,0,False,24),(5120,2880,8,True,12)]:
    previous = None
    for flavor in ("neon","scalar"):
        samples, times = exercise("worker-"+flavor,w,h,reduced,data[offset:offset+4],count)
        if previous is not None:
            assert previous == samples
        previous = samples
        results[flavor][str(w)] = dict(times,verified=count,reduced=reduced)
print("macReport="+json.dumps(results,separators=(",",":")), flush=True)
