import { app } from "electron";
import { createRequire } from "node:module";
import path from "node:path";
import type { PlatformId, PlatformServices } from "../contracts";

type Verifier = {
  verify(handle: Buffer, reason: string): Promise<string>;
};

type WindowBinding = Verifier & {
  passwordInput(handle: Buffer, active: boolean): boolean;
  hiddenInput?(fd: number): boolean;
};

export function loadWindowBinding(id: PlatformId): WindowBinding {
  const root = app.isPackaged
    ? process.resourcesPath
    : path.join(app.getAppPath(), "resources");
  const filename = path.join(
    root,
    "terminal",
    "helper",
    id + "-" + process.arch,
    "passport_auth.node",
  );
  return createRequire(filename)(filename);
}

export function ownerAuthentication(
  id: PlatformId,
  setup: string,
  module: (platform: PlatformId) => Verifier = loadWindowBinding,
): PlatformServices["authenticateOwner"] {
  return async (win, reason) => {
    let result: string;
    try {
      result = await module(id).verify(win.getNativeWindowHandle(), reason);
    } catch {
      throw Error(
        "OS 인증 기능을 시작하지 못했습니다. Passport 설치 상태를 확인하세요.",
      );
    }
    if (result === "verified") return;
    if (result === "cancelled")
      throw Error("인증을 완료하지 않았습니다. 다시 시도하세요.");
    throw Error(setup);
  };
}
