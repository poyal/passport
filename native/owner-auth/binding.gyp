{
  "targets": [{
    "target_name": "passport_auth",
    "sources": ["binding.cc"],
    "defines": ["NAPI_VERSION=8"],
    "conditions": [
      ["OS=='win'", {
        "sources": ["windows.cc"],
        "libraries": ["windowsapp.lib", "user32.lib", "imm32.lib"],
        "msvs_settings": {"VCCLCompilerTool": {
          "ExceptionHandling": 1,
          "AdditionalOptions": ["/std:c++20", "/utf-8"]
        }}
      }],
      ["OS=='mac'", {
        "sources": ["darwin.mm"],
        "libraries": ["-framework Foundation", "-framework LocalAuthentication", "-framework AppKit", "-framework Carbon"],
        "xcode_settings": {
          "CLANG_ENABLE_OBJC_ARC": "YES",
          "MACOSX_DEPLOYMENT_TARGET": "14.0"
        }
      }]
    ]
  }]
}
