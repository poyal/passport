"""Build app-local macOS input drivers and exercise the existing terminal IME test."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument("bench", type=Path, help="built benchmarks/frameworks directory")
parser.add_argument("work", type=Path, help="temporary build directory")
parser.add_argument("results", type=Path)
parser.add_argument("stacks", nargs="+", choices=("electron", "wails", "tauri"))
parser.add_argument("--repeat", type=int, choices=range(1, 11), default=1)
args = parser.parse_args()
bench = args.bench.resolve()
work = args.work.resolve()
work.mkdir(parents=True, exist_ok=True)
args.results = args.results.resolve()
args.results.mkdir(parents=True, exist_ok=True)
if any(args.results.iterdir()):
    raise SystemExit("Choose an empty results directory")
env = dict(os.environ)

def run(*argv, cwd=work, extra=None):
    subprocess.run([str(a) for a in argv], cwd=cwd, env={**env, **(extra or {})}, check=True)

def patch(file, old, new):
    text = file.read_text()
    if text.count(old) != 1:
        raise RuntimeError("Unexpected input-test source in " + str(file))
    file.write_text(text.replace(old, new))

def digest(file):
    return hashlib.sha256(file.read_bytes()).hexdigest()

def observe(assets):
    page = assets / "index.html"
    patch(page, "</body>", '<script src="./input-observer.js"></script></body>')
    shutil.copyfile(Path(__file__).resolve().with_name("observe.js"), assets / "input-observer.js")

def copy_app(stack):
    root = work / stack
    root.mkdir(exist_ok=True)
    name = "Electron" if stack == "electron" else "PassportLab"
    app = root / (name + ".app")
    run("/usr/bin/ditto", bench / "bin" / stack / app.name, app)
    return app, app / "Contents/MacOS" / name

driver = Path(__file__).resolve().with_name("mac-driver.m")
run("clang", "-fobjc-arc", "-c", driver, "-o", "mac-driver.o")
run("ar", "rcs", "libpassportime.a", "mac-driver.o")

def build(stack):
    app, exe = copy_app(stack)
    if stack == "electron":
        headers = Path(shutil.which("node")).resolve().parent.parent / "include/node"
        addon = app / "Contents/Resources/app/input-test.node"
        entry = app / "Contents/Resources/app/main.cjs"
        observe(entry.parent / "assets")
        (work / "addon.c").write_text(
            '#include <node_api.h>\nextern void PassportStartImeTest(void);\n'
            'NAPI_MODULE_INIT(){ PassportStartImeTest(); return exports; }\n')
        run("clang", "-bundle", "-undefined", "dynamic_lookup", "-I" + str(headers),
            "addon.c", "libpassportime.a", "-framework", "Cocoa", "-o", addon)
        patch(entry, "app.whenReady().then(() => {", 'app.whenReady().then(() => {\n  require("./input-test.node");')
    elif stack == "wails":
        src = work / "go-src"
        shutil.copytree(bench / "wails", src, dirs_exist_ok=True)
        observe(src / "assets")
        shutil.copyfile(work / "libpassportime.a", src / "libpassportime.a")
        (src / "input_test_driver.go").write_text(
            'package main\n/*\n#cgo LDFLAGS: -L${SRCDIR} -lpassportime -framework Cocoa\n'
            'void PassportStartImeTest(void);\n*/\nimport "C"\n'
            'func init() { C.PassportStartImeTest() }\n')
        run("go", "build", "-mod=readonly", "-tags", "desktop,production", "-trimpath",
            "-ldflags", "-s -w", "-o", exe, ".", cwd=src)
    else:
        src = work / "rust" / "tauri"
        shutil.copytree(bench / "tauri", src, dirs_exist_ok=True, ignore=shutil.ignore_patterns("target", "gen"))
        shutil.copytree(bench / "assets", src.parent / "assets", dirs_exist_ok=True)
        observe(src.parent / "assets")
        patch(src / "build.rs", "fn main() {", 'fn main() {\n    println!("cargo:rustc-link-search=native={}", std::env::var("PASSPORT_IME_LIBRARY").unwrap());')
        patch(src / "src/main.rs", "fn main() {", '#[link(name="passportime", kind="static")]\nunsafe extern "C" { fn PassportStartImeTest(); }\nfn main() {\n    unsafe { PassportStartImeTest(); }')
        target = Path(env.get("CARGO_TARGET_DIR", work / "cargo-target"))
        run("cargo", "build", "--release", "--locked", cwd=src,
            extra={"CARGO_TARGET_DIR": str(target), "PASSPORT_IME_LIBRARY": str(work)})
        shutil.copyfile(target / "release/passport-tauri-bench", exe)
    run("codesign", "--force", "--deep", "--sign", "-", app)
    return exe

def exercise(stack, exe, control, round_number):
    scenario = "control" if control else "ime"
    host = {"stack": stack, "architecture": os.uname().machine, "driverSha256": digest(driver),
            "rendererSha256": digest(bench / "assets/app.js"), "scenario": scenario, "pass": False}
    folder = args.results / (stack + "-" + scenario + "-" + str(round_number))
    folder.mkdir(exist_ok=True)
    events = folder / "events.jsonl"
    events.write_text("")
    native = folder / "native.log"
    with tempfile.TemporaryDirectory(dir=work) as profile:
        config = {"stack": stack, "panes": 1, "scenario": "ime", "imeControl": control, "windows": False,
                  "local": ["/bin/zsh", "-dfi"], "ssh": ["/usr/bin/ssh"], "interactive": ["/usr/bin/ssh"]}
        app_env = {"PASSPORT_IME_NATIVE_LOG": str(native), "PASSPORT_IME_PID": str(folder / "app.pid"),
                     "TMPDIR": env.get("TMPDIR", profile), "PASSPORT_LAB_CONFIG": json.dumps(config),
                     "PASSPORT_IME_CONTROL": "1" if control else "0",
                     "PASSPORT_LAB_LOG": str(events), "PASSPORT_LAB_PROFILE": profile,
                     "HISTFILE": str(Path(profile) / "history"), "ZDOTDIR": profile}
        options = [item for k, v in app_env.items() for item in ("--env", k + "=" + v)]
        child = subprocess.Popen(["/usr/bin/open", "-W", "-n", *options, str(exe.parents[2])], cwd=profile, env=env)
        try:
            child.wait(timeout=35)
        except subprocess.TimeoutExpired:
            pidfile = folder / "app.pid"
            if pidfile.is_file():
                pid = int(pidfile.read_text())
                actual = subprocess.run(["ps", "-p", str(pid), "-o", "comm="], capture_output=True, text=True).stdout.strip()
                if actual and Path(actual).resolve() == exe.resolve():
                    os.kill(pid, signal.SIGTERM)
            child.terminate()
            try:
                child.wait(timeout=5)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        observed = [json.loads(line) for line in events.read_text().splitlines()]
        host["events"] = [row.get("event") for row in observed]
        evidence = [r for r in observed if r.get("event") == "native-input-evidence"]
        input_events = evidence[-1]["input"] if evidence else []
        surface = "control" if control else "terminal"
        strings = [r.get(surface) or "" for r in evidence]
        trusted = [event for event in input_events if event[2]]
        host["nativeComposition"] = any(ev[0] in ("compositionupdate", "beforeinput", "input") and
            ev[1] in ("확", "인", "한", "글", "자") for ev in trusted)
        host["backspaces"] = sum(ev[0] == "keydown" and ev[1] == "Backspace" for ev in trusted)
        host["beforeDeletion"] = any("확인한글자" in value for value in strings)
        host["finalText"] = any((row.get(surface) or "").rstrip().endswith("확인한글🙂") and
            sum(v[0] == "keydown" and v[1] == "Backspace" and v[2] for v in row["input"]) == 2
            for row in evidence)
        host["originalTerminalGate"] = "ime-text-observed" in host["events"]
        native_log = native.read_text() if native.is_file() else ""
        host["twoSetSelected"] = "selected=com.apple.inputmethod.Korean.2SetKorean" in native_log
        host["pass"] = (child.returncode == 0 and host["twoSetSelected"] and host["nativeComposition"]
                        and host["backspaces"] == 2 and host["beforeDeletion"] and host["finalText"])
        host["status"] = ("passed" if host["pass"] else "failed") if (
            host["twoSetSelected"] and host["nativeComposition"] and host["backspaces"] == 2) else "unverified"
        host["exit"] = child.returncode
    (folder / "trial.json").write_text(json.dumps(host, indent=2))
    print(stack, scenario, host["status"], flush=True)
    return host["pass"]

# Finish building all requested candidates before exercising their GUI windows.
programs = {stack: build(stack) for stack in args.stacks}
outcomes = [exercise(stack, exe, control, i + 1) for i in range(args.repeat)
            for stack, exe in programs.items() for control in (True, False)]
raise SystemExit(0 if all(outcomes) else 1)
