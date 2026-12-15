import { afterEach, expect, it, vi } from "vitest";
import { Terminal } from "@xterm/xterm";
import { bindPromptEditor } from "../src/renderer/prompt-edit";

const cleanups: (() => void)[] = [];
afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

function fixture() {
  const term = new Terminal({ cols: 8, rows: 6, allowProposedApi: true });
  const element = Object.assign(new EventTarget(), {
    querySelector: () => ({
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 80, height: 60 }),
    }),
  });
  const state: ReturnType<Parameters<typeof bindPromptEditor>[2]> = {
    generation: "session",
    local: true,
    ready: true,
  };
  const input = vi.fn();
  const editor = bindPromptEditor(
    term,
    element as unknown as HTMLElement,
    () => state,
    input,
  );
  cleanups.push(() => {
    editor.dispose();
    term.dispose();
  });
  const write = (data: string) =>
    new Promise<void>((resolve) => term.write(data, resolve));
  const click = (x: number, y: number, altKey = true) => {
    for (const type of ["mousedown", "mouseup"])
      element.dispatchEvent(
        Object.assign(new Event(type, { cancelable: true }), {
          button: 0,
          clientX: x * 10 + 5,
          clientY: y * 10 + 5,
          altKey,
        }),
      );
  };
  return { editor, input, write, click, state };
}

const begin = "\x1b]133;B;passport=session;editor=powershell;%3E%20;23\x07";
it("enables app suggestions only on a marked primary Passport Bash prompt", async () => {
  const f = fixture();
  const marker = "\x1b]133;B;passport=session;editor=bash;;24;readline\x07";
  f.state.shell = "bash";
  await f.write(marker);
  expect(f.editor.prompt()?.readline).toBe(false);
  f.state.shell = "passport-bash";
  await f.write(marker);
  expect(f.editor.prompt()?.readline).toBe(true);
  await f.write(marker.replace(";;24;readline", ""));
  expect(f.editor.prompt()?.readline).toBe(false);
  await f.write("\x1b]133;C;passport=session\x07");
  expect(f.editor.prompt()).toBeUndefined();
  expect(f.input).not.toHaveBeenCalled();
});

it("sends ble.sh editor bindings without escape sequences through ConPTY", async () => {
  const f = fixture();
  f.state.shell = "passport-bash";
  await f.write("$ \x1b]133;B;passport=session;editor=ble\x07다라e\u0301");
  f.click(3, 0);
  expect(f.input).toHaveBeenLastCalledWith("\x00\x18\x1d\x024;", "session");
  await f.write("\x1b[5D");
  f.click(5, 0);
  expect(f.input).toHaveBeenLastCalledWith("\x00\x18\x1d\x061;", "session");
  f.editor.apply("deleteToLineStart");
  expect(f.input).toHaveBeenLastCalledWith("\x18\x1d\x15", "session");
  f.editor.apply("clearPrompt");
  expect(f.input).toHaveBeenLastCalledWith("\x18\x1d\x0b", "session");
});

it("does not prefix ble.sh movements outside bundled Windows Bash", async () => {
  const f = fixture();
  f.state.shell = "bash";
  await f.write("$ \x1b]133;B;passport=session;editor=ble\x07다라e\u0301");
  f.click(3, 0);
  expect(f.input).toHaveBeenLastCalledWith("\x18\x1d\x024;", "session");
});

it("moves across soft wraps, wide cells, combining marks and a continuation prompt", async () => {
  const f = fixture();
  await f.write("$ " + begin + "ABC다e\u0301Z\r\n> 라M");
  f.click(6, 0); // The second cell of 다, before é, Z, newline, 라, M.
  expect(f.input).toHaveBeenLastCalledWith(
    "\x1b[23;6~\x1b[20;6~".repeat(6),
    "session",
  );
  f.input.mockClear();
  f.click(0, 2); // Continuation prompt.
  f.click(2, 0, false);
  expect(f.input).not.toHaveBeenCalled();
});

it("accepts editor actions only for the current prompt and preserves foreground ownership", async () => {
  const f = fixture();
  await f.write(begin.replace("passport=session", "passport=old"));
  expect(f.editor.available()).toBe(false);
  await f.write(begin);
  expect(f.editor.apply("clearPrompt")).toBe(true);
  expect(f.input).toHaveBeenLastCalledWith("\x1b[23;6~\x1b[24;6~", "session");
  await f.write("\x1b[?1000h");
  expect(f.editor.apply("clearPrompt")).toBe(false);
  await f.write("\x1b[?1000l\x1b[?1049h");
  expect(f.editor.available()).toBe(false);
  await f.write("\x1b[?1049l");
  for (const key of ["ready", "local"] as const) {
    f.state[key] = false;
    expect(f.editor.apply("deleteToLineStart")).toBe(false);
    f.state[key] = true;
  }
  f.state.generation = "replacement";
  expect(f.editor.available()).toBe(false);
  f.state.generation = "session";
  f.state.agent = "codex";
  expect(f.editor.apply("deleteToLineStart")).toBe(false);
  f.state.agent = "claude";
  expect(f.editor.apply("clearPrompt")).toBe(false);
  expect(f.editor.apply("deleteToLineStart")).toBe(true);
  expect(f.input).toHaveBeenLastCalledWith("\x15", "session");
  f.state.agent = undefined;
  await f.write("\x1b]133;C;passport=session\x07");
  expect(f.editor.available()).toBe(false);
});
