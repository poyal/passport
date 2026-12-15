import { afterEach, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ReadlineSuggestions } from "../src/main/readline-suggestions";

const roots: string[] = [];
async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "passport-readline-"));
  roots.push(root);
  const cwd = path.join(root, "work");
  await mkdir(cwd);
  await mkdir(path.join(cwd, "folder"));
  await writeFile(path.join(root, "outside.txt"), "");
  await writeFile(path.join(cwd, "folder", "example 한글 $a.txt"), "");
  return new ReadlineSuggestions(cwd, "");
}
afterEach(async () => {
  for (const root of roots.splice(0))
    await rm(root, { recursive: true, force: true });
});

it("prefers the latest matching history entry over aliases and builtins", async () => {
  const prompts = new ReadlineSuggestions(
    "",
    "echo\ncommand\ngco\n\x1f    1  echo old\n    2* echo 한글\n",
  );
  expect(await prompts.lookup("ec")).toBe("ho 한글");
  expect(await prompts.lookup("echo 한")).toBe("글");
  expect(await prompts.lookup("echo 한글")).toBeUndefined();
  expect(await prompts.lookup("gc")).toBe("o");
  expect(await prompts.lookup("com")).toBe("mand");
  expect(await prompts.lookup("e")).toBeUndefined();
});

it("never suggests control sequences, partial multiline history, or ignored leading spaces", async () => {
  const prompts = new ReadlineSuggestions(
    "",
    "\x1f  15  echo one\nmore lines\n  16  printf \x1b[1m\n  17   other\n",
  );
  for (const draft of ["echo o", "printf", " other", "ec\n", "a".repeat(1025)])
    expect(await prompts.lookup(draft)).toBeUndefined();
});

it("escapes literal relative paths and leaves shell expansion and traversal to Tab", async () => {
  const prompts = await fixture();
  expect(await prompts.lookup("cd fo")).toBe("lder/");
  expect(await prompts.lookup("cat ./folder/exa")).toBe(
    "mple\\ 한글\\ \\$a.txt",
  );
  for (const draft of [
    "cat ../out",
    "cat /folder/ex",
    "cat folder/e",
    "cat 'folder/ex",
    "cat $(pwd)/fo",
    "cat no/ex",
  ])
    expect(await prompts.lookup(draft)).toBeUndefined();
});

it("discards superseded and cancelled directory lookups", async () => {
  const prompts = await fixture();
  const first = prompts.lookup("cat folder/ex");
  const second = prompts.lookup("cd fo");
  expect(await first).toBeUndefined();
  expect(await second).toBe("lder/");
  const closing = prompts.lookup("cat folder/ex");
  prompts.cancel();
  expect(await closing).toBeUndefined();
});
