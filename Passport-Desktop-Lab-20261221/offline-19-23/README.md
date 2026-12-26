# Passport 원격 데스크톱 19–23차

[결과 보고서](index.html) · [원자료](measurements.json) · [이전 시험](../offline-14-18/index.html)

2026년 12월 25~26일 Windows 로컬 시험입니다. 실제 대상 장비, SSH, RDP 서버, VNC 서버, 사용자 로그인, 운영 앱 실행 없이 진행했습니다. 공개된 라이브러리를 내려받아 시험했고 완료 후 임시 설치본과 브라우저 프로필을 제거했습니다. 이전 18차의 `contract.cjs` 재실행으로 해당 폴더의 `contract.json`도 다시 생성했습니다. 기존 기록과 동일한 8개 소스 위치, 10개 검사, 좌표 252개, 정상 인증 조회 1건을 확인했습니다.

## 경계와 판정

- **19차** · `guarded.ps1`은 기존 `../client-checks/DisplayProbe.cs`와 `Guard.cs`를 합친 소스 문자열을 돌려줍니다. 실행과 로그인 호출은 없습니다. `auth.ps1`은 연결·UI 코드를 제거한 이전판과 수정판을 컴파일해 비교합니다. 기존 `../client-checks/Fixture.ps1`의 양방향 프레임 검사도 수정판에 적용합니다. 가상 시계의 기한은 한 번의 연결에 대한 읽기 제한입니다. 운영체제 소켓의 실제 시간 제한·쓰기 지연은 평가하지 않았습니다. 4회 이내에 암호화된 크기 정보를 요구하는 것은 시험용 보수적 조건입니다. 정상 서버에서도 메타데이터가 없다면 중단할 수 있습니다.
- **20차** · `media.cjs`는 비공개 브라우저 프로필에 저장된 데이터 없이 오프라인으로 실행합니다. 측정은 최초 전체 디코딩, 디코더 재설정 후 키 프레임 복구, 30fps 재생을 나눕니다. 캔버스에 그린 뒤 한 픽셀의 표식을 확인합니다. PSNR, 입력 지연, GPU 하드웨어 여부는 이 수치에서 추정할 수 없습니다. `scheduledPayloadPeakBytes`는 프레임의 미디어 시각을 기준으로 합산한 구간 최대치입니다. `adaptive.cjs`는 이 집계값을 반복하거나 가상 표본을 재생합니다. 네트워크 송신량 제한 기능은 없습니다.
- **표시 계약** · `display.ps1`과 `headers.cmake`가 공식 소스의 WinPR·FreeRDP 템플릿으로 공개 헤더에 필요한 최소 설정을 만들고 MSVC 경고 수준 4로 `display.cpp`를 컴파일합니다. 실제 `DispClientContext` 및 `DISPLAY_CONTROL_MONITOR_LAYOUT` 자료형, 모의 콜백, 단일 화면 조건입니다. FreeRDP 본체를 링크하거나 RDP 세션을 열지 않습니다. 디스플레이 변경 시 입력 차단은 어댑터의 확인 상태와 탭의 표시 완료 상태가 모두 만족될 때 해제해야 합니다. 두 검사는 여기서 개별 실행했습니다.
- **21차** · `broker.cjs`와 `check.cjs`는 실제 Node 버퍼를 쓰는 단일 프로세스의 상태 모델입니다. 워커 장애는 모의 이벤트입니다. 8초 첫 화면·표시 기한, 12초 일시 중단, 표시 버퍼 총량 192MiB와 그룹당 4개는 시험안입니다. 4K 탭당 버퍼 두 장이 약 63.28MiB이므로 12개 동시 4K를 보장하지 않습니다. 숨긴 탭의 화면을 비우고 다시 보일 때 새 완성 화면을 기다립니다. 메모리 집계에서 디코더·표시 장치·원본·런타임과 해제 후 GC 대기 중인 메모리는 제외합니다. 실제 OS에 키 해제 신호가 도달하는지는 별도 검증 대상입니다.
- **22차** · 신뢰, 로그인, 양방향 암호화 결과를 검증된 상위 계층이 전달한다고 가정합니다. 합성 식별자와 가상의 창 객체를 사용합니다. 실제 IPC 송신자, OS 키체인, 비밀번호 보관, 인증서 검증을 대체하지 않습니다. 백업은 별도 버전과 목적지 주소·프로토콜·포트만 포함하며 민감할 수 있는 대상 주소를 진단에 포함하지 않습니다. 조회 전 호스트·호출 경로 검증, 권한 철회와 신뢰 변경 시 세션 종료를 확인합니다. 제품에서는 `App.tsx`, `Hosts.tsx`, `main/index.ts`, `main/files.ts`, `main/remote/workspace.ts`, `shared/model.ts`, `shared/advanced.ts`의 분기와 기존 호스트 회귀를 함께 점검해야 합니다.
- **23차** · `vnc.cjs`는 noVNC 공식 npm 모듈을 브라우저가 가로챈 가상 주소에서만 불러옵니다. 소켓 없이 RFB 3.8 바이트를 메모리로 주고받습니다. 일반 화면 시험과 Apple 인증 방식 제안을 별도 세션으로 나눕니다. 무인증 가상 화면은 제품 정책상 허용하지 않습니다. Apple 30 선택 시에도 인증값을 입력하지 않습니다.

