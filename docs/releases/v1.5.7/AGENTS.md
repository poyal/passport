# Passport 1.5.7 검증 기록

## 공개 결과

2026년 12월 20일 21시 34분(한국 시간)에 [Passport 1.5.7](https://github.com/poyal/passport/releases/tag/v1.5.7)을 Windows x64 및 Apple Silicon Mac용으로 함께 공개했습니다. `v1.5.7` 태그와 두 설치 파일의 소스는 [0490872b9d9f74044c95f20afaefcacec0230a09](https://github.com/poyal/passport/commit/0490872b9d9f74044c95f20afaefcacec0230a09)입니다. 이 기록은 공개 후 별도 문서 커밋으로 작성했습니다.

[1.5.7 사용자 매뉴얼](README.md)에서 로컬 패널의 현재 폴더 표시와 Windows의 Alt+V 동작을 확인할 수 있습니다. 기존 매뉴얼의 화면 이미지는 이전 버전에서 촬영한 자료를 재사용했습니다.

| 검증 항목 | Windows x64 | Mac mini arm64 |
| --- | --- | --- |
| OS | Windows 10.0.26300 | macOS 27.3, Darwin 27.3.0 |
| Node.js · npm | 26.15.0 · 11.21.3 | 24.24.0 · 11.21.3 |
| Electron · Cargo | 44.13.2 · 1.100.0 | 44.13.2 · 1.100.1 |
| 최종 정식 검증 ID | `20261220T115611Z-0490872-win-x64-local-release` | `20261220T114046Z-0490872-mac-arm64-local-release` |
| 단위·통합 검사 | 481건 통과, 12건 제외 | 482건 통과, 11건 제외 |
| 배포 정책 | 107건 통과, 1건 제외 | 108건 통과 |
| 소스 및 설치본 실제 데스크톱 | 각각 6건 통과 | 각각 4건 통과, 2건 제외 |
| 소스 및 설치본 키체인 | 해당 없음 | 각각 1건 통과, 2건 제외 |
| 소스 및 설치본 숨김 GUI | 각각 119건 통과, 11건 제외 | 각각 117건 통과, 10건 제외 |

두 플랫폼의 최종 검증은 모두 `verified`로 끝났습니다. 필수 GUI 검사는 누락·실패·재시도 없이 통과했습니다. 다른 OS 전용 항목과 선택하지 않은 Docker, 장시간 부하, 대용량 벤치마크 및 실제 AI CLI 검사를 제외했습니다.

- 소스와 설치본에서 각각 Windows 58회, Mac 52회의 숨김 실행과 정상 종료를 확인했습니다. Mac 키체인 검사도 소스와 설치본에서 각각 2회 실행해 정상 종료했습니다. 모든 숨김 검사에서 창 표시와 네이티브 포커스 획득은 0회였습니다. 실제 창 검사는 소스와 설치본에서 각각 Windows 7회, Mac 5회 실행했고 모두 종료됐습니다.
- Windows 설치 파일의 현재 사용자 설치 범위와 전체 사용자 설치 거절을 확인했습니다. Mac DMG는 읽기 전용으로 마운트해 앱 서명 무결성과 키체인 암호화·복호화를 확인하고 분리했습니다. 두 플랫폼에서 설치 파일 안의 앱으로 실제 PTY와 내장 도우미의 실행·종료를 검사했습니다.
- 네이티브 업데이터는 두 플랫폼에서 각 7건을 통과했습니다. 공개된 1.5.6의 복사본을 서명된 1.5.7 업데이트로 교체해 시험용 자격 증명과 설정 복원을 확인했습니다. 사용 중인 앱과 실제 DB는 교체하지 않았습니다.

## 설치 파일과 업데이트

| 파일 | 바이트 | SHA-256 |
| --- | ---: | --- |
| [Passport-1.5.7-win-x64.exe](https://github.com/poyal/passport/releases/download/v1.5.7/Passport-1.5.7-win-x64.exe) | 206,013,553 | `cc6b3dfd1f52ffb9bc6554f89f6d8ae9079a57b5b6f2990948506b44c3635b9d` |
| [Passport-1.5.7-mac-arm64.dmg](https://github.com/poyal/passport/releases/download/v1.5.7/Passport-1.5.7-mac-arm64.dmg) | 171,819,489 | `a34f40bb8c96a0f132c6c1b41472685985e91f7dd5b0ef226ace163caf2be340` |
| Windows 업데이트 ZIP | 363,237,588 | `cf00eeeba06b18c5d1edaa44676589d87c488d686fa0787831609a77f11dcc4a` |
| Mac 업데이트 ZIP | 170,746,303 | `31f27fa9f7d62ec72221633ce1063cdcef7785d88b7e8d258cd2a12147b61001` |

공개 후 로그인 없이 GitHub 최신 릴리즈의 9개 자산을 모두 내려받아 이름·크기·SHA-256을 검증본과 대조했습니다. [합본 체크섬](https://github.com/poyal/passport/releases/download/v1.5.7/SHA256SUMS.txt)의 내용, 두 플랫폼의 업데이트 메타데이터에 대한 Ed25519 서명 및 각 ZIP의 이름·크기·해시도 확인했습니다.

Windows 설치 파일에는 Authenticode 서명이 없습니다. Mac은 임시 서명(ad hoc)을 사용하며 Apple Developer ID 서명과 공증은 포함하지 않습니다.

## 확인한 동작과 한계

- Windows의 Passport Bash·cmd·Windows PowerShell·PowerShell 7과 Mac의 zsh·Bash에서 폴더 이동, 프로파일 단축 명령, Codex의 `--profile`과 `-C`·`--cd`, AI 종료, 분할 패널과 실행 환경 경로를 검사했습니다. 모의 Codex·Claude의 작업 경로 변경, 재연결 및 창 이동도 확인했습니다. 연동을 건너뛴 실행이나 작업 경로를 제공하지 않는 AI 내부 이동은 추적할 수 없습니다.
- Windows의 실제 메뉴가 있는 시험 창에서 Alt+V를 두 가지 순서로 해제하고 후속 입력을 확인했습니다. 클립보드 데이터와 CLI는 시험용으로 대체했습니다. 실제 AI 서비스의 이미지 처리와 물리 입력기 동작은 검사하지 않았습니다.
- Windows의 첫 정식 검증은 알림 시험용 Bash가 5초 안에 준비되지 않아 중단됐습니다. 기존 Passport 실행 경로와 중복된 도구 경로를 검증 세션에서 제외한 뒤 소스와 설치본에서 해당 항목을 개별 확인했습니다. 첫 지연의 원인은 확인하지 못했습니다. 소스와 검사 시간 제한을 유지한 채 전체 정식 검증을 다시 진행해 통과했습니다.
- 최소 지원 OS, 새 계정에서의 설치·제거, SmartScreen·Gatekeeper 및 사용자별 키체인 승인 동작은 별도로 검증하지 않았습니다.
