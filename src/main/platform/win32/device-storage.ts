import { safeStorage } from "electron";
import { stat } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

// On a brand-new Windows profile Electron can encrypt before Chromium has
// persisted Local State. Don't register a device with a key that a crash
// could strand. Probe only on explicit enrollment, never on app startup.
export async function waitForWindowsDeviceStorage(directory: string) {
  if (!safeStorage.isEncryptionAvailable())
    throw Error("OS 보안 저장소를 확인하세요.");
  safeStorage.encryptString("Passport");
  const metadata = path.join(directory, "Local State");
  const deadline = Date.now() + 15000;
  do {
    const file = await stat(metadata).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== "ENOENT") throw e;
      return null;
    });
    if (file?.isFile() && file.size > 0) return;
    await delay(100);
  } while (Date.now() < deadline);
  throw Error(
    "Windows 보안 저장소 초기화가 끝나지 않았습니다. 잠시 후 다시 가입하세요.",
  );
}
