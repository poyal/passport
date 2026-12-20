import { describe, it, expect } from "vitest";
import { emptyDocument, documentSchema } from "../src/shared/model";
import { decodePortable, encodePortable } from "../src/main/portable";
import {
  defaultShortcuts,
  migrateShortcuts,
  shortcutSettingsSchema,
  validateShortcuts,
  shortcutMatch,
  normalizeShortcut,
  shortcutFromEvent,
  managedTerminalKey,
  macCompositionAction,
  managedFileMenuKey,
  ignoreShortcutMenu,
  TerminalAlt,
} from "../src/shared/shortcuts";

const legacy = {
  copy: "Platform+C",
  paste: "Platform+V",
  search: "Mod+Shift+F",
  nextPane: "Alt+ArrowRight",
  previousPane: "Alt+ArrowLeft",
  newTab: "Mod+N",
  newWindow: "Mod+Shift+N",
  activity: "Mod+Shift+I",
  recentActivity: "Mod+Shift+U",
};
const event = (key: string, fields = {}) => ({
  key,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...fields,
});
describe("platform shortcut settings", () => {
  it("suppresses only the Alt release paired with a terminal shortcut in this window", () => {
    const alt = new TerminalAlt(),
      other = new TerminalAlt();
    const press = {
      type: "keyDown",
      key: "Alt",
      alt: true,
      isAutoRepeat: false,
    };
    const release = { ...press, type: "keyUp", alt: false };
    const settings = structuredClone(defaultShortcuts);
    settings.win32.cliImage = ["Alt+I"];
    for (const key of ["v", "i", "ArrowRight"]) {
      const managed = ignoreShortcutMenu(
        "terminal",
        event(key, { altKey: true }),
        settings,
        "win32",
      );
      expect(alt.consumeRelease(press, false)).toBe(false);
      expect(alt.consumeRelease({ ...press, key }, managed)).toBe(false);
      expect(alt.consumeRelease({ ...press, isAutoRepeat: true }, false)).toBe(
        false,
      );
      expect(other.consumeRelease(release, false)).toBe(false);
      expect(alt.consumeRelease(release, false)).toBe(true);
      expect(alt.consumeRelease(press, false)).toBe(false);
      expect(alt.consumeRelease(release, false)).toBe(false);
    }
    alt.consumeRelease({ ...press, key: "v" }, true);
    alt.reset();
    expect(alt.consumeRelease(release, false)).toBe(false);
    alt.consumeRelease({ ...press, key: "x" }, false);
    expect(alt.consumeRelease(release, false)).toBe(false);
  });
  it("recognizes configured Mac paste and newline gestures while the IME owns printable keys", () => {
    const keys = defaultShortcuts.darwin;
    const composing = { isComposing: true, keyCode: 229 };
    const paste = event("Process", {
      ...composing,
      code: "KeyV",
      metaKey: true,
    });
    expect(macCompositionAction(paste, keys)).toBe("paste");
    expect(macCompositionAction(paste, { ...keys, paste: [] })).toBeUndefined();
    expect(
      macCompositionAction(
        event("Process", { ...composing, code: "Enter", shiftKey: true }),
        keys,
      ),
    ).toBe("newline");
    expect(
      macCompositionAction(event("ㅣ", { ...composing, code: "KeyL" }), keys),
    ).toBeUndefined();
    expect(
      ignoreShortcutMenu("terminal", paste, defaultShortcuts, "darwin"),
    ).toBe(true);
  });
  it("preserves existing edit bindings and removals when importing pre-editing backups", async () => {
    const doc = emptyDocument();
    const old = doc.settings.shortcuts as any;
    delete old.darwin.deleteToLineStart;
    delete old.win32.clearPrompt;
    old.darwin.copy = ["Meta+Backspace"];
    const backup = await decodePortable(
      JSON.stringify({
        format: "passport",
        version: 2,
        document: doc,
        profiles: [],
      }),
    );
    expect(backup.document.settings.shortcuts.darwin.deleteToLineStart).toEqual(
      [],
    );
    expect(backup.document.settings.shortcuts.darwin.copy).toEqual([
      "Meta+Backspace",
    ]);
    expect(backup.document.settings.shortcuts.win32.clearPrompt).toEqual([]);
    old.darwin.copy = [];
    expect(shortcutSettingsSchema.parse(old).darwin.deleteToLineStart).toEqual([
      "Meta+Backspace",
    ]);
    old.darwin.deleteToLineStart = [];
    expect(shortcutSettingsSchema.parse(old).darwin.deleteToLineStart).toEqual(
      [],
    );
  });
  it("adds newline to v1.2.1 OS maps without mutating or resetting custom bindings", async () => {
    const old = structuredClone(defaultShortcuts) as any;
    delete old.darwin.newline;
    delete old.win32.newline;
    old.darwin.copy = [];
    old.win32.paste = ["Ctrl+Y"];
    const before = structuredClone(old);
    const parsed = shortcutSettingsSchema.parse(old);
    expect(old).toEqual(before);
    expect(parsed.darwin.newline).toEqual(["Shift+Enter"]);
    expect(parsed.win32.newline).toEqual(["Shift+Enter"]);
    expect(parsed.darwin.copy).toEqual([]);
    expect(parsed.win32.paste).toEqual(["Ctrl+Y"]);
    parsed.darwin.newline = [];
    parsed.win32.newline = ["Ctrl+Enter"];
    expect(shortcutSettingsSchema.parse(parsed)).toEqual(parsed);
    const document = emptyDocument();
    document.settings.shortcuts = old;
    const backup = await decodePortable(
      JSON.stringify({
        format: "passport",
        version: 2,
        document,
        profiles: [],
      }),
    );
    expect(backup.document.settings.shortcuts.darwin.newline).toEqual([
      "Shift+Enter",
    ]);
    delete old.darwin.copy;
    expect(() => shortcutSettingsSchema.parse(old)).toThrow();
  });
  it("supports modified Enter and numpad Enter while protecting Enter and IME", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const settings = structuredClone(defaultShortcuts);
      for (const key of [
        "Shift+Enter",
        "Ctrl+Enter",
        "Alt+Enter",
        "Meta+Enter",
      ])
        expect(normalizeShortcut(key, platform)).toBe(key);
      const enter = event("Enter", { code: "NumpadEnter", shiftKey: true });
      expect(
        shortcutMatch(enter, settings[platform].newline, platform === "darwin"),
      ).toBe(true);
      expect(shortcutFromEvent({ ...enter, keyCode: 229 })).toBeUndefined();
      settings[platform].newline = [];
      expect(ignoreShortcutMenu("terminal", enter, settings, platform)).toBe(
        true,
      );
      expect(ignoreShortcutMenu("editing", enter, settings, platform)).toBe(
        false,
      );
      expect(managedTerminalKey(event("Enter"), platform)).toBe(false);
      settings[platform].newline = ["Ctrl+V"];
      expect(() => validateShortcuts(settings)).toThrow("중복");
    }
  });
  it("uses independent valid defaults and copies without terminal interrupt on Windows", () => {
    const settings = emptyDocument().settings.shortcuts;
    expect(() => validateShortcuts(settings)).not.toThrow();
    expect(settings.win32.copy).toEqual(["Ctrl+C"]);
    expect(settings.win32.interrupt).toEqual(["Ctrl+Shift+C"]);
    expect(settings.darwin.copy).toEqual(["Meta+C"]);
    for (const [platform, lane] of Object.entries(settings))
      for (const [action, keys] of Object.entries(lane)) {
        const unassigned =
          action === "clearPrompt" ||
          (action === "deleteToLineStart" && platform === "win32");
        expect(keys).toHaveLength(unassigned ? 0 : 1);
      }
    const key = event("c", { ctrlKey: true });
    expect(shortcutMatch(key, settings.win32.copy, false)).toBe(true);
    expect(shortcutMatch(key, settings.win32.interrupt, false)).toBe(false);
    expect(shortcutMatch(key, settings.darwin.interrupt, true)).toBe(true);
  });
  it("migrates legacy defaults, keeps custom and disabled keys, and resolves added defaults per OS", () => {
    const settings = shortcutSettingsSchema.parse({
      ...legacy,
      search: "Meta+Shift+N",
      copy: "",
      paste: "Ctrl+Shift+Y",
    });
    expect(settings.darwin.newWindow).toEqual([]);
    expect(settings.win32.newWindow).toEqual(["Ctrl+Shift+N"]);
    expect(settings.darwin.copy).toEqual([]);
    expect(settings.win32.copy).toEqual([]);
    expect(settings.win32.paste).toEqual(["Ctrl+Shift+Y"]);
    expect(settings.darwin.paste).toEqual(["Ctrl+Shift+Y"]);
    expect(shortcutSettingsSchema.parse(settings)).toEqual(settings);
    const defaults = shortcutSettingsSchema.parse(legacy);
    expect(defaults).toEqual(defaultShortcuts);
    const priority = shortcutSettingsSchema.parse({
      ...legacy,
      newTab: "Ctrl+Shift+C",
    });
    expect(priority.win32.newTab).toEqual(["Ctrl+Shift+C"]);
    expect(priority.win32.interrupt).toEqual([]);
  });
  it("validates within each OS and overlapping scope with actionable conflicts", () => {
    const settings = structuredClone(defaultShortcuts);
    settings.win32.fileSelectAll = ["Ctrl+C"]; // Files and terminal do not overlap.
    settings.darwin.newTab = ["Ctrl+Shift+C"];
    expect(() => validateShortcuts(settings)).not.toThrow();
    settings.win32.newTab = ["Ctrl+C"];
    expect(() => validateShortcuts(settings)).toThrow(
      /Windows.*복사.*새 탭.*중복/,
    );
    settings.win32.newTab = ["Ctrl+N", "Ctrl+n"];
    expect(() => validateShortcuts(settings)).toThrow("한 개");
  });
  it("keeps only the first stored binding in both lanes without mutating input", () => {
    const raw = structuredClone(defaultShortcuts);
    raw.darwin.newTab = ["Meta+y", "Meta+Shift+F"];
    raw.darwin.copy = [];
    raw.win32.paste = ["Ctrl+v", "Ctrl+Shift+V"];
    raw.win32.fileMenu = ["Shift+F10", "ContextMenu"];
    raw.win32.zoomIn = ["Ctrl+Equal", "Ctrl+Shift+Equal"];
    const before = structuredClone(raw);
    const result = shortcutSettingsSchema.parse(raw);
    expect(result.darwin.newTab).toEqual(["Meta+Y"]);
    expect(result.darwin.copy).toEqual([]);
    expect(result.win32.paste).toEqual(["Ctrl+V"]);
    expect(result.win32.fileMenu).toEqual(["Shift+F10"]);
    expect(result.win32.zoomIn).toEqual(["Ctrl+Equal"]);
    expect(shortcutSettingsSchema.parse(result)).toEqual(result);
    expect(raw).toEqual(before);
    expect(() => validateShortcuts(result)).not.toThrow();
  });
  it("records physical keys across layouts, modifiers, symbols and function keys", () => {
    expect(
      shortcutFromEvent(event("ㅊ", { code: "KeyC", ctrlKey: true })),
    ).toBe("Ctrl+C");
    expect(normalizeShortcut("Mod++", "darwin")).toBe("Meta+Equal");
    expect(
      shortcutMatch(
        event("+", { code: "Equal", ctrlKey: true, shiftKey: true }),
        ["Ctrl+Shift+Equal"],
        false,
      ),
    ).toBe(true);
    expect(shortcutMatch(event("F2"), ["F2"], false)).toBe(true);
    expect(shortcutMatch(event("Delete"), ["Delete"], false)).toBe(true);
    expect(
      shortcutMatch(
        event("c", { ctrlKey: true, isComposing: true }),
        ["Ctrl+C"],
        false,
      ),
    ).toBe(false);
    for (const key of [
      "A",
      "Shift+A",
      "Escape",
      "Tab",
      "Enter",
      "ArrowLeft",
      "Super+N",
      "Ctrl+",
    ])
      expect(() => normalizeShortcut(key, "darwin")).toThrow();
  });
  it("suppresses removed secondary defaults independently of editable defaults", () => {
    for (const platform of ["darwin", "win32"] as const) {
      const mac = platform === "darwin";
      const plus = event("+", {
        code: "Equal",
        ctrlKey: !mac,
        metaKey: mac,
        shiftKey: true,
      });
      expect(shortcutMatch(plus, defaultShortcuts[platform].zoomIn, mac)).toBe(
        false,
      );
      expect(managedTerminalKey(plus, platform)).toBe(true);
      for (const menu of [
        event("F10", { shiftKey: true }),
        event("ContextMenu"),
      ]) {
        expect(managedFileMenuKey(menu, platform)).toBe(true);
        const settings = structuredClone(defaultShortcuts);
        settings[platform].fileMenu = [];
        expect(ignoreShortcutMenu("files", menu, settings, platform)).toBe(
          true,
        );
        expect(ignoreShortcutMenu("editing", menu, settings, platform)).toBe(
          false,
        );
      }
    }
    const paste = event("v", { ctrlKey: true, shiftKey: true });
    expect(shortcutMatch(paste, defaultShortcuts.win32.paste, false)).toBe(
      false,
    );
    expect(managedTerminalKey(paste, "win32")).toBe(true);
  });
  it("preserves explicit removal and blocks old xterm control bindings", () => {
    const settings = structuredClone(defaultShortcuts);
    settings.win32.copy = [];
    settings.win32.paste = [];
    settings.win32.interrupt = [];
    settings.win32.eof = [];
    settings.win32.suspend = [];
    expect(shortcutSettingsSchema.parse(settings)).toEqual(settings);
    for (const key of ["c", "d", "z", "v"]) {
      expect(managedTerminalKey(event(key, { ctrlKey: true }), "win32")).toBe(
        true,
      );
      expect(
        shortcutMatch(
          event(key, { ctrlKey: true }),
          settings.win32.copy,
          false,
        ),
      ).toBe(false);
    }
    expect(managedTerminalKey(event("a", { ctrlKey: true }), "win32")).toBe(
      false,
    );
  });
  it("round-trips both lanes and removals through document and portable data", async () => {
    const document = emptyDocument();
    document.settings.shortcuts.win32.copy = [];
    document.settings.shortcuts.darwin.newTab = ["Meta+Y", "Meta+Shift+Y"];
    const expected = shortcutSettingsSchema.parse(document.settings.shortcuts);
    const decoded = await decodePortable(
      await encodePortable({
        format: "passport",
        version: 2,
        document,
        profiles: [],
      }),
    );
    expect(decoded.document.settings.shortcuts).toEqual(expected);
    expect(documentSchema.parse(document).settings.shortcuts).toEqual(expected);
    // An old, unencrypted backup must migrate at decoding, not only encoding.
    const oldBackup = await decodePortable(
      JSON.stringify({
        format: "passport",
        version: 2,
        document,
        profiles: [],
      }),
    );
    expect(oldBackup.document.settings.shortcuts).toEqual(expected);
    expect(document.settings.shortcuts.darwin.newTab).toHaveLength(2);
    const migrated = shortcutSettingsSchema.parse(migrateShortcuts(legacy));
    expect(migrateShortcuts(migrated)).toEqual(migrated);
  });
  it("routes native menu accelerators only for the active shortcut context", () => {
    const settings = structuredClone(defaultShortcuts);
    settings.darwin.copy = [];
    const copy = event("c", { metaKey: true });
    expect(ignoreShortcutMenu("terminal", copy, settings, "darwin")).toBe(true);
    expect(ignoreShortcutMenu("standard", copy, settings, "darwin")).toBe(
      false,
    );
    expect(
      ignoreShortcutMenu(
        "recording",
        event("q", { metaKey: true }),
        settings,
        "darwin",
      ),
    ).toBe(true);
    expect(
      ignoreShortcutMenu(
        "dialog",
        event("n", { metaKey: true }),
        settings,
        "darwin",
      ),
    ).toBe(false);
    expect(
      ignoreShortcutMenu(
        "editing",
        event("n", { metaKey: true }),
        settings,
        "darwin",
      ),
    ).toBe(false);
    settings.win32.fileSelectAll = [];
    expect(
      ignoreShortcutMenu(
        "files",
        event("a", { ctrlKey: true }),
        settings,
        "win32",
      ),
    ).toBe(true);
    expect(
      ignoreShortcutMenu(
        "terminal",
        event("q", { metaKey: true }),
        settings,
        "darwin",
      ),
    ).toBe(false);
  });
  it("passes Windows editing control keys to the terminal but keeps text field editing", () => {
    for (const key of ["a", "x", "y", "z"]) {
      const control = event(key, { ctrlKey: true });
      expect(
        ignoreShortcutMenu("terminal", control, defaultShortcuts, "win32"),
      ).toBe(true);
      expect(
        ignoreShortcutMenu("editing", control, defaultShortcuts, "win32"),
      ).toBe(false);
    }
    expect(
      ignoreShortcutMenu("terminal", event("F11"), defaultShortcuts, "win32"),
    ).toBe(false);
  });
  it("rejects partial lanes, malformed bindings and oversized key lists", () => {
    expect(shortcutSettingsSchema.safeParse({ win32: {} }).success).toBe(false);
    const settings = structuredClone(defaultShortcuts);
    settings.win32.newTab = ["Ctrl+NoSuchKey"];
    expect(shortcutSettingsSchema.safeParse(settings).success).toBe(false);
    settings.win32.newTab = Array(17).fill("Ctrl+N");
    expect(shortcutSettingsSchema.safeParse(settings).success).toBe(false);
  });
});
