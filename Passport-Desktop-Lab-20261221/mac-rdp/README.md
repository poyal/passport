# Mac RDP 독립 시험 코드 · 12차

**2026년 12월 26일 수정** · [26차 검사](../offline-24-26/index.html#host)에서 협상 직후 허용할 설정과 첫 화면 기한 검사를 추가했습니다. 입력 처리 중 닫기와 대기열 초과도 다시 확인합니다. 12차 측정은 수정 전 기록입니다. 현재 버전은 Windows에서 모의 설정 및 연결 직후 함수만 검증했습니다. Mac 실행 파일과 Windows 호스트의 재검증은 보류 중입니다.

Mac mini에서 Cocoa 창과 FreeRDP 3.35.0의 첫 화면 표시, 입력과 종료 처리를 시험했습니다. [결과 보고서](../diagnosis.html)와 [측정값](../diagnosis.json)을 함께 확인합니다. 제품 코드와 분리해 보관합니다.

- `session.c`와 `session.h`가 인증서 검증, 입력 허용 시점, 단일 연결과 종료를 처리합니다.
- `mac.m`은 Cocoa 창에 수신 이미지를 그리고 마우스와 키 이벤트를 전달합니다.
- `prepare-peer.py`는 폐기 가능한 예제 서버 소스에 루프백 바인딩, 입력·종료 횟수 기록과 화면 미수신·단절 조건을 추가합니다.
- `check.c`와 `verify.py`는 연결 실패와 취소 시 입력이 서버에 도달하지 않는지도 검사합니다.

## Mac에서 격리 시험 반복

Apple Silicon Mac의 새 일회용 작업 폴더에 이 디렉터리의 소스와 [FreeRDP 3.35.0](https://github.com/FreeRDP/FreeRDP/releases/tag/3.35.0)의 검증된 배포 소스를 준비합니다. 배포 소스는 `freerdp-3.35.0/`에 풉니다. 기존 설치본을 수정하지 않습니다. 시험 환경은 Apple Clang, Python 3, CMake 3.31, OpenSSL을 사용했습니다. 아래 명령은 새 작업 폴더에서만 실행합니다. 43989번 포트가 사용 중이면 기존 프로세스를 유지하고 중단합니다.

```bash
set -eu
umask 077
export L="$PWD"
unset RDP_TEST_VM LAB_DROP LAB_NO_SCREEN PYTHONOPTIMIZE
export OPENSSL_ROOT_DIR=/opt/homebrew/opt/openssl
export TMPDIR="$L/tmp" CLANG_MODULE_CACHE_PATH="$L/cache" PYTHONPYCACHEPREFIX="$L/python"
mkdir -p "$TMPDIR" "$L/cache" "$L/python" "$L/home" "$L/config"
export HOME="$L/home" CFFIXED_USER_HOME="$L/home" XDG_CONFIG_HOME="$L/config"
if /usr/sbin/lsof -nP -iTCP:43989 -sTCP:LISTEN; then exit 1; fi
python3 prepare-peer.py
cmake -S freerdp-3.35.0 -B out -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$L/deps" -DOPENSSL_ROOT_DIR=/opt/homebrew/opt/openssl \
    -DWITH_CLIENT=OFF -DWITH_CLIENT_COMMON=OFF -DWITH_SERVER=ON \
    -DWITH_SHADOW=OFF -DWITH_PROXY=OFF -DWITH_SAMPLE=ON \
    -DWITH_MANPAGES=OFF -DWITH_X11=OFF -DWITH_WAYLAND=OFF \
    -DWITH_SDL=OFF -DWITH_SDL3=OFF -DWITH_FFMPEG=OFF \
    -DWITH_DSP_FFMPEG=OFF -DWITH_SWSCALE=OFF -DWITH_VIDEO_FFMPEG=OFF \
    -DWITH_GFX_H264=OFF -DWITH_OPENH264=OFF -DWITH_CUPS=OFF \
    -DWITH_PULSE=OFF -DWITH_ALSA=OFF -DWITH_PCSC=OFF \
    -DWITH_LIBUSB=OFF -DWITH_KRB5=OFF -DWITH_JSONC=OFF \
    -DWITH_FUSE=OFF -DWITH_CHANNELS=ON -DWITH_CLIENT_CHANNELS=OFF \
    -DWITH_SERVER_CHANNELS=ON -DWITH_SERVER_INTERFACE=OFF -DWITH_DSP_EXPERIMENTAL=OFF \
    -DCHANNEL_URBDRC=OFF -DCHANNEL_URBDRC_CLIENT=OFF -DWITH_FAAC=OFF \
    -DWITH_FAAD2=OFF -DWITH_CAIRO=OFF -DWITH_WEBVIEW=OFF \
    -DWITH_AAD=OFF -DWITH_OPUS=OFF -DWITH_DSP_FDK_AAC=OFF \
    -DWITH_UNICODE_BUILTIN=ON -DWITH_FDK_AAC=OFF -DBUILD_TESTING=OFF \
    -DWITH_JPEG=OFF -DWITH_WINPR_TOOLS=OFF -DWITH_MACAUDIO=OFF \
    -DWITH_MAC=OFF -DWITH_OPENSSL=ON -DWITH_INTERNAL_MD4=OFF \
    -DWITH_DEBUG_ALL=OFF
cmake --build out --target install -j 6
cmake --build out --target sfreerdp-server -j 6
cp freerdp-3.35.0/server/Sample/test_icon.ppm .
for n in server other; do
    "$OPENSSL_ROOT_DIR/bin/openssl" req -new -newkey rsa:2048 -nodes -x509 -days 1 \
        -keyout "$n.key" -out "$n.crt" -subj '/CN=localhost' \
        -addext 'subjectAltName=DNS:localhost,IP:127.0.0.1'
done
bash build.sh
python3 verify.py
```

자동 시험에서 기본 `PassportLab`이 대상 미지정으로 종료 코드 27을 반환하는지 먼저 확인합니다. `check`와 `cocoa-check`는 127.0.0.1의 예제 서버에만 연결하며 테스트용 TLS 인증서를 대조합니다. Python의 검증 구문을 끄는 최적화 옵션은 사용하지 않습니다. 출력 12줄에서 정상 7건과 실패·취소 5건을 구분합니다. `elapsedMs`는 프로세스 실행 시간입니다.

`preview`는 사람이 직접 창에 입력하는 별도 시험용입니다. 자동 시험은 이 창을 띄우지 않습니다. 시험 후 `pids` 기록과 실행 경로로 프로세스 종료를 확인하고 포트가 닫혔는지 확인합니다. 결과를 대조한 후 시험에 쓴 일회용 작업 폴더와 인증서·개인 키를 정리합니다.

## 검증 한계

예제 서버에는 Windows 계정이나 NLA가 없습니다. 시험 빌드의 첫 화면 대기는 1.6초입니다. 외부 연결용 코드는 첫 화면 대기가 8초이며 명시적으로 지정된 주소와 인증서, NLA를 요구합니다. 실험용 계정 유형은 Microsoft 계정으로 한정했습니다. `RDP_TEST_VM`은 빌드 시 지정한 IPv4 주소만 비교하며 대상이 가상 머신인지 판별하지 않습니다. 12차에서는 이 값을 비웠습니다. 실제 Windows 로그인, 잠금, 환경별 성능과 호스트 장애 방지 효과는 이 시험 결과로 확인할 수 없습니다.
