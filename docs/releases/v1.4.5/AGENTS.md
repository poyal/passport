# Passport 1.4.5 검증 기록

Mac ARM64와 Windows x64의 공개 태그는 `v1.4.5`, 검증·배포 커밋은 `2fab360b1b0f3a65de5550489f7954a2f245ac50`입니다. [GitHub 릴리즈](https://github.com/poyal/passport/releases/tag/v1.4.5) · [사용자 매뉴얼](README.md)

## 정식 검사

각 칸에 통과 수와 생략 수를 표시합니다. 두 플랫폼에서 같은 커밋의 소스 앱과 최종 설치 파일 내부 앱을 각각 실행했습니다.

| 플랫폼 | 단위·통합 | 배포 정책 | 소스 GUI | 설치본 GUI | 소스 데스크톱 | 설치본 데스크톱 |
| --- | --- | --- | --- | --- | --- | --- |
| Mac ARM64 | 359 / 11 | 91 / 0 | 115 / 11 | 115 / 11 | 4 / 1 | 4 / 1 |
| Windows x64 | 360 / 10 | 90 / 1 | 116 / 10 | 116 / 10 | 5 / 0 | 5 / 0 |

- Mac ARM64에서 macOS 27.2.1(Darwin 27.2.0), Node v24.21.0, Electron 44.11.6을 사용했습니다. 검증 실행은 `20261130T141624Z-2fab360-mac-arm64-local-release`입니다.
- Windows x64에서 Windows 11 26H2(빌드 26300), Node v26.13.0, Electron 44.11.6을 사용했습니다. 검증 실행은 `20261130T134218Z-2fab360-win-x64-local-release`입니다.

백업 인증 연결과 실행 설정 승인, SSH 지문과 구형 키 교환, 파일 전송, 긴 링크와 로컬 셸 프롬프트 편집을 검사했습니다. 두 플랫폼에서 공개 1.4.4의 격리 복사본에 서명된 업데이트를 적용해 1.4.5로 다시 시작하고 OS 암호화로 보관한 인증 정보를 복원했습니다. Mac DMG 내부 앱의 키체인 암호화·복호화도 확인했습니다.

준비 과정에서 Windows 내장 Bash의 자동완성을 켠 상태로 한글 프롬프트를 Alt+클릭하면 기능 키 일부가 글자로 들어가거나 한 글자 덜 이동하는 경우를 재현했습니다. ble.sh가 한 번에 이동 거리를 처리하도록 고친 뒤 한글 삽입 위치를 Windows에서 연속 12회 확인했습니다. 세션 로그 검사는 다음 페이지의 출력도 확인하며, 업데이트 검사는 사용자가 비운 기존 단축키와 1.4.5가 추가한 단축키 기본값을 함께 대조합니다. Mac에서는 Passport를 실행하지 않고 DMG를 먼저 준비했습니다. 최종 배치를 실행한 동안 macOS 승인 창은 1개였습니다. 같은 SHA-256의 DMG를 사용했고, 설치본을 연 한 프로세스에서 키체인 암호화·복호화, 터미널 실행, 정상 종료를 확인했습니다.

## 공개 다운로드

GitHub 최신 릴리즈 자산 9개를 인증 없이 내려받아 파일 크기와 SHA-256을 검증 기록 및 체크섬과 대조했습니다. OS별 업데이트 메타데이터의 Ed25519 서명도 확인했습니다. 확인 시각은 `2026-11-30T14:30:42.360Z`입니다.

| 파일 | 바이트 | SHA-256 |
| --- | ---: | --- |
| `Passport-1.4.5-darwin-arm64-update.zip` | 173597865 | `ea0bf8a7e44f8d5e44f6dc5e0606cfb9df7ba4dfa65c60daf79c2c3d9ec01375` |
| `Passport-1.4.5-mac-arm64.dmg` | 174665049 | `5b4edcd528b0bdd823bec3c9841d50969876d35f197da93b82c25fe62608ef09` |
| `Passport-1.4.5-win-x64.exe` | 207600264 | `9d569d2484f65b313501d5d6c3d2fda93e863f6f8df47947f0ffa249be40406a` |
| `Passport-1.4.5-win32-x64-update.zip` | 365570647 | `3e94993cb4cb49fa1705cc030d5b4364e09d4495330b9380bcb23d79ff0476f1` |
| `SHA256SUMS.txt` | 751 | `489c0f45155c404247bc41c09a874deadb24a30c2929395db75ad3c882f94ab9` |
| `update-darwin-arm64.json` | 221 | `8061ee3c1ffb6f519064ff57f705245273b6147b51d803a81b70a5bcbbff5281` |
| `update-darwin-arm64.sig` | 64 | `22eecaf21df8397e9d0b4a7a33ae611856412fb885ad57508a78f8d203904c3b` |
| `update-win32-x64.json` | 215 | `b6e89925498352259ab2e3f97c4f598d8104fc010875db173e63c64f76dccb2f` |
| `update-win32-x64.sig` | 64 | `9993044cdb5cfdc2a8d81fd25a379b509782e1a3c95411180a3dc8ceb2af7f30` |

Mac DMG는 ad-hoc 서명입니다. Apple Developer ID·공증, Windows Authenticode 게시자 서명, Gatekeeper·SmartScreen 최초 승인, 물리 IME와 최소 지원 OS에서의 실기는 이번 검증 범위 밖입니다.
