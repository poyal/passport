const { app, safeStorage } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { Group } = require("./group.cjs");
const dir = process.env.PASSPORT_DATA_DIR;
assert(
  process.platform === "darwin" &&
    path.dirname(dir).startsWith(path.join(__dirname, "keychain-trial-")),
);
assert(!app.commandLine.hasSwitch("use-mock-keychain"));
app.setName("Passport-dev");
app.setPath("userData", dir);
app.dock.hide();
app
  .whenReady()
  .then(() => {
    const g = new Group(
      path.join(dir, "remote-device.bin"),
      safeStorage,
      () => {},
      () => {},
    );
    let denied = false;
    try {
      g.join(fs.readFileSync(0, "utf8"), "Keychain trial");
    } catch (error) {
      if (!String(error).includes("OS 보안 저장소를 잠금 해제하세요"))
        throw error;
      denied = true;
    }
    const registered = g.snapshot().registered;
    g.stop();
    console.log(
      JSON.stringify({
        native: true,
        denied,
        registered,
        available: safeStorage.isEncryptionAvailable(),
      }),
    );
    app.quit();
  })
  .catch((error) => {
    console.error(error.message);
    app.exit(1);
  });
