import fs from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import {
  pasteBytes,
  pasteTextLimit,
  pasteSizeMessage,
} from "../shared/terminal-input";
import type { ShellId } from "../shared/terminal-config";
import {
  pasteImageLimit,
  quotePastePaths,
  sshPasteMessage,
  type TerminalClipboard,
} from "../shared/paste";
import {
  clipboardBlob,
  readClipboardFiles,
  type ClipboardEntry,
} from "./clipboard-files";

export async function savePasteImage(
  bytes: Buffer,
  options: {
    userData: string;
    shell: ShellId;
    toPNG: (bytes: Buffer) => Buffer;
    protect?: (file: string) => Promise<void>;
    check: () => void;
  },
  commit?: (text: string) => Promise<unknown>,
) {
  options.check();
  const png = options.toPNG(bytes);
  if (!png.length || png.length > pasteImageLimit)
    throw new Error("이미지를 PNG로 변환할 수 없거나 20 MiB를 초과했습니다.");
  const directory = path.join(options.userData, "paste-images");
  const file = path.join(directory, `${randomUUID()}.png`);
  const text = quotePastePaths([file], options.shell);
  await fs.mkdir(directory, { recursive: true, mode: 0o700 });
  options.check();
  const handle = await fs.open(file, "wx", 0o600);
  try {
    try {
      await handle.writeFile(png);
    } finally {
      await handle.close();
    }
    options.check();
    if (options.protect) {
      await options.protect(file);
      options.check();
    }
    await commit?.(text);
    return { kind: "image" as const, path: file, text };
  } catch (error) {
    await fs.unlink(file).catch(() => {});
    throw error;
  }
}

export async function prepareTerminalClipboard(options: {
  read: () => Promise<ClipboardEntry[]>;
  readNativeFiles?: () => Promise<string[]>;
  toPNG: (bytes: Buffer) => Buffer;
  userData: string;
  platform: string;
  shell?: ShellId;
  check: () => void;
}): Promise<TerminalClipboard> {
  options.check();
  const items = await options.read();
  const nativeFiles = await options.readNativeFiles?.();
  const files = nativeFiles?.length
    ? nativeFiles
    : await readClipboardFiles(items, options.platform);
  options.check();
  const requireLocal = () => {
    if (!options.shell) throw new Error(sshPasteMessage);
    return options.shell;
  };
  if (files?.length)
    return {
      kind: "files",
      paths: files,
      text: quotePastePaths(files, requireLocal()),
    };
  const image =
    items
      .flatMap((item) => item.types.map((type) => ({ item, type })))
      .find(({ type }) => type === "image/png") ??
    items
      .flatMap((item) => item.types.map((type) => ({ item, type })))
      .find(({ type }) => type.startsWith("image/"));
  if (image) {
    const shell = requireLocal();
    const bytes = Buffer.from(
      await (
        await clipboardBlob(image.item, image.type, pasteImageLimit)
      ).arrayBuffer(),
    );
    return savePasteImage(bytes, { ...options, shell });
  }
  const parts: string[] = [];
  let bytes = 0;
  for (const item of items) {
    if (item.types.includes("text/plain")) {
      const blob = await clipboardBlob(item, "text/plain", Infinity);
      if (blob.size > pasteTextLimit - bytes) throw new Error(pasteSizeMessage);
      const text = await blob.text();
      bytes += pasteBytes(text);
      parts.push(text);
      bytes++; // separator before the next item
    }
  }
  const text = parts.join("\n");
  pasteBytes(text);
  options.check();
  return text ? { kind: "text", text } : { kind: "empty" };
}
