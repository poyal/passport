import { expect, it, vi } from "vitest";
import { OrbitAuthorization } from "../src/main/remote/owner-auth";
import { ownerAuthentication } from "../src/main/platform/shared/owner-auth";

const current = () => true;
const peer = { device: "mini", remember: true };

it("never shares a remembered check with another peer, registration, or administrative action", async () => {
  const auth = new OrbitAuthorization(),
    prompt = vi.fn(async () => {});
  auth.sync("account-a", current);
  const connect = (id: string, remember = false) =>
    auth.authorize({ device: id, remember }, current, prompt);
  await connect("mini");
  await connect("mini");
  expect(prompt).toHaveBeenCalledTimes(2);
  await connect("mini", true);
  await connect("mini");
  await connect("air");
  await auth.authorize(undefined, current, prompt);
  expect(prompt).toHaveBeenCalledTimes(5);
  expect(auth.remembered).toEqual(["mini"]);
  auth.sync("account-a", (id) => id !== "mini");
  expect(auth.remembered).toEqual([]);
  await connect("mini", true);
  auth.sync("account-b", current);
  expect(auth.remembered).toEqual([]);
  await connect("mini", true);
  auth.revoke("mini");
  await connect("mini");
  expect(prompt).toHaveBeenCalledTimes(8);
});

it("rejects stale approvals and duplicate prompts, including a lock followed by an immediate unlock", async () => {
  const auth = new OrbitAuthorization();
  let release!: () => void;
  const waiting = new Promise<void>((resolve) => {
    release = resolve;
  });
  const active = auth.authorize(peer, current, () => waiting);
  await expect(auth.authorize(peer, current, async () => {})).rejects.toThrow(
    "진행 중",
  );
  auth.clear();
  release();
  await expect(active).rejects.toThrow("중단");
  expect(auth.remembered).toEqual([]);
  let valid = true;
  await expect(
    auth.authorize(
      peer,
      () => valid,
      async () => {
        valid = false;
      },
    ),
  ).rejects.toThrow("중단");
  await expect(
    auth.authorize(peer, current, async () => {
      throw Error("cancelled");
    }),
  ).rejects.toThrow("cancelled");
  expect(auth.remembered).toEqual([]);
  await auth.authorize(peer, current, async () => {});
  await expect(
    auth.authorize(
      peer,
      () => false,
      async () => {},
    ),
  ).rejects.toThrow("중단");
  auth.clear();
  expect(auth.remembered).toEqual([]);
});

it.each(["win32", "darwin"] as const)(
  "accepts only explicit OS verification on %s",
  async (id) => {
    const handle = Buffer.alloc(8),
      win = { getNativeWindowHandle: () => handle };
    const verify = vi.fn().mockResolvedValue("verified");
    const check = ownerAuthentication(id, "setup", () => ({ verify }));
    await check(win, "connect");
    expect(verify).toHaveBeenCalledWith(handle, "connect");
    for (const result of [
      "unavailable",
      false,
      undefined,
      "error",
      "cancelled",
    ]) {
      verify.mockResolvedValueOnce(result);
      await expect(check(win, "connect")).rejects.toThrow(
        result === "cancelled" ? /인증/ : /setup/,
      );
    }
    verify.mockRejectedValueOnce(new Error("native failure"));
    await expect(check(win, "connect")).rejects.toThrow(/설치 상태/);
  },
);
