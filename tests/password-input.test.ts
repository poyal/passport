import { EventEmitter } from "node:events";
import type { BrowserWindow } from "electron";
import { expect, it, vi } from "vitest";
import {
  bindPasswordInput,
  watchHiddenInput,
} from "../src/main/password-input";
import { terminalSettingsSchema } from "../src/shared/terminal-config";

it("only requests the switch for the active main frame, once, and restores only its own switch", () => {
  let focused = false,
    enabled = true;
  const ipc = new EventEmitter(),
    mainFrame = {},
    handle = Buffer.alloc(8);
  const webContents = Object.assign(new EventEmitter(), {
    ipc,
    mainFrame,
    isFocused: () => focused,
  });
  const win = Object.assign(new EventEmitter(), {
    webContents,
    isFocused: () => focused,
    getNativeWindowHandle: () => handle,
  });
  const change = vi.fn(() => true);
  bindPasswordInput(win as unknown as BrowserWindow, () => enabled, change);
  function signal(value: unknown, senderFrame = mainFrame) {
    ipc.emit("passport:password-focus", { senderFrame }, value);
  }
  signal(true);
  focused = true;
  signal(true, {});
  signal("true");
  enabled = false;
  signal(true);
  expect(change).not.toHaveBeenCalled();
  enabled = true;
  signal(true);
  signal(true);
  signal(false);
  signal(false);
  expect(change.mock.calls).toEqual([
    [handle, true],
    [handle, false],
  ]);
  change.mockClear().mockReturnValueOnce(false);
  signal(true);
  win.emit("blur");
  expect(change.mock.calls).toEqual([[handle, true]]);
  for (const event of [
    "blur",
    "closed",
    "render-process-gone",
    "did-start-loading",
  ]) {
    change.mockClear();
    signal(true);
    (event === "closed" || event === "blur" ? win : webContents).emit(event);
    expect(change.mock.calls).toEqual([
      [handle, true],
      [handle, false],
    ]);
  }
});

it("watches only mode transitions, even without new terminal output, and stops on disposal", () => {
  vi.useFakeTimers();
  try {
    let hidden = false;
    const change = vi.fn(),
      read = vi.fn(() => hidden);
    const watcher = watchHiddenInput(read, change);
    for (let i = 0; i < 100; i++) watcher.output();
    expect(read).toHaveBeenCalledOnce();
    expect(change).not.toHaveBeenCalled();
    hidden = true;
    vi.advanceTimersByTime(35);
    hidden = false;
    vi.advanceTimersByTime(80);
    expect(change.mock.calls).toEqual([[true], [false]]);
    watcher.dispose();
    const count = read.mock.calls.length;
    watcher.output();
    vi.advanceTimersByTime(2000);
    expect(read).toHaveBeenCalledTimes(count);
  } finally {
    vi.useRealTimers();
  }
});

it("backs off while idle and releases an unreadable PTY without repeated polling", () => {
  vi.useFakeTimers();
  try {
    const change = vi.fn();
    const read = vi.fn(() => false);
    const watcher = watchHiddenInput(read, change);
    vi.advanceTimersByTime(2200);
    expect(read).toHaveBeenCalledTimes(2);
    read.mockReturnValueOnce(true).mockImplementationOnce(() => {
      throw Error("closed fd");
    });
    watcher.output();
    vi.advanceTimersByTime(5000);
    expect(change.mock.calls).toEqual([[true], [false]]);
    expect(read).toHaveBeenCalledTimes(4);
    expect(vi.getTimerCount()).toBe(0);
    watcher.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("checks immediately on focus and detects silent mode changes while controlled", () => {
  vi.useFakeTimers();
  try {
    let active = false;
    const read = vi.fn(() => false);
    const change = vi.fn();
    const watcher = watchHiddenInput(read, change, () => active);
    vi.advanceTimersByTime(300);
    expect(read).not.toHaveBeenCalled();
    active = true;
    watcher.activate();
    expect(read).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(40);
    read.mockReturnValue(true);
    vi.advanceTimersByTime(75);
    expect(change.mock.calls).toEqual([[true]]);
    active = false;
    read.mockReturnValue(false);
    vi.advanceTimersByTime(75);
    expect(change.mock.calls).toEqual([[true], [false]]);
    const count = read.mock.calls.length;
    vi.advanceTimersByTime(500);
    expect(read).toHaveBeenCalledTimes(count);
    watcher.dispose();
  } finally {
    vi.useRealTimers();
  }
});

it("keeps the opt-out across settings loads and enables existing profiles by default", () => {
  expect(terminalSettingsSchema.parse({}).englishForPasswords).toBe(true);
  expect(
    terminalSettingsSchema.parse({ englishForPasswords: false })
      .englishForPasswords,
  ).toBe(false);
});
