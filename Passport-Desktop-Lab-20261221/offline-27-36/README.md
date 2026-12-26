# Passport 원격 데스크톱 27~36차 격리 검증

[결과 보고서](index.html) · [이전 보고서](../offline-24-26/index.html) · [15분 요약](summary.json)

2026년 12월 26일 한국 시간에 Windows에서 수행했습니다. 사용자가 준비한 원격 서비스를 이용하는 클라이언트 구상입니다. Passport 본체와 서버 코드를 건드리지 않았고 실제 계정, 수신 서버, 원격 장비를 사용하지 않았습니다. 시험 코드에는 가상 호스트와 합성 화면만 사용합니다. 아래 번호는 이번 10가지 검증에 붙인 번호입니다.

## 시험 내용과 근거

1. **27차 · Apple 33 화면 수신** — [desktop.ps1](desktop.ps1)이 [이전 검사 코드](../offline-19-23/guarded.ps1)와 [메모리 서버](../offline-24-26/FakeApple.cs)를 조립합니다. [서버 데이터](FixtureFrames.cs)와 [시나리오](FullSuite.cs)에서 합성 계정만 씁니다. TCP와 로그인 창 진입점은 컴파일 전에 제외합니다. [수신기](Framebuffer.cs)는 암호화 레코드 번호를 계속 증가시키되 응답마다 96 + ⌈전체 RGBA 바이트 / 32,768⌉개로 제한합니다. 1회에 최대 128개 Raw 사각형, 블록당 256 KiB로 처리합니다. 전체 갱신에는 빈 곳이나 중첩이 없어야 합니다. 실제 서버가 다른 인코딩이나 더 작은 레코드 조각을 쓰는 경우는 별도 확인이 필요합니다.
2. **28차 · 표시 비용** — [표시 시험](screen.cjs)에서 원본 모듈과 압축을 풀어 얻은 모듈을 각각 검사했습니다. 해상도마다 전체 화면 2회와 256×128 영역 16회를 전송합니다. 전체 갱신은 행 단위 디코더와 사각형 복사를 번갈아 8회씩 측정합니다. 표시 후 한 픽셀을 읽는 구간까지 시간을 재고 전체 픽셀 비교는 따로 합니다. 비교 횟수에는 같은 프레임 재검사도 들어갑니다. [원본 결과](screen.json) · [묶음 결과](installed.json)
3. **29차 · 4K 동시 디코딩** — [parallel.cjs](parallel.cjs)에서 독립된 H.264 영상 2개를 사용합니다. 워커 수를 1, 2, 2, 1 순으로 바꿨습니다. [오프라인 브라우저](browser.cjs)는 그래픽 가속과 외부 요청을 차단하고 합성 데이터만 제공합니다. 짧은 최대 처리량 측정이며 실제 서버의 하드웨어 인코딩은 확인할 수 없습니다. [측정값](parallel.json)
4. **30차 · 회선 모형** — [network.cjs](network.cjs)에서 5·15·50 Mbps, 왕복 10·95·250 ms, 손실 0·0.5·2·5%, 고정 시드 3개를 조합했습니다. 최대 1,200바이트 단위로 전송하고, 손실 시 한 번 재전송에 성공한다고 가정합니다. 전송 완료 시각 기준 10·100·1,000 ms 이동 구간에서 예산을 한 조각보다 많이 넘으면 실패합니다. 실제 TCP·UDP 혼잡 제어, 무선 간섭, 헤더 비용은 모델에 없습니다.
5. **31차 · 정지 후 원본 복원** — 4K 화면에서 512×256만 2초간 60회 바뀝니다. 기준은 60개 변경분을 전부 전송하고 정지 100 ms 뒤 전체 화면을 다시 보냅니다. 개선안은 전송 대기 중 최신 변경분만 유지하고 마지막으로 바뀐 영역을 독립적으로 갱신합니다. 전송 순서와 예산은 유지합니다. 미리보기는 서버가 가로·세로 1/4 크기를 보낼 수 있는 경우만 가정했습니다. 세 정책 모두 최종 4K 버퍼를 바이트 단위로 비교합니다. [초기 요약](network-before.json)은 마지막 요청도 응답을 기다린 경우입니다. [수정 후 전체 결과](network.json)는 마지막 요청을 한 번 앞당긴 경우입니다. 시간은 화면 정지부터 복원까지이며 키 입력 지연은 측정하지 않았습니다.
6. **32차 · 입력** — [input.cjs](input.cjs)는 포커스나 탭이 바뀔 때 조합 중인 글자와 눌린 키를 정리합니다. [controls.cjs](controls.cjs)에서 한글 확정·중복·취소, 이모지, 단축키, 드래그 이탈, 휠 누적과 이전 화면의 입력 거절을 확인했습니다. 실제 시스템 단축키, OS 입력기와 전송 패킷은 별도 검증이 필요합니다.
7. **33차 · 좌표** — 화면 3개의 전체 보기 및 개별 보기 등 4가지 배치에 100~250% 배율 6가지를 적용했습니다. 음수 좌표, 빈 영역, 경계, 화면 밖, 중첩을 검사합니다. [입력·좌표 결과](controls.json)
8. **34차 · 장애 후 재시도와 기록** — [persist.cjs](persist.cjs)가 [탭 관리 모델](../offline-19-23/broker.cjs)을 확장합니다. 단일 메인 프로세스에서 일회성 RDP 진단을 허용하기 전에 주소·대상 식별자별 해시를 기록하고 다시 읽습니다. 성공한 진단도 새 프로세스에서는 보류 상태입니다. 저장에 실패하면 진단권을 내주지 않습니다. [privacy.cjs](privacy.cjs)는 별도 프로세스에서 재시작을 모사하고 진단 기록과 보류 파일에서 합성 표식을 찾습니다. 해시는 익명성이나 파일의 위변조 방지를 보장하지 않습니다. 운영용 저장소, 동시 쓰기, 차단 해제 절차는 포함하지 않습니다. [측정값](privacy.json)
9. **35차 · 연속 실행** — [soak.cjs](soak.cjs)는 프로세스 3개에 각각 주 화면 1개와 작은 화면 3개를 둡니다. 실제 메모리를 복사·검사하며 주 화면 목표는 4K 15 FPS 한 개와 FHD 12 FPS 두 개입니다. [원시 결과](soak.json)의 15초 간격 표본에서 앞쪽 5~12번째와 마지막 8개 표본의 중앙값을 비교합니다. [summary.cjs](summary.cjs)는 다른 시험의 불변 조건도 확인합니다. 이 시험에는 네트워크·영상 코덱·Passport 창이 없습니다. 첫 측정은 다른 시험과 일부 겹쳤습니다.
10. **36차 · Windows x64 패키지** — [의존성](deps.ps1), [빌드](native.ps1), [묶음 생성](package.ps1), [로딩 검사](smoke.ps1) 순으로 진행합니다. 서버를 빌드하지 않습니다. ZIP을 새 폴더에 풀고 [파일 명세](bundle.json)의 크기와 해시, 외부 DLL 의존성, FreeRDP 버전 함수와 noVNC 표시 모듈을 확인했습니다. 외부 VC 런타임, 완성된 클라이언트, 설치·서명·업데이트와 macOS 바이너리는 크기에 들어가지 않습니다. [FreeRDP 빌드 참고](https://github.com/FreeRDP/FreeRDP/wiki/Compilation) · [noVNC 라이선스](https://github.com/novnc/noVNC/blob/master/LICENSE.txt)

## 재현 환경

[새 폴더 재검사](recheck.json)는 다섯 파일만 준비한 폴더에서 아래 절차를 실행한 결과입니다. 연속 시험만 5초로 줄여 실행했고 본 측정은 900초입니다. `same`은 첫 결과와 전체 데이터가 일치한 세 시험의 이름입니다. `different`는 첫 빌드와 해시가 다른 파일 이름입니다. 두 빌드 각각에서 압축 전후의 파일은 모두 일치했습니다. 4K 동시 디코딩에는 같은 합성 영상을 두 디코더에 따로 입력했습니다.

Windows x64, PowerShell 7, Node.js 26.13.0, Edge 159와 이 워크스페이스의 `passport/node_modules` 안 Playwright·esbuild를 사용했습니다. [native.ps1](native.ps1)과 [package.ps1](package.ps1)은 Visual Studio 2022 Build Tools의 MSVC 14.44.35207, Windows SDK 10.0.26100.0과 내장 CMake·Ninja 경로를 사용합니다. 다른 환경에서는 해당 경로를 맞춰야 합니다.

[verify.ps1](verify.ps1)은 다운로드를 수행하지 않습니다. 새 전용 작업 폴더에 아래 다섯 파일을 두고 실행합니다. 해시 검사는 압축 해제 전에 수행합니다.

- [FreeRDP 3.35.0](https://pub.freerdp.com/releases/freerdp-3.35.0.tar.xz)을 `freerdp-3.35.0.tar.xz`로 저장합니다.
- [noVNC 1.7.0](https://registry.npmjs.org/@novnc/novnc/-/novnc-1.7.0.tgz)을 `novnc.tgz`로 저장합니다.
- [OpenSSL](https://conda.anaconda.org/conda-forge/win-64/openssl-3.5.10-hcddeb53_0.conda), [zlib](https://conda.anaconda.org/conda-forge/win-64/zlib-1.3.2-h6590445_4.conda), [libzlib](https://conda.anaconda.org/conda-forge/win-64/libzlib-1.3.2-h6590445_4.conda)은 [목록](dependencies.json)의 각 파일명 그대로 저장합니다.

```powershell
# 이 보고서의 폴더에서 실행합니다. .trial은 위 파일 5개만 준비한 새 폴더입니다.
pwsh -NoProfile -File ./verify.ps1 -Scratch ./.trial -Node (Get-Command node.exe).Source -Seconds 900
```

결과는 콘솔로 반환하며 이 폴더의 기존 측정 JSON을 덮어쓰지 않습니다. 새 결과에서 시간·메모리·압축 크기는 달라질 수 있습니다. 저장된 결과만 재검사하려면 이 폴더에서 `node summary.cjs`를 실행합니다. 재현 스크립트는 입력 파일을 자동 삭제하지 않습니다. 작업 후 해당 실행이 만든 전용 폴더의 내용과 사용 중인 프로세스를 확인하고 정리합니다.
