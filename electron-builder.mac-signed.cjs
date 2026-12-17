const base = require("./package.json").build;
const { appId, macSigning } = require("./scripts/mac-signing.mjs");

// Keep a fixed signer across updates. Never inherit the preview's ad-hoc identity.
if (base.appId !== appId || macSigning(process.env).mode !== "developer-id")
  throw new Error("Expected the Passport Developer ID signing configuration");
const certificate = process.env.CSC_NAME.trim();
const output = process.env.PASSPORT_MAC_RELEASE_OUTPUT;

module.exports = {
  ...base,
  extends: null,
  ...(output && {
    electronDist: "node_modules/electron/dist",
    directories: { ...base.directories, output },
  }),
  forceCodeSigning: true,
  dmg: { ...base.dmg, sign: true },
  mac: {
    ...base.mac,
    type: "distribution",
    hardenedRuntime: true,
    notarize: true,
    // electron-builder adds the certificate type itself.
    identity: certificate.replace(/^Developer ID Application: /, ""),
  },
};
