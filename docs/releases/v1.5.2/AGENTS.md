# Passport 1.5.2 검증 기록

## 공개 결과

2026년 12월 15일 01시 37분(한국 시간) [Passport 1.5.2](https://github.com/poyal/passport/releases/tag/v1.5.2)를 Windows x64와 Mac arm64용으로 함께 공개했습니다. 두 설치 파일과 업데이트의 소스는 태그 `v1.5.2`의 [32a3c4fe260535ecf25c628b5dee9215e4708ec5](https://github.com/poyal/passport/commit/32a3c4fe260535ecf25c628b5dee9215e4708ec5)입니다. 이후 문서 커밋은 배포 파일에 포함되지 않습니다.

| 검사 | Windows x64 | Mac mini arm64 |
| --- | --- | --- |
| OS | Windows 10.0.26300 | macOS 27.2.1, Darwin 27.2.0 |
| Node.js · npm | 26.13.0 · 11.20.0 | 24.21.0 · 11.19.0 |
| Electron · Cargo · Python | 44.12.2 · 1.100.0 · 3.13.7 | 44.12.2 · 1.100.1 · 3.9.6 |
| 정식 검증 ID | `20261214T154720Z-32a3c4f-win-x64-local-release` | `20261214T162239Z-32a3c4f-mac-arm64-local-release` |
| 단위·통합 | 424건 통과, 12건 제외 | 425건 통과, 11건 제외 |
| 릴리즈 정책·의존성 | 95건 통과, 1건 제외 | 96건 통과 |
| 소스 숨김 GUI | 117건 통과, 11건 제외 | 117건 통과, 11건 제외 |
| 소스 실제 데스크톱 | 5건 통과 | 4건 통과, Windows 전용 1건 제외 |
| 설치본 숨김 GUI | 117건 통과, 11건 제외 | 117건 통과, 11건 제외 |
| 설치본 실제 데스크톱 | 5건 통과 | 4건 통과, Windows 전용 1건 제외 |

- 플랫폼 전용 항목과 선택하지 않은 Docker, 장시간 부하, 대용량 벤치마크, 설치형 AI CLI 등의 항목은 정책에 따라 제외했습니다. 필수 검사 실패나 재시도는 없었습니다.
- 소스와 설치본의 숨김 검사에서 각각 Windows 56회, Mac 54회 실행·종료·감사를 확인했습니다. 표시와 포커스 획득은 모두 0회였습니다. 실제 데스크톱에서는 각각 Windows 6회, Mac 4회 정상 종료했습니다.
- Windows는 현재 사용자 설치 범위, 설치 위치 선택과 전체 사용자 설치 거절, 설치본 추출과 PTY 동작을 확인했습니다. Mac은 `20261214T154810Z-32a3c4f-mac-arm64-local-release`에서 준비한 같은 DMG로 마운트, 무결성, ad hoc 서명과 실제 키체인 암호화·복호화를 확인했습니다.
- 두 플랫폼에서 네이티브 업데이트 도우미 7개 시나리오와 실제 1.5.1 사본의 도우미를 통한 1.5.2 교체, 시험용 자격 증명과 설정 복원을 확인했습니다. 사용자 설치본과 실제 프로필을 교체하지 않았습니다.

## 설치 파일과 앱 내 업데이트

| 대상 | 바이트 | SHA-256 |
| --- | ---: | --- |
| [Windows 설치 파일](https://github.com/poyal/passport/releases/download/v1.5.2/Passport-1.5.2-win-x64.exe) | 206,256,767 | `fd3f4ccd075896c5a7857b6add897ba220f8ea42bbaa786cb0007e5abd02bca2` |
| [Mac 설치 파일](https://github.com/poyal/passport/releases/download/v1.5.2/Passport-1.5.2-mac-arm64.dmg) | 171,637,843 | `cf0772159451e7f8b48b98682f3bc616a15b41c2bf964bb01dd20c51eaa71c7e` |
| Windows 업데이트 ZIP | 363,543,825 | `1fd7817f814851abd88709f16dbea2b77af70a8ac7eda372cd73b16530e801af` |
| Mac 업데이트 ZIP | 170,569,812 | `672c6aa5ab35d70aba9b0e08db35f5a5f9b355c1c50adb6eb85bc6e12663f23c` |

공개 후 로그인 없이 최신 릴리즈에서 설치 파일 2개, 업데이트 ZIP 2개, 메타데이터 2개, 서명 2개와 [SHA256SUMS.txt](https://github.com/poyal/passport/releases/download/v1.5.2/SHA256SUMS.txt)를 다시 내려받아 크기와 SHA-256을 대조했습니다. 1.5.1과 동일한 업데이트 확인 코드로 양쪽 설치 파일과 앱 내 업데이트가 표시되는지 확인하고 두 Ed25519 서명을 검증했습니다. Windows Authenticode 서명과 Mac Developer ID 서명·Apple 공증은 없습니다.

## 별도 검사와 한계

- 개발 중 Windows 격리 프로필에서 연결키 발급과 가입, 복사 거절 시 전체 선택 및 재시도, 잠금과 재인증, 연결 복구, 한글 연속 입력, 손실·지연이 있는 모의 망의 입력 순서, 진단 기록 전송, 약 64 MiB 파일의 중단·재전송과 왕복 해시를 확인했습니다. 이 단계의 연결키 최종 클립보드 쓰기와 본인 인증 응답은 모의 처리했습니다.
- 신규 계정에서의 수동 설치·제거, 최소 지원 OS, 물리 IME, 실제 생체 인증, 장시간 잠금 뒤 다중 모니터 복귀, 외부 AI 서비스와 실제 두 망 사이의 연결은 이번 정식 검증에 포함하지 않았습니다.
- 두 플랫폼의 잠금 파일 검사에서 npm이 보고한 취약점은 0건입니다. 빌드용 Node.js와 [Electron 44.12.2에 내장된 Node.js 24.23.0](https://releases.electronjs.org/release?channel=stable&major=v44)은 프로젝트의 12월 보안 기준보다 낮습니다. [Node.js 24.24.0 보안 릴리즈](https://nodejs.org/en/blog/release/v24.24.0)의 수정이 내장 런타임에 모두 반영됐는지는 확인되지 않았습니다. 다음 안정판에서 재확인할 항목입니다.
