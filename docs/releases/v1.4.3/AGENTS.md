# Passport 1.4.3 검증 기록

Mac ARM64와 Windows x64의 배포 소스는 커밋 `b5de02f7071be218314a2d364ed1132cc6ffc1b5`입니다. [GitHub 릴리즈](https://github.com/poyal/passport/releases/tag/v1.4.3) · [사용자 매뉴얼](README.md)

## 설치와 업데이트

두 OS에서 공개 1.4.2의 격리 복사본에 서명된 1.4.3 업데이트를 적용했습니다. 새 버전 시작·재실행, 호스트·설정 보존과 저장된 인증정보 복원을 확인했습니다. Windows는 기존 설치 폴더에서 이전 버전의 도우미를 실행해 DPAPI를 검증했습니다. Mac은 DMG 내부 앱의 키체인 암호화·복호화도 확인했습니다.

1.4.3은 앱이 시작할 때와 실행 중에 새 버전을 확인합니다. **설정 → About → 자동 업데이트 확인 간격**은 기본 1시간이며, 1시간 단위로 최대 24시간까지 선택할 수 있습니다.

## 정식 검사

단위·통합, 배포 정책, 숨김 GUI 열은 통과 / 생략 수입니다. 데스크톱 열은 소스와 설치본에서 각각 통과한 수입니다.

| 플랫폼 | 단위·통합 | 배포 정책 | 소스 GUI | 설치본 GUI | 데스크톱 소스 / 설치본 |
| --- | --- | --- | --- | --- | --- |
| Mac ARM64 | 339 / 9 | 89 / 0 | 113 / 11 | 113 / 11 | 4 / 4 |
| Windows x64 | 338 / 10 | 88 / 1 | 114 / 10 | 114 / 10 | 4 / 4 |

- Mac ARM64 · `20261128T104647Z-b5de02f-mac-arm64-local-release` · OS 27.2.0, Node v24.21.0, Electron 44.10.0. 숨김 단계에서 소스 앱 52회와 설치본 52회의 실행·정상 종료를 감사했습니다. 두 단계 모두 창 표시와 포커스 횟수는 0입니다.
- Windows x64 · `20261128T110356Z-b5de02f-win-x64-local-release` · OS 10.0.26300, Node v26.13.0, Electron 44.10.0. 숨김 단계에서 소스 앱 54회와 설치본 54회의 실행·정상 종료를 감사했습니다. 두 단계 모두 창 표시와 포커스 횟수는 0입니다.

숨김 GUI에서 생략한 항목은 다른 OS 전용 시나리오와 선택 실행인 Docker SSH·SFTP, 실제 AI CLI 세션 복원, 16개 터미널 부하·30분 혼합 부하·1 GiB 텍스트 검사입니다.

Windows 첫 정식 실행에서는 내장 Bash의 첫 프롬프트를 10초 안에 확인하지 못해 단위 검사가 실패했습니다. 같은 커밋에서 전체 정식 검증을 다시 실행해 통과했습니다. Mac은 로그인 세션에서 키체인 접근을 확인했습니다.

## 공개 파일

GitHub 최신 릴리즈와 공개 파일 9개를 인증 없이 조회했습니다. 설치본과 업데이트 파일을 내려받아 크기·SHA-256을 검증 기록 및 합본 체크섬과 대조했고, 두 플랫폼 업데이트 메타데이터의 Ed25519 서명을 확인했습니다. 확인 시각은 `2026-11-28T13:02:05.113Z`입니다.

| 파일 | 바이트 | SHA-256 |
| --- | ---: | --- |
| `Passport-1.4.3-darwin-arm64-update.zip` | 173765967 | `77ed97f65270546c07bb45f4b925c2e64d65477af645a45040a667ce3216637e` |
| `Passport-1.4.3-mac-arm64.dmg` | 174879671 | `bf44f47f2119400a9f4f5f68bf1ec2b0556e9e5e0ad76526c1a78107e345c5f7` |
| `Passport-1.4.3-win-x64.exe` | 207416690 | `6be7fa10a17c479404a7207afac6f438ae6ea1a06a9ee4e29c487713df06608b` |
| `Passport-1.4.3-win32-x64-update.zip` | 365213049 | `5857560816b2e83fd736c9644dad8df5d0959a671d3ae7f058b554c8d5c7f826` |
| `SHA256SUMS.txt` | 751 | `f4a505cceb22c8d62344c7f030f8189f3d0fa32ad3cac928ec94aa130dc5346b` |
| `update-darwin-arm64.json` | 221 | `c84433c4e770f109dfca1139a4c115076b713121d0ecac33fd15aa49b5fc9d94` |
| `update-darwin-arm64.sig` | 64 | `98d69c259ea9a810482facc906ac3a947c64f94577021cfea0a7b0ce44afb3a7` |
| `update-win32-x64.json` | 215 | `ec0c73330cbbf5c3300241a2644a3a9d6231fb52524a1670c074445dbea5b117` |
| `update-win32-x64.sig` | 64 | `34d75737e2673437840b6607bb2a01d59a4916983872e03c83f4d2489c8808c2` |

Mac DMG는 ad-hoc 서명을 사용합니다. Apple Developer ID·공증, Windows Authenticode 게시자 서명, Gatekeeper·SmartScreen 최초 승인 화면, 물리 IME 및 최소 지원 OS 실기는 이번 검증 범위 밖입니다.
