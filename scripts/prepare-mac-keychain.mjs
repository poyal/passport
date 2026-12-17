// Playwright evaluates this function inside the packaged application's main process.
export function verifyEncryption({ app, safeStorage }) {
  if (app?.commandLine.hasSwitch("use-mock-keychain"))
    throw new Error("A mock Keychain cannot verify this release");
  if (!safeStorage.isEncryptionAvailable())
    throw new Error("macOS Keychain encryption is unavailable");
  const probe = "Passport release Keychain preparation";
  const encrypted = safeStorage.encryptString(probe);
  if (safeStorage.decryptString(encrypted) !== probe)
    throw new Error("macOS Keychain encryption round trip failed");
  return true;
}

export async function prepareMacKeychain(application) {
  let timer;
  console.log(
    "macOS Keychain preparation: approve this candidate in the OS dialog if prompted.",
  );
  try {
    await Promise.race([
      application.evaluate(verifyEncryption),
      new Promise((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new Error("macOS Keychain approval timed out after 180 seconds"),
            ),
          180000,
        );
      }),
    ]);
    console.log(
      JSON.stringify({ macKeychain: "ready", encryptionRoundTrip: "passed" }),
    );
  } finally {
    clearTimeout(timer);
  }
}
