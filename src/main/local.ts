import * as pty from "node-pty";
import fs from "node:fs";
import os from "node:os";
import { randomUUID } from "node:crypto";
import type { AppEvent, LocalShell } from "../shared/model";
import { shellPaths } from "./shells";
export { shellPaths, availableShells } from "./shells";
import type { LaunchSpec } from "./startup";
import { platform } from "./platform";
import type { PtyBehavior } from "./platform/contracts";
import { localTerminalEnv } from "./terminal-env";
import { TerminalInputQueue, ptyInputWriter } from "./terminal-input";
import { ReadlineSuggestions } from "./readline-suggestions";
import { watchHiddenInput } from "./password-input";
import {
  drainTerminalOutput,
  outputHighWater,
  outputLowWater,
} from "./terminal-output";
type LocalSession = {
  hiddenInput?: boolean;
  mode?: ReturnType<typeof watchHiddenInput>;
  readline?: ReadlineSuggestions;
  generation: string;
  pty: pty.IPty;
  inFlight: number;
  queue: string;
  alive: boolean;
  dataListener: pty.IDisposable;
  timer?: ReturnType<typeof setImmediate>;
  launch?: LaunchSpec;
  startupTimer?: ReturnType<typeof setTimeout>;
  behavior: PtyBehavior;
  inputQueue: TerminalInputQueue;
};
export class LocalSessions {
  // A closed tab may still own a native exit callback. Keep tracking that
  // callback until it has returned, even after the tab leaves sessions.
  private pendingExits = new Set<Promise<void>>();
  private shuttingDown = false;
  sessions = new Map<string, LocalSession>();
  constructor(
    readonly emit: (e: AppEvent) => void,
    private modeChanged?: (id: string, generation: string) => void,
    private activeInput?: (id: string) => boolean,
  ) {}
  open(id: string, config: LocalShell, launch?: LaunchSpec) {
    if (this.shuttingDown) throw new Error("앱을 종료하고 있습니다.");
    this.close(id);
    const executable = launch?.executable || shellPaths().get(config.shell);
    if (!executable)
      throw new Error("이 기기에 해당 셸이 설치되어 있지 않습니다.");
    const cwd = launch?.cwd || config.cwd || os.homedir();
    if (!fs.statSync(cwd).isDirectory())
      throw new Error("시작 폴더를 찾을 수 없습니다.");
    const terminal = pty.spawn(
      executable,
      launch?.args ?? platform.terminal.defaultArgs(executable),
      {
        name: "xterm-256color",
        cols: 100,
        rows: 30,
        cwd,
        env: launch?.env || localTerminalEnv(),
        // Use the bundled ConPTY on Windows 11. The system ConPTY shutdown
        // forks a console-list helper that can race with the shell's exit.
        useConptyDll: platform.terminal.useConptyDll,
      },
    );
    let resolveExit!: () => void;
    const exited = new Promise<void>((resolve) => {
      resolveExit = resolve;
    });
    this.pendingExits.add(exited);
    const entry: LocalSession = {
      generation: launch?.snapshot.sessionInstanceId ?? randomUUID(),
      pty: terminal,
      behavior: platform.terminal.createPtyBehavior(launch?.snapshot),
      launch,
      inFlight: 0,
      queue: "",
      alive: true,
      dataListener: { dispose() {} },
      inputQueue: new TerminalInputQueue(
        id,
        ptyInputWriter(terminal),
        this.emit,
        (error) => {
          if (this.sessions.get(id) !== entry) return;
          this.close(id);
          this.emit({
            kind: "session",
            state: {
              id,
              status: "error",
              message: `터미널 입력 전송에 실패했습니다: ${error.message}`,
            },
          });
        },
        (data) => entry.behavior.input(data),
      ),
    };
    this.sessions.set(id, entry);
    const readMode = this.modeChanged && platform.hiddenInputReader?.(terminal);
    if (readMode)
      entry.mode = watchHiddenInput(
        readMode,
        (hidden) => {
          if (this.sessions.get(id) !== entry || !entry.alive) return;
          entry.hiddenInput = hidden;
          this.modeChanged?.(id, entry.generation);
        },
        () => !!this.activeInput?.(id),
      );
    entry.dataListener = terminal.onData((data) => {
      if (this.sessions.get(id) !== entry) return;
      entry.mode?.output();
      entry.behavior.observeOutput(data);
      entry.queue += data;
      if (Buffer.byteLength(entry.queue) + entry.inFlight >= outputHighWater)
        terminal.pause();
      this.flush(id);
    });
    terminal.onExit(() => {
      entry.mode?.dispose();
      entry.readline?.cancel();
      entry.alive = false;
      entry.inputQueue.dispose();
      clearTimeout(entry.startupTimer);
      try {
        entry.launch?.cleanup();
      } catch {
        /* a locked loader is reclaimed on the next app start */
      }
      entry.behavior.dispose();
      entry.dataListener.dispose();
      // Defer resolution past the JS/native callback stack. Electron must not
      // tear down its Node environment from inside node-pty's callback.
      setImmediate(() => {
        this.pendingExits.delete(exited);
        resolveExit();
      });
      if (this.sessions.get(id) === entry) {
        // Logs and resume state stop on disconnected. Deliver the bounded
        // remaining queue first, even when the renderer still owes old ACKs.
        if (entry.timer) clearImmediate(entry.timer);
        entry.timer = undefined;
        drainTerminalOutput(
          entry,
          (data, bytes) => {
            this.emit({
              kind: "output",
              id,
              generation: entry.generation,
              data,
              bytes,
            });
          },
          true,
        );
        this.emit({
          kind: "session",
          state: { id, generation: entry.generation, status: "disconnected" },
        });
      }
    });
    this.emit({
      kind: "session",
      state: {
        id,
        generation: entry.generation,
        status: "connected",
        environment: launch?.snapshot,
      },
    });
    if (launch && launch.snapshot.status === "starting")
      entry.startupTimer = setTimeout(() => {
        if (
          this.sessions.get(id) !== entry ||
          launch.snapshot.status !== "starting"
        )
          return;
        launch.snapshot.status = "failed";
        launch.snapshot.results.push(
          "초기화 완료 신호가 없습니다. 셸 시작 파일·실행 정책·프로파일 오류를 확인하세요.",
        );
        this.emit({
          kind: "session",
          state: { id, status: "connected", environment: launch.snapshot },
        });
      }, 15000);
  }
  ready(id: string, generation: string, result?: string) {
    const entry = this.sessions.get(id),
      snapshot = entry?.launch?.snapshot;
    if (!entry || !snapshot || snapshot.sessionInstanceId !== generation)
      return;
    if (result) {
      if (snapshot.results.length < 250) snapshot.results.push(result);
      if (result.startsWith("!error:")) {
        snapshot.status = "failed";
        clearTimeout(entry.startupTimer);
      }
    } else {
      snapshot.status = "ready";
      clearTimeout(entry.startupTimer);
    }
    this.emit({
      kind: "session",
      state: {
        id,
        status: "connected",
        environment: structuredClone(snapshot),
      },
    });
  }
  private flush(id: string) {
    const s = this.sessions.get(id);
    if (!s || s.timer || !s.queue || s.inFlight >= outputHighWater) return;
    s.timer = setImmediate(() => {
      s.timer = undefined;
      if (this.sessions.get(id) !== s) return;
      drainTerminalOutput(s, (data, bytes) => {
        this.emit({
          kind: "output",
          id,
          generation: s.generation,
          data,
          bytes,
        });
      });
    });
  }
  input(id: string, data: string) {
    const s = this.sessions.get(id);
    if (!s?.alive) throw new Error("로컬 터미널이 종료되었습니다.");
    s.inputQueue.input(data);
  }
  readlinePrompt(id: string, generation: string, cwd: string, raw: string) {
    const entry = this.sessions.get(id);
    if (
      !entry?.alive ||
      entry.generation !== generation ||
      !entry.launch?.readlineSuggestions
    )
      return;
    entry.readline?.cancel();
    entry.readline = new ReadlineSuggestions(cwd, raw);
  }
  async suggest(id: string, generation: string, draft: string) {
    const entry = this.sessions.get(id);
    const prompt = entry?.readline;
    if (!entry?.alive || entry.generation !== generation || !prompt) return;
    const suffix = await prompt.lookup(draft);
    if (
      entry.alive &&
      this.sessions.get(id) === entry &&
      entry.readline === prompt
    )
      return suffix;
  }
  paste(id: string, text: string, bracketed: boolean, generation: string) {
    const s = this.sessions.get(id);
    if (!s?.alive) throw new Error("로컬 터미널이 종료되었습니다.");
    return s.inputQueue.paste(text, bracketed, generation);
  }
  inputBusy(id: string) {
    return !!this.sessions.get(id)?.inputQueue.busy;
  }
  resize(id: string, cols: number, rows: number, generation?: string) {
    const s = this.sessions.get(id);
    if (generation !== undefined && s?.generation !== generation) return;
    if (s?.alive) {
      if (s.pty.cols === cols && s.pty.rows === rows) return;
      s.pty.resize(cols, rows);
      s.behavior.resized();
    }
  }
  ack(id: string, bytes: number, generation?: string) {
    const s = this.sessions.get(id);
    if (!s || (generation !== undefined && s.generation !== generation)) return;
    s.inFlight = Math.max(0, s.inFlight - bytes);
    if (s.alive && s.inFlight + Buffer.byteLength(s.queue) < outputLowWater)
      s.pty.resume();
    this.flush(id);
  }
  close(id: string) {
    const s = this.sessions.get(id);
    if (!s) return;
    s.readline?.cancel();
    this.sessions.delete(id);
    s.mode?.dispose();
    s.inputQueue.dispose();
    if (s.timer) clearImmediate(s.timer);
    clearTimeout(s.startupTimer);
    s.dataListener.dispose();
    s.queue = "";
    if (s.alive) {
      // Drain paused PTYs so node-pty can deliver its exit notification.
      s.pty.resume();
      s.behavior.terminate(s.pty, () => s.alive);
      this.emit({
        kind: "session",
        state: { id, generation: s.generation, status: "disconnected" },
      });
    }
  }
  closeAll() {
    for (const id of this.sessions.keys()) this.close(id);
  }
  async shutdown() {
    this.shuttingDown = true;
    this.closeAll();
    await Promise.all(this.pendingExits);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}