## 재현 방법

Windows PowerShell 7, Node 26, 기존 Passport의 Playwright, Edge, VS 2022 Build Tools 14.44.35207, Windows SDK 10.0.26100.0, VS 내장 CMake를 사용했습니다. `verify.ps1`은 새 PowerShell 프로세스에서 실행합니다. 기존 코드를 바꾸거나 외부 호스트에 접속하는 동작은 없습니다.

1. 빈 임시 작업 폴더에 [FreeRDP 3.35.0](https://pub.freerdp.com/releases/freerdp-3.35.0.tar.xz)을 `freerdp-3.35.0.tar.xz`, [noVNC 1.7.0](https://registry.npmjs.org/@novnc/novnc/-/novnc-1.7.0.tgz)을 `novnc.tgz`로 준비합니다. 공식 FreeRDP SHA-256과 npm 배포 무결성 값 SHA-512를 코드에서 대조합니다. 보관한 `measurements.json`에도 각 압축본의 SHA-256이 있습니다.
2. 이 폴더에서 아래 명령을 실행합니다. 예시의 마지막 인수에는 전용 임시 폴더의 실제 경로를 사용합니다. 기존 결과를 자동으로 덮어쓰지 않습니다. 준비한 폴더에 직접 생성한 추출 결과, 헤더, 실행 파일, 임시 프로필과 `media.json`이 생깁니다. `-Replay`는 같은 실행에서 얻은 `media.json`이 있을 때 브라우저 측정만 재사용합니다.
3. 실행 종료 후 결과를 별도로 보관하고, 해당 작업이 생성한 임시 폴더와 프로세스를 대조하여 정리합니다. `node media.cjs --report-only`는 전용 TEMP 경로에 noVNC가 추출된 상태에서 보고서 링크·화면 폭과 noVNC를 재검사합니다.

```powershell
pwsh -NoProfile -File ./verify.ps1 -Scratch <전용_임시_폴더>
```

## 제품 편입 전 순서

1. [Mac 화면 공유](https://support.apple.com/guide/mac-help/turn-mac-screen-sharing-on-or-off-mh11848/mac)와 [원격 관리](https://support.apple.com/guide/remote-desktop/set-access-privileges-apdfab787da/mac)의 실제 허용 모드, 계정 유형, 관찰·제어 권한부터 읽습니다. 이전과 같은 계정 거절은 화면 협상과 별개로 분류합니다. 사용자 입회하에 한 번만 시도하고 실패 시 새 시도를 보류합니다.
2. 이전 Windows Pro 시스템 중지와 관련해 [기존 덤프 분석](../diagnosis.html)과 호스트 상태를 비교합니다. 재부팅 위험과 범위가 확인되기 전에는 연결하지 않습니다. 드라이버나 시스템 그래픽 설정을 자동 변경하지 않습니다.
3. 기존 `mac-rdp/session.c`는 고정 폭·높이·입력 좌표, 소프트웨어 GDI와 GFX 비활성화 조건이 있습니다. FreeRDP의 `client/common/cmdline.c`와 `libfreerdp/codec/h264.c`를 기준으로 디스플레이 채널 등록과 GFX 협상, 실제 사용 중인 디코더를 각각 확인해야 합니다. SmartSizing과 동적 해상도는 동시에 켜지 않습니다. Media Foundation과 VideoToolbox는 빌드 후보입니다. 하드웨어 가속 여부는 양쪽 실행 로그와 사용량으로 판정합니다.
4. Windows x64와 macOS arm64에서 최소 클라이언트 구성을 별도 빌드하고 구성별 필수 DLL·dylib, 하위 라이선스, 고지 및 수정 소스 제공 범위를 기록합니다. 네이티브 실행 파일은 ASAR 밖에서 서명하고, 앱과 버전 일치·업데이트 실패 시 복구·정상 제거를 확인합니다. 설치본의 실제 크기 증분은 같은 기준 빌드와 비교합니다. 기본 후보는 [FreeRDP](https://github.com/FreeRDP/FreeRDP)와 [noVNC](https://github.com/novnc/noVNC)입니다. [noVNC-ARD](https://github.com/peetinc/noVNC-ARD/blob/d699293635083c9e0c30c8f9480993865653772a/ard/ard-patch.js#L2125-L2199)는 호환성 참고 대상입니다. [LibVNCClient](https://github.com/LibVNC/libvncserver#licensing)는 배포 조건을 따로 검토해야 합니다.
5. 지원되는 조합별로 첫 화면, 사용자가 확인한 키와 클릭, 잠금·복구, 절전, 장시간 부하와 외부 네트워크를 검증합니다. 계정·장치 전달, 파일·클립보드 공유, 자동 재인증은 이 단계에서 사용하지 않습니다.
