#!/bin/bash
# Run inside the disposable lab folder containing deps, built from FreeRDP 3.35.
set -eu
cd "$(dirname "$0")"
L="$PWD"
ssl="${OPENSSL_ROOT_DIR:-/opt/homebrew/opt/openssl}"
flags=(-std=c11 -D_DARWIN_C_SOURCE -Wno-deprecated-declarations -O2 -I deps/include/freerdp3 -I deps/include/winpr3 -I "$ssl/include")
libs=(-L deps/lib -lfreerdp3 -lwinpr3 -L"$ssl/lib" -lcrypto -Wl,-rpath,"$L/deps/lib")
profile=(-DRDP_UNCONFIGURED)
if [[ -n "${RDP_TEST_VM:-}" ]]; then
    [[ "$RDP_TEST_VM" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
    profile=(-DRDP_TEST_VM="\"$RDP_TEST_VM\"")
fi
clang "${flags[@]}" "${profile[@]}" -c session.c -o session.o
clang -fobjc-arc -Wno-deprecated-declarations -O2 -framework Cocoa -framework CoreGraphics mac.m session.o "${libs[@]}" -o PassportLab
clang "${flags[@]}" -DLOOPBACK_TEST session.c check.c "${libs[@]}" -o check
clang "${flags[@]}" -DLOOPBACK_TEST -c session.c -o loop.o
clang -fobjc-arc -Wno-deprecated-declarations -O2 -DLOOPBACK_TEST -framework Cocoa -framework CoreGraphics mac.m loop.o "${libs[@]}" -o cocoa-check
clang -fobjc-arc -Wno-deprecated-declarations -O2 -DLOOPBACK_TEST -DLAB_PREVIEW -framework Cocoa -framework CoreGraphics mac.m loop.o "${libs[@]}" -o preview
codesign --sign - --force PassportLab
codesign --verify PassportLab
