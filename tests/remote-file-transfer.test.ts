import { expect, it, vi } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ViewerFolder } from "../src/main/remote/viewer-folder";
import { OrbitFiles } from "../src/renderer/remote/file-transfer";
import type { TransferJob } from "../src/shared/model";

it("limits the viewer to the picked directory and rejects stale grants, links and destructive actions", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "viewer-folder-"));
  try {
    const picked = path.join(tmp, "chosen"),
      outside = path.join(tmp, "chosen-more");
    await fs.mkdir(picked);
    await fs.mkdir(outside);
    const grant = await ViewerFolder.open(picked);
    const { id, initialPath: root } = grant.endpoint;
    expect(id).toMatch(/^here:/);
    const fresh = await ViewerFolder.open(picked);
    await expect(fresh.list(id, root, false)).rejects.toThrow();
    await expect(grant.list(id, path.dirname(root), false)).rejects.toThrow();
    await expect(grant.list(id, outside, false)).rejects.toThrow();
    await expect(
      grant.create(id, root, "../escape", "mkdir"),
    ).rejects.toThrow();
    await expect(
      grant.create(id, root, "a.txt:stream", "touch"),
    ).rejects.toThrow();
    await grant.create(id, root, "하위", "mkdir");
    const dir = path.join(root, "하위");
    await grant.create(id, dir, "note", "touch");
    await fs.writeFile(path.join(dir, "note"), "keep");
    await expect(grant.create(id, dir, "note", "touch")).rejects.toThrow();
    await expect(grant.create(id, dir, "note", "delete")).rejects.toThrow();
    expect(await fs.readFile(await grant.file(id, dir, "note"), "utf8")).toBe(
      "keep",
    );
    const link = path.join(root, "shortcut");
    await fs.symlink(
      outside,
      link,
      process.platform === "win32" ? "junction" : "dir",
    );
    try {
      expect((await grant.list(id, root, true)).entries).toContainEqual(
        expect.objectContaining({ name: "shortcut", kind: "link" }),
      );
      await expect(grant.list(id, link, false)).rejects.toThrow();
      await expect(grant.create(id, link, "escape", "touch")).rejects.toThrow();
      expect(await fs.readdir(outside)).toEqual([]);
    } finally {
      await fs.unlink(link);
    }
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

it("does not expose the viewing path, follows no links and never sends local paths as server jobs", async () => {
  const root = "/private/내 폴더",
    device = "here:viewer";
  const peer = vi.fn(async (kind: string, input: any) => {
    if (kind === "files.connect")
      return {
        id: input.hostId ?? "pc",
        protocol: input.hostId ? "sftp" : "local",
      };
    if (kind === "files.list")
      return { entries: [{ name: "한글.txt", kind: "file" }] };
    if (kind === "file.start") return { token: "peer" };
    if (kind === "file.part") return { offset: 2 };
    if (
      kind === "file.end" ||
      kind === "files.close" ||
      kind === "transfer.add"
    )
      return;
    throw Error("unexpected peer request");
  });
  const local = vi.fn(async (kind: string) => {
    if (kind === "folder.pick") return { id: device, protocol: "local" };
    if (kind === "folder.list")
      return {
        entries: [
          { name: "a", path: root + "/a", kind: "file" },
          { name: "link", path: root + "/link", kind: "link" },
          {
            name: "한글.txt".normalize("NFD"),
            path: root + "/한글.txt".normalize("NFD"),
            kind: "file",
          },
        ],
      };
    if (kind === "file.start") return { token: "local", size: 2 };
    if (kind === "file.part") return { offset: 2, data: "YWI=" };
    if (kind === "file.end" || kind === "folder.close") return;
    throw Error("unexpected local request");
  });
  let jobs: TransferJob[] = [];
  const files = new OrbitFiles({ local, peer }, (next) => {
    jobs = next;
  });
  await files.connect("here");
  await files.connect("local");
  await files.connect("server");
  const input = {
    source: device,
    destination: "pc",
    base: root,
    paths: [root + "/a", root + "/link"],
    target: "C:\\Dest",
    conflict: "skip" as const,
  };
  await expect(
    files.add({ ...input, destination: "server" }),
  ).rejects.toThrow();
  await expect(
    files.add({ ...input, conflict: "overwrite" }),
  ).rejects.toThrow();
  await files.add(input);
  await vi.waitFor(() =>
    expect(jobs[0]).toMatchObject({
      state: "completed",
      files: 1,
      bytes: 2,
      skipped: 1,
    }),
  );
  expect(JSON.stringify(peer.mock.calls)).not.toContain(root);
  expect(
    peer.mock.calls.filter(([kind]) => kind === "transfer.add"),
  ).toHaveLength(0);
  expect(
    peer.mock.calls.filter(([kind]) => kind === "file.start"),
  ).toHaveLength(1);
  const decomposed = "한글.txt".normalize("NFD");
  await files.add({
    ...input,
    paths: [root + "/" + decomposed],
    conflict: "rename",
  });
  await vi.waitFor(() =>
    expect(jobs[1]).toMatchObject({ state: "completed", files: 1 }),
  );
  expect(peer).toHaveBeenCalledWith(
    "file.start",
    expect.objectContaining({
      name: "한글 (1).txt".normalize("NFD"),
      write: true,
    }),
  );
  const server = {
    source: "server",
    destination: "pc",
    paths: ["/work/a"],
    target: input.target,
    conflict: "skip" as const,
  };
  await files.add({ ...server, base: "/work" });
  expect(peer).toHaveBeenCalledWith("transfer.add", server);
  files.dispose();
  await expect(files.add(input)).rejects.toThrow();
});
