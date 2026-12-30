# Passport 공통 개발 규칙

모든 버전에 공통으로 적용하는 환경 준비·구현 계약·검사·문서 관리 규칙입니다. 현재 소스에 맞춰 이 문서를 갱신하며 릴리즈 버전 폴더에 복제하지 않습니다. AI 작업의 기본 지침은 [루트 AGENTS](../AGENTS.md), 설치 파일 검증·게시 절차는 [릴리즈 가이드](release.md)를 따릅니다. 사용자 조작 설명은 [루트 README](../README.md), 버전별 검증 결과·남은 제한은 [문서 안내](README.md)의 해당 버전 AI 기록에서 확인합니다.

## 환경 준비

데스크톱 앱은 하나의 버전과 lockfile로 **macOS 14 이상 Apple Silicon과 Windows 11 x64**를 지원합니다. 각 OS의 네이티브 빌드 환경을 사용합니다. 다른 OS·아키텍처에서 만든 네이티브 모듈을 가져와 재사용하지 않습니다. 원격 접속 안내 서버는 별도 저장소에서 독립적으로 빌드합니다.

| 공통 | macOS | Windows |
| --- | --- | --- |
| Node.js 24 이상, npm, Git, stable Rust | arm64 Node, Xcode Command Line Tools, Rust `aarch64-apple-darwin` 대상 | x64 Node, Python, Visual Studio C++ 빌드 도구·Windows SDK·Spectre 완화 라이브러리, Rust `x86_64-pc-windows-msvc` 대상 |
| FTP/FTPS 검사: Python 3·OpenSSL | `python3`, `openssl`을 PATH에서 실행할 수 있어야 함 | `python`, `openssl`, Windows PowerShell 5.1 및 PowerShell 7 필요 |

Windows 정식 검증은 `%ProgramFiles%/PowerShell/7/pwsh.exe`와 PATH의 `pwsh`를 모두 확인합니다. Bash에서 시작한 검증 세션은 상속된 `ORIGINAL_PATH`가 새 PATH를 덮어써 시험 셸에서 Node를 찾지 못할 수 있습니다. 이 경우 검증 프로세스에서만 `Remove-Item Env:ORIGINAL_PATH -ErrorAction SilentlyContinue`로 기존 값을 제거하고 현재 도구 PATH를 상속합니다. 사용자 셸 파일·전역 환경은 바꾸지 않습니다. OpenSSL이 없다면 설치된 Git for Windows의 `usr/bin` 경로를 확인해 PATH에 추가할 수 있습니다. PowerShell의 npm 스크립트 실행 정책에 걸리면 `npm.cmd`를 사용합니다. Python·컴파일러·SDK가 필요한 네이티브 의존성 설치 오류를 무시하지 않습니다.

시스템에 설치된 Rust·GitHub CLI 등 공용 도구를 사용합니다. 작업 전용 설치가 필요하면 ignored `build/toolchains/`를 사용하고 작업 종료 후 삭제합니다. 별도 Rust 설치는 `CARGO_HOME`, `RUSTUP_HOME`, `PASSPORT_CARGO`를 실제 위치에 맞게 설정합니다. 이전 작업의 도구가 남아 있다고 가정하지 않습니다.

```sh
npm ci
npm run build:helper
# Windows에서만: 내장 Bash 준비
npm run prepare:runtime -- x64
npm run dev
```

`npm ci`의 postinstall은 ssh2 패치, Electron ABI용 `better-sqlite3`·`node-pty`, Windows ConPTY 패치를 준비합니다. 설치 실패를 `--ignore-scripts`나 `npmRebuild: false`로 우회하지 않습니다. Rust helper 빌드는 Cargo.lock을 적용하고 앱 버전과 의존 라이선스를 함께 생성합니다. `npm run build`에도 helper 빌드가 포함됩니다.

설치 스크립트 허용 목록을 지원하는 npm을 사용합니다. `scripts/patch-install.mjs`가 ssh2 기본 설치 스크립트를 대신해 Node 26과 호환되는 코드를 빌드하고 로딩을 확인합니다. Electron에서는 ssh2의 내장 구현을 사용하며 Node 전용 모듈은 패키지에서 제외합니다. 빌드 도구의 `@electron/asar`와 `temp`가 쓰는 `rimraf`는 각각 버전을 고정했습니다. 버전을 바꾸면 패치 대상의 원문과 API를 검토하고 `npm run test:release`에서 ASAR 읽기·쓰기, 동기·비동기 임시 폴더 정리, 두 런타임의 SSH 모듈 로딩을 확인하세요.

개발 앱은 `Passport-dev`, `<버전>-dev`, `io.passport.desktop.dev`로 정식 앱 데이터와 분리됩니다. 패키징하지 않은 모든 실행(`npm start`·`electron .` 포함)은 환경 변수 유무와 관계없이 개발 식별자를 사용해 Windows 바로가기와 사용자 DB가 정식 앱에 연결되지 않게 합니다. renderer는 개발 중 갱신되지만 main·preload 변경 후에는 앱을 다시 시작합니다. 시험은 `PASSPORT_DATA_DIR` 등 격리 경로를 사용하며 실행 중인 사용자의 DB·셸 설정·일반 클립보드를 수정하지 않습니다.

설치 마지막에 프로젝트에서 지정한 Electron 실행 파일도 준비합니다. `npm run check:dependencies`는 디스크의 패키지 이름·버전과 Electron 배포 버전을 잠금 파일에 대조합니다. `npm run build`가 이 검사에 실패하면 의존성 선언을 확인한 뒤 `npm ci`로 다시 설치합니다. `npm run check:security`는 개발용 패키지를 포함해 npm 경고를 조회합니다. 포함된 `npm run check:runtime`은 설치된 Electron 버전을 확인하고 Chromium, 내장 Node.js와 빌드용 Node.js의 버전을 표시합니다. 내장 버전에 경고가 있으면 Electron의 보안 패치 반영 내역도 확인하세요. 높은 등급 이상 또는 조회 실패 시 정식 검증을 진행할 수 없습니다.

### 암호 입력과 입력기 전환

격리된 preload는 포커스를 받은 암호 입력란과 숨김 입력 패널의 xterm 입력칸에서만 창별 `passport:password-focus`로 불리언 한 개를 보냅니다. 메인 프로세스는 주 프레임·활성 창·사용자 설정을 확인합니다. `native/owner-auth`의 입력기 함수는 Windows의 한국어 IME 변환 모드 또는 macOS의 한국어 입력 소스를 확인한 뒤 전환하며, 창이 소유한 전환만 복원합니다.

macOS는 로컬 PTY의 `tcgetattr`로 줄 단위 입력과 에코 중단을 함께 확인합니다. ConPTY와 SSH 데이터에서 프롬프트를 추정하지 않습니다. Orbit은 현재 세션의 조작권과 스트림에만 숨김 상태를 전달합니다. 입력 내용·키·OS 입력 소스 이름은 전달하지 않습니다. `tests/password-input.test.ts`와 `tests/remote-workspace.test.ts`에서 포커스, 모드 변화, 설정, 조작권 회수를 검사합니다. 실제 한글 입력기 전환과 복원은 물리 데스크톱에서 따로 확인합니다.

## 폴더와 빌드 결과

로컬 인라인 자동완성은 사용자 초기화 후 세션별 셸 로더에서 켭니다. `resources/terminal/autosuggestions/`의 OS별 리소스는 ASAR 밖에 패키징해 셸이 직접 읽습니다. macOS zsh는 ZLE, Windows PowerShell은 PSReadLine을 사용합니다. 기존 사용자 플러그인을 중복 로드하지 않으며 SSH 세션에는 주입하지 않습니다.

Mac에서는 `npm ci`의 postinstall과 `npm run dev`·`npm run build`가 `scripts/prepare-shell.mjs`를 실행합니다. `npm run prepare:shell`로 별도로 준비할 수도 있습니다. Windows 일반 빌드는 Mac 파일을 받지 않습니다. 두 OS에서 함께 쓰는 원격 시험 번들은 빌드하는 OS와 관계없이 Mac 파일도 준비합니다. Windows에서 미리 받으려면 `npm run prepare:shell -- darwin`을 실행하세요.

처음 준비할 때 GitHub의 고정 커밋에서 zsh 플러그인과 라이선스를 받습니다. 두 파일의 SHA-256이 모두 일치하면 오프라인에서도 재사용합니다. 다운로드나 검증에 실패하면 준비가 중단됩니다. Mac 패키징 후에는 설치 리소스의 해시를 다시 대조합니다. 버전을 바꿀 때는 공식 배포본을 검토하고 `shell-manifest.json`의 버전·커밋 URL·파일별 SHA-256과 `THIRD_PARTY_NOTICES.md`를 함께 갱신하세요.

Windows 내장 Bash는 Readline이 직접 입력을 처리합니다. 사용자가 ble.sh를 로드한 경우 그 설정을 유지합니다. 제안을 켜면 Bash 5.3의 프롬프트 훅이 최근 히스토리(최대 64개, 4 KiB)와 별칭·내장 명령·함수 이름(합계 2 KiB)을 helper의 표준 입력으로 전달합니다. 시작 프로파일의 별칭은 고정 인수를 보존하기 위해 Bash 함수로 등록됩니다. 셸의 실행 추적(`set -x`) 중에는 두 목록을 수집하지 않습니다. helper는 현재 폴더와 함께 인증된 세션 채널로 보냅니다. 메인 프로세스는 이 목록을 해당 세션의 다음 프롬프트까지 메모리에만 유지합니다. 복원·알림 처리 전에 목록을 분리합니다.

렌더러는 현재 세션의 기본 프롬프트에서 셸이 입력을 화면에 반영한 뒤 85ms 동안 새 입력이 없을 때 `session.suggest`로 남은 문자열만 요청합니다. 메인 프로세스는 현재 폴더 아래의 단순 상대 경로만 비동기로 조회합니다. 키 입력 중에 셸 명령이나 사용자 완성 함수를 호출하지 않습니다. 제안은 터미널 버퍼 밖에 표시하고 입력·포커스·세션이 바뀌면 폐기합니다. 같은 줄 끝에서 →를 눌러 수락하면 그때 셸로 보냅니다. 전체 셸 완성은 Tab으로 요청합니다.

원격 창은 `watch`에서 `readlineHints` 지원을 알립니다. Windows Passport Bash에서 이 기능을 켠 경우 호스트가 `screen`에서 지원 여부를 응답합니다. 조작권이 있는 동안 호스트의 프롬프트를 기준으로 제안한 접미사와 커서 위치를 해당 스트림에 전달합니다. 제안은 터미널 출력과 스크롤 기록에 포함되지 않습니다. 원격 창은 표시 중인 제안의 일회용 토큰으로 수락을 요청합니다. 호스트는 현재 세션·스트림·조작권을 확인하고 새 입력이나 출력, 크기 변경, 조작권 변경 시 토큰을 폐기합니다. zsh와 PSReadLine은 셸이 그린 제안과 기본 키 바인딩을 그대로 사용합니다.

회귀 검사는 `tests/e2e/inline-suggestions.spec.ts`와 `tests/e2e/session-resume.spec.ts`의 Windows Bash 복원 시나리오에서 첫 입력, 실제 명령 결과, 히스토리와 파일명 수락, Tab 전후의 완성 함수 호출 여부를 확인합니다. 실행한 명령의 결과와 화면 표시 시간을 별도로 확인하고 입력을 놓친 시도도 기록합니다.

| 경로 | 역할 |
| --- | --- |
| `src/main/` | 세션·SSH·PTY·DB·인증·파일 전송·터널·IPC 소유 |
| `src/main/platform/` | macOS·Windows의 OS 계약과 구현 |
| `src/preload/`, `src/renderer/`, `src/shared/` | 제한된 IPC bridge, React·xterm UI, 공통 스키마·키·배치 |
| `native/helper/` | Rust helper·Passport CLI의 소스, Cargo.toml·Cargo.lock |
| `resources/terminal/runtime-manifest.json` | 내장 Portable Git의 버전·출처·해시·시작 파일 패치 명세 |
| `resources/terminal/shell-manifest.json` | macOS 셸 플러그인의 버전·출처·스크립트 및 라이선스 해시 |
| `assets/` | 앱 아이콘 원본과 `assets/licenses/`의 라이선스·출처 원문 |
| `src/renderer/assets/` | renderer 전용 SVG 등 UI 자산; `src/assets/`는 사용하지 않음 |
| `build/installer.nsh` | Windows NSIS 설치 스크립트 **소스** |
| `scripts/`, `tests/` | 개발·검증·게시 자동화와 시험 소스 |
| `docs/` | 작업 가이드·버전별 최종 문서·사용 중인 화면 이미지 |

`native/helper/`는 Rust 프로젝트, `resources/terminal/`은 패키징 입력을 모으는 현재 경로입니다. 도구가 강제하는 위치는 아니지만 변경할 때는 `scripts/build-helper.mjs`, `scripts/prepare-runtime.mjs`, `scripts/check-resources.cjs`, `package.json`의 extraResources, `src/main/shells.ts`, 시험·ignore·문서를 함께 맞춰야 합니다. 설치된 앱 내부의 `terminal/` 경로와 저장소 경로도 구분합니다.

아래는 원본과 달리 다시 만들 수 있는 생성물입니다. 작업 중에는 사용하되 [산출물 정리 규칙](release.md#산출물-정리)에 따라 종료 시 삭제합니다.

- `dist/`: 컴파일 결과.
- `native/helper/target/`: Rust 컴파일 결과와 캐시.
- `resources/terminal/helper/`: 패키징용 helper·CLI·자동 수집 라이선스 복사본.
- `resources/terminal/runtime/`: 해시를 검증하고 패치한 Portable Git 런타임.
- `resources/terminal/autosuggestions/vendor/zsh/`에는 검증한 외부 플러그인과 라이선스가 들어갑니다. 상위 폴더의 셸 로더와 PowerShell 소스는 Git에서 관리합니다.
- `build/icon.png`·`icon.ico`, `build/runtime-downloads/`, 작업 전용 `build/toolchains/`.
- `release/`, `test-results/`, `test-results-stress/`, `playwright-report/`, `coverage/`: 작업·시험 결과.

## 개발 명령과 검사 선택

명령은 저장소 루트에서 실행합니다.

| 목적 | 명령 | 범위 |
| --- | --- | --- |
| 컴파일 | `npm run build` | TypeScript·Rust helper·앱 번들 |
| 타입·단위·통합 검사 | `npm run check` | 타입·기능 검사 목록·Rust helper·Electron 런타임의 Vitest |
| 기능별 검사 누락 확인 | `npm run test:coverage-map` | IPC와 GUI 정책의 기능별 연결·파일 존재 확인 |
| 관련 단위 검사 | `node scripts/test.mjs tests/platform.test.ts` | 파일 인수로 범위를 좁힘 |
| 배포 정책·게시 회귀 | `npm run test:release` | `tests/release.test.mjs`; GUI 실행·실제 게시 없음 |
| 릴리즈 기본 검사 | `npm run release:check` | check와 test:release; 설치 파일 검증은 별도 |
| 숨김 GUI 전체 | `npm run test:e2e` | 빌드 후 공통 E2E 실행 |
| 빌드 후 특정 GUI | `node scripts/e2e.mjs tests/e2e/reuse.spec.ts` | 현재 dist 사용; 소스 변경 뒤에는 먼저 빌드 |
| 설치 없는 개발 앱 | `npm run pack:dev` | `release/builds/<실행-ID>/`에 Passport-dev 생성 |
| 게시 불가 배포 리허설 | `npm run release:verify -- --preview` | 숨김 검사·패키징·검증; 게시에는 사용할 수 없음 |

단위 검사는 Electron ABI 네이티브 모듈을 사용하므로 `scripts/test.mjs`가 Electron을 Node 모드로 실행합니다. 일반 Node에서 `npx vitest`만 실행한 결과로 대체하지 않습니다. 테스트 fixture의 localhost listen이 차단되면 환경을 바로잡고, 이를 기능 실패나 통과로 기록하지 않습니다.

변경한 계약의 단위 검사와 관련 GUI를 먼저 수행합니다. 예를 들어 플랫폼 변경은 `tests/platform.test.ts`·`tests/runtime.test.ts`, 입력은 `tests/paste.test.ts`·`tests/terminal-unicode.test.ts`, PTY 종료는 `tests/windows-pty.test.ts`와 `tests/e2e/shutdown.spec.ts`를 함께 검토합니다. 릴리즈 검증은 관련 부분 검사로 대체하지 않습니다. **문구·링크·배치만 바꾼 경우는 문서 확인만 수행합니다.**

### 기능별 회귀와 UI 결과 확인

[기능별 검사 목록](../tests/feature-coverage.json)은 실행·호스트·셸·입력·화면 복원·작업 탭·SSH·터널·파일·전송·명령·알림·공유·로그·설정·데이터·배포·원격 작업공간의 18개 기능군을 관리합니다. 각 기능의 관찰할 결과, IPC, 단위 검사 파일과 GUI 정책 ID를 연결합니다. 새 IPC나 GUI 시나리오를 추가·삭제하면 목록도 갱신합니다. 목록 검사는 실행 성공이나 코드 커버리지 비율을 증명하지 않습니다. 통과 판단은 실제 단위·GUI·네이티브 보고서로 합니다.

저장·삭제·연결·전송은 성공뿐 아니라 진행 중, 실패, 취소, 재시도와 다른 창의 변경을 확인합니다. 실패한 저장·삭제는 입력 초안을 유지하고, 취소한 내보내기는 완료 메시지를 띄우지 않아야 합니다. 명령 입력 요청 성공은 원격 명령의 종료·성공과 다릅니다. UI 안내를 검사할 때 DB 재조회, 수신 바이트·해시, 파일 존재, 실제 셸 버퍼 등 독립된 결과도 함께 확인합니다. 비밀번호·키·잘못된 입력 원문을 스키마 오류에 노출하지 않습니다.

터미널 `output`·ACK·resize는 연결 세대를 전달합니다. 이전 연결의 늦은 콜백으로 새 연결의 backpressure·화면 크기를 바꾸지 않습니다. 화면 복원 중 글꼴 로드·ResizeObserver는 저장된 격자의 파싱을 방해하지 않으며, 완료 시 현재 창 크기로 다시 맞춥니다. 취소·새 연결·새 hydration 이후의 콜백은 이전 화면을 체크포인트로 승격하지 않습니다. SSH stdout·stderr는 각각 UTF-8 디코더를 사용하고 출력 조각은 UTF-16 surrogate pair 중간에서 끊지 않습니다.

로컬 프로세스가 종료되면 배치 타이머에 남은 출력을 먼저 전달한 뒤 연결 종료와 로그 종료를 알립니다. SSH 재접속이 아직 인증 중일 때도 이전 stream·client 콜백은 연결 세대로 거절합니다. Windows native helper는 여러 CLI의 동시 시작으로 named pipe가 사용 중일 때만 기존 500ms 한도 안에서 재시도하며, 이미 쓴 이벤트를 재전송하지 않습니다. Codex의 Windows 훅은 PowerShell 호출 연산자로 실행하며 공백·한글·작은따옴표가 포함된 실제 실행 경로를 양쪽 OS 셸에서 검사합니다.

Windows PTY·프로세스 감사는 프로세스 조회와 정상 종료가 가능한 실행 환경이 필요합니다. 샌드박스의 이력 파일·CIM 접근 거부는 기록하고 허용된 데스크톱 환경에서 다시 검사합니다. 4 MiB 실제 콘솔 입력은 Rust로 컴파일한 시험용 수신기(`tests/fixtures/paste-receiver.rs`)로 바이트·SHA-256을 확인합니다. VT raw 입력으로 붙여넣기 구분자와 Unicode를 유지하며 Node 콘솔 수신기의 처리 속도를 앱 전달 속도로 해석하지 않습니다. `rustc` 또는 `PASSPORT_RUSTC`가 필요합니다. 같은 기기에서 빌드·다른 GUI 부하 검사를 동시에 돌리지 않습니다. 다른 사용자 앱을 임의 종료하지 않습니다.

### FTP·FTPS와 선택 검사

일반 단위 검사에서 `FTP_TEST_PYTHON`이 없으면 FTP fixture 검사가 생략됩니다. 이를 실행하려면 다음과 같이 준비합니다. 정식 릴리즈 검증은 이 준비와 검사를 필수로 수행합니다.

```sh
# macOS
python3 -m venv release/checks/dev-ftp/python
release/checks/dev-ftp/python/bin/python -m pip install -r tests/fixtures/requirements.txt
FTP_TEST_PYTHON="$PWD/release/checks/dev-ftp/python/bin/python" npm run check
```

```powershell
# Windows PowerShell
python -m venv release/checks/dev-ftp/python
& ./release/checks/dev-ftp/python/Scripts/python.exe -m pip install -r tests/fixtures/requirements.txt
$env:FTP_TEST_PYTHON = (Resolve-Path 'release/checks/dev-ftp/python/Scripts/python.exe').Path
npm.cmd run check
Remove-Item Env:FTP_TEST_PYTHON
```

FTPS는 OpenSSL을 이용해 시험 인증서를 만듭니다. 인증서 검증을 꺼서 통과시키지 않습니다.

`npm run test:ssh:docker`는 실행 중인 Docker 엔진·네트워크·여유 저장 공간이 필요합니다. 임시 인증과 루프백 포트로 OS별 SSH/SFTP/터널·GUI 전송을 검사하며 해당 실행의 컨테이너만 정리합니다. 결과 기본 경로는 `release/checks/docker-ssh/results.json`입니다. 구형 알고리즘 fixture의 성공을 실제 모든 구형 OS에서 검증한 것으로 쓰지 않습니다.

소스와 설치 파일에 같은 Docker 서버를 사용하려면 `node scripts/docker-ssh.mjs --prepare`가 출력한 manifest 경로를 `PASSPORT_DOCKER_MANIFEST`로 지정합니다. 작업 후 `node scripts/docker-ssh.mjs --cleanup <manifest.json>`으로 해당 실행의 컨테이너와 임시 인증만 정리합니다. manifest에는 시험용 개인 키가 있으므로 Git·보고서에 넣지 않습니다. 다른 기기에서 검증할 때는 시험 포트만 SSH 역방향 포워딩하여 루프백으로 제공하고 해당 기기의 manifest 포트를 맞춥니다. 실제 LAN 검증과 구분합니다. Docker 창이 열려 있는지와 엔진이 응답하는지는 별개이며 `docker info`와 실제 빌드를 확인합니다.

`PASSPORT_STRESS=1 node scripts/test.mjs tests/stress.test.ts`는 대용량 파일·다수 파일을 검사합니다. `PASSPORT_UI_STRESS=1 node scripts/e2e.mjs tests/e2e/stress.spec.ts`는 지속 UI 부하, `npm run test:terminal:large`는 대용량 텍스트 처리 검사입니다. Windows에서는 해당 환경 변수를 `$env:변수명 = '1'`로 설정하고 실행 후 해제합니다. 일반 문서 수정에 선택 검사를 덧붙이지 않으며, 실행 범위·지속 시간·기기를 최종 결과에 명시합니다. 원본 JSON·로그를 docs에 보관하지 않습니다.

`PASSPORT_NATIVE_AI=1 node scripts/e2e.mjs tests/e2e/native-agent-resume.spec.ts`는 PATH에 설치된 실제 Codex·Claude CLI로 대화 생성, 실행 옵션 보존, 앱 완전 종료·재시작 후 동일 대화 재개, 빈 대화의 새 실행, ID 미확인 시 셸 복원 안내와 수동 새 실행을 검사합니다. 앱 DB·셸 시작 파일·AI 설정·대화 저장 폴더를 격리하고 모델 응답만 루프백 서버로 제공합니다. Electron 프로세스의 HOME·USERPROFILE은 유지합니다. macOS에서 HOME을 임시 폴더로 바꾸면 Keychain을 찾지 못하고 생성·재설정 요청을 띄울 수 있으므로 이 방식으로 앱을 격리하지 않습니다. 실제 CLI·훅·대화 파일 검증이며 유료 API·로그인·외부 모델 서비스 검증은 아닙니다. Codex의 훅 신뢰는 격리 프로필의 기본 검토 화면에서 승인합니다. CLI가 없거나 동작이 달라지면 요청한 검사는 실패하며 모의 CLI로 대체하지 않습니다.

macOS에서는 같은 Claude 대화를 자동 복원한 직후와 같은 탭에서 수동 재개한 직후에 작업 폴더·설정 경로·프로젝트 승인값을 대조합니다. 숨김 창의 Chromium 조합 입력으로 `이거`를 작성해 조합 중인 `거`가 `이` 오른쪽에 표시되는지, 확정한 화면과 루프백 모델의 수신 문장이 일치하는지 검사합니다. macOS 두벌식 입력기와 물리 키보드 조작은 별도 실기 항목입니다.

복원한 창은 마지막에 선택한 패널의 입력란에 포커스를 돌려줍니다. 다른 입력란이나 대화상자에서 작업 중이면 그 포커스를 유지합니다. Mac에서 조합 중인 글자 뒤에 ⌘V나 Shift+Return을 누르면 확정한 글자, 붙여넣기 본문 또는 줄바꿈 순서로 각 입력을 한 번씩 보냅니다. `tests/e2e/paste.spec.ts`에서 후속 입력까지 확인합니다. Claude 복원은 실행 당시 실제 작업 폴더를 기준으로 합니다. Unix에서 셸이 알려준 논리 경로(`PWD`)는 복원 시에도 같은 디렉터리를 가리킬 때만 사용합니다. 대화 도중 훅에서 보고한 하위 폴더는 Claude의 재실행 위치를 바꾸지 않습니다.

시험 CLI는 버전을 고정하고 시험 프로세스에서만 자동 업데이트를 끕니다. Claude는 `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC=1`·`DISABLE_AUTOUPDATER=1`, Codex는 격리 config의 `check_for_update_on_startup=false`를 사용합니다. 실패 시 격리 프로필의 진단만 수집하며 실제 사용자 설정·로그·자격 증명은 읽지 않습니다.

일부 실제 Codex 재개에서는 `SessionStart`가 오지 않을 수 있습니다. 기존에 확인한 대화만 정확히 같은 재개 argv·작업 폴더·설정 위치로 실행할 때 ID와 대화 존재 정보를 유지합니다. 다른 실행·새 대화는 새 훅으로 확인하며 종료 이벤트는 복원 자격을 해제합니다. 실제 CLI 회귀 검사는 저장 화면과 구분한 새 PTY 출력, 이전 문맥을 포함한 새 모델 요청, 같은 대화 파일에 추가된 입력, 동일 대화 ID·옵션을 함께 확인합니다.

선택 부하 검사는 다음 기준을 사용합니다. 지정한 선택 검사의 실패를 생략으로 바꾸지 않습니다. 실행 전 필요한 저장 공간과 기기 자원을 확인합니다.

| 검사 | 부하와 판정 |
| --- | --- |
| UI 지속 부하 | 터미널 16개 × 100 KiB/s × 10분, 목표 바이트의 95% 이상 |
| 혼합 부하 | 같은 출력으로 30분, SFTP 생성·이름 변경·목록·삭제, 글꼴·테마·창 크기 변경, 5분마다 화면 재로드와 SSH/SFTP 재연결·이전 채널 회수 |
| 입력 응답 | SSH/IPC 왕복 p95 < 100ms, 고정된 첫 행의 DOM 갱신 후 렌더 프레임 p95 < 250ms·최대 < 3초 |
| 앱 메모리 | 전체 프로세스 working set < 3 GiB, 워밍업 뒤 중앙값 증가 ≤ 256 MiB; 30분 검사는 5∼10분과 마지막 5분 비교 |
| 대용량 텍스트 | 16·64·256·1,024 MiB Unicode/ANSI 출력과 64 KiB 긴 줄, 마지막 마커의 실제 표시·수신량·프레임·메모리 기록 |
| 파일 부하 | 위치별 표식이 있는 4 GiB 파일의 SHA-256, 10,000개 파일의 내용 대조, 전체 검사 중 RSS 증가 < 512 MiB |

UI 부하의 렌더 검사는 출력이 입력 마커를 지우지 않도록 첫 행을 예약합니다. 물리 키 입력이나 IME 조합의 지연으로 해석하지 않습니다. 부하의 고정 실행 시간만 선택 시 외부 runner 예산에 더하며 일반 GUI·정상 종료 제한은 유지합니다. Windows 아이콘 빌드는 검증된 `icons@1.1.0`의 Vips 초기화 promise를 공유해 병렬 크기 변환마다 1 GiB WASM 엔진을 중복 생성하지 않도록 작업 폴더의 복사본에만 패치합니다. upstream 코드가 바뀌면 재검토 전 실패합니다.

자동 검사와 별도로 물리 한글 IME의 조합 중 이동·삭제·붙여넣기, 실제 OS 알림·Keychain 승인, 로그인한 AI 서비스, 격리 계정의 설치·업그레이드·제거, 실제 다른 PC와의 LAN 승인, 최소 지원 OS를 구분해 기록합니다. 미실행 항목을 자동 검사 통과로 대체하지 않습니다.

### 두 기기 사이의 실제 LAN 시나리오

`scripts/lan-verify.mjs`는 같은 소스의 Windows·Mac 앱을 서로 다른 실제 LAN IPv4에 연결합니다. 각 기기의 OS 암호화, 직접 TLS 연결, 친구 등록 승인, 양방향 8 MiB 첨부의 SHA-256·Unicode 본문, 승인 전 내용 비공개, 비활성 HTML, Windows 다운로드 영역·Mac quarantine, 거절·친구 삭제를 검사합니다. 일반 숨김 E2E와 별도이며 사용자 홈과 Keychain 정책을 바꾸지 않습니다. 앱 네트워크 권한 창은 사용자가 승인합니다.

먼저 Mac의 GUI 로그인 세션에서 아래 수신 역할을 시작합니다. 주소와 실행 폴더는 실제 값으로 바꿉니다.

```sh
node scripts/lan-verify.mjs --role responder --address <Mac-LAN-IPv4> --directory release/checks/lan-mac-<실행-ID>
```

출력 폴더의 `ready.json`만 Windows 작업 폴더로 복사한 뒤 3분 안에 다음을 시작합니다. 등록키는 해당 시험의 짧은 수명 인증 정보이며 Git·최종 보고서에 넣지 않습니다.

```sh
node scripts/lan-verify.mjs --role initiator --address <Windows-LAN-IPv4> --directory release/checks/lan-win-<실행-ID> --peer release/checks/mac-ready.json
```

제어용 파일 복사에 SSH를 사용해도 앱 쪽지 경로는 별개입니다. 스크립트는 같은 주소·루프백·같은 OS를 거부합니다. 두 `result.json`의 성공과 정상 종료 감사를 함께 확인하고 복사한 등록키를 삭제합니다. 이 검사는 Wi-Fi·유선 환경 전체, 공용 인터넷, 최소 지원 OS를 대표하지 않습니다.

#### 실행 중인 터미널 한 개를 공유하는 LAN 실기

[원격 작업공간 시험](../tests/e2e/remote-workspace/run.mjs)은 Windows의 숨김 Passport에서 별도 보기 창을 열고 Mac의 기존 시험 PTY에 연결합니다. 이 기능은 전용 시험 빌드에서만 로드됩니다. SSH는 대상 확인, WebRTC 접속 정보 교환과 시험 판정에 사용하고 터미널 화면·입력은 데이터 채널로 보냅니다.

1. 두 기기에 같은 소스의 Node·Electron 의존성과 해당 OS의 Passport helper를 준비합니다. 각 기기의 작업 폴더는 새로 만들고, 그 폴더 또는 상위 작업 복사본에서 해당 OS의 `node_modules`를 찾을 수 있어야 합니다. Mac 작업 폴더에는 시험 전용 `home`과 `temp` 디렉터리도 준비합니다.
2. 저장소 루트에서 `node tests/e2e/remote-workspace/build.mjs <작업폴더>/trial`을 실행합니다. 생성한 `trial`을 Mac 작업 폴더로 복사하고 두 기기 각각의 `trial/resources/terminal/helper/<플랫폼-아키텍처>/`에 준비한 도우미를 둡니다.
3. Windows에서 `node tests/e2e/remote-workspace/run.mjs <Windows-trial> <Mac-SSH-별칭> <Mac-trial-절대경로> <Mac-node-절대경로>`를 실행합니다. 등록된 SSH 호스트 키와 비대화형 기기 인증을 사용합니다. 두 앱 모두 격리 프로필에서 숨김으로 실행하며 시험 입력기는 Chromium 조합 이벤트와 격리한 클립보드 이벤트를 사용합니다.
4. 출력의 직접 연결 경로와 송수신 바이트, PTY 수신 해시 검사, 창 종료·통신 단절 이후 세션과 입력권, 두 앱의 정상 종료를 확인합니다. 지연은 Windows 렌더러가 입력을 보내는 시점부터 Mac의 수신 결과를 같은 렌더러의 xterm이 처리할 때까지입니다. 결과를 회수한 뒤 양쪽의 시험 전용 빌드·캐시·작업 폴더와 남은 프로세스를 확인해 정리합니다.

<a id="remote-guide"></a>

#### 원격 접속 안내 서버와 제품 실기

Windows 서비스의 관리 화면은 설치 계정의 트레이가 발급한 일회용 주소로 열고 키 작업에 Windows Hello를 사용합니다. 수동 루프백 시험은 기존 관리 주소와 시간 제한을 사용합니다. 서버 전체 로그와 기기별 진단 공유는 별개이며, 앱이 서버 로그를 읽거나 자동으로 진단을 업로드하지 않습니다.

- 진단은 원격 창마다 메모리에 5초 구간을 최대 120개 보관합니다. 입력 접수 시각과 화면 반영을 직접 연결하지 않습니다. 송신 대기와 응답, 상대 앱의 입력 접수, 출력 수신 뒤의 다음 프레임, WebRTC 통계는 각자 측정합니다. 터미널 로그 설정과 독립적이며 키, 본문, 호스트 주소와 오류 원문은 수집하지 않습니다.
- 오류·연결 기록은 최근 10분, 원격 창별 양쪽 합계 100건입니다. 500ms 안에 연속 발생한 코드와 상세 분류가 같은 사건은 한 건으로 합칩니다. 진단 창을 열 때 통계와 기록을 고정하고 두 기기별로 별도 선택한 기록만 파일과 전송에 포함합니다. 메인 프로세스와 안내 서버가 각각 코드, 출처, 경과 시간과 허용 목록에 있는 상세 정보의 형식과 범위를 검사합니다. 서버가 상세 통계와 끊김 상세 및 `diagnosticEvents`를 모두 지원할 때만 `events`를 보냅니다.
- `diagnosticEventDetails`를 알리는 서버에만 사건별 `detail`, `context` 및 내 기록이 선택된 경우의 `environment`를 보냅니다. 기존 서버에는 미리 보기 원본을 유지하고 전송용 복사본에서 새 필드를 제거합니다. 상대 원격 창이 첫 요청에서 `eventDetailsV1`을 알린 경우에만 호스트의 상세 기록을 공유합니다.
- 렌더러는 예외와 처리되지 않은 Promise 거절을 구분하고 고정 분류와 앱 번들의 행·열만 남깁니다. 요청에는 허용한 작업 종류와 오류 코드만 씁니다. 연결 종료 전에 RTC, ICE, 데이터 채널, SCTP 상태와 마지막 수신 간격을 보존합니다. 경로와 왕복 시간은 직전 측정값이고 두 채널 비교는 10초 이내에 완료된 같은 순번의 응답입니다. 주소, 원문, 호출 스택과 파일 경로는 전송하지 않습니다.
- 접속을 받은 앱은 인증된 기기별로 기록을 분리합니다. 첫 `retire`에서 `eventLogV1`을 알린 연결에만 현지 사용자가 승인한 시점의 기록을 한 번 전송합니다. 승인 전후에 동일 연결과 권한을 재검사합니다. 받는 쪽에서는 상대가 직접 기록한 항목만 허용하고 수신 시각을 기준으로 경과 시간을 계산합니다. 새로 공유하면 앞서 받은 상대 기록을 교체합니다.
- 연결이 성립한 뒤 끊어지면 WebRTC 상태를 닫기 전에 읽고 종료 계기별 카운터와 마지막 수신 간격을 기록합니다. 재시도 실패는 처음 끊긴 시각을 덮어쓰지 않습니다. 새 연결에서 첫 작업 공간을 받으면 대기 시간을 기록하며 10분을 넘긴 시간은 제외합니다. 화면 갱신 요청과 구분합니다. 안내 서버가 `diagnosticDetails`와 `diagnosticDisconnects`를 모두 알릴 때만 끊김 상세 항목을 전송합니다.
- 인증된 안내 서버가 `sync.diagnostics === 1`을 알린 경우에만 사용자의 보내기 요청을 처리합니다. 메인 프로세스와 서버는 각자 허용된 항목과 범위를 검사합니다. 서버 저장 확인 전 성공 표시나 자동 재전송을 하지 않습니다. 원격 상대에게 진단 전송 IPC를 노출하지 않습니다.
- 원격 PC가 `deviceUsage`를 지원하면 표시가 켜진 Orbit 창이 직결로 사용률을 구독합니다. 호스트는 모든 창에 대해 3초마다 한 번 CPU 시간 차이와 물리 메모리 여유분을 측정하며 두 정수 백분율만 전달합니다. 마지막 구독을 해제하면 측정을 멈춥니다. 10초간 갱신되지 않은 수치는 숨깁니다. 상단 누적 송수신량의 단위 변환은 표시 전용이며 진단 기록의 KiB 단위를 유지합니다. 오류·지연·종료 시점에 구독 중이고 수신한 지 10초 미만인 값만 메모리의 해당 기록에 붙입니다. 내 기록과 사용률을 따로 선택한 경우에만 파일·서버 전송에 포함합니다. 상대가 공유하는 기록에는 사용률을 허용하지 않습니다.
- 새 안내 서버 시험본을 `PASSPORT_GUIDE_PATH`로 지정해 제품용 시험 폴더를 빌드하고 `node tests/e2e/remote-workspace/network.mjs <로컬-product> --typing --diagnostics`를 실행합니다. 숨김 Chrome과 임시 계정에서 전송 전 서버가 비어 있는지, 지연 표본, 수신 확인, 전송 간격, 권한, 내려받은 JSON과 로컬 저장본의 일치 및 삭제를 확인합니다. 구버전 안내 서버로 빌드한 경우 `--old-guide`를 추가해 전송 억제, 파일 저장과 연결 유지를 확인합니다.
- 양쪽 앱이 진단 공유를 지원하면 위 명령 또는 `--stages`에 `--events`를 추가합니다. 같은 창에서 연결을 끊고 재접속한 뒤 전후 기록과 재연결 시간이 남는지 확인합니다. 원격 창의 공유 요청 차단, 호스트 승인 취소와 일회 공유, 기본 제외, 미리 보기 이후 발생한 사건 제외, 기기별 선택, 오류 원문 제외, 허용하지 않은 필드 거부를 확인합니다. 기본 통계용 서버에는 `--typing --diagnostics --events --basic-guide`로 통계만 도착하는지 검사합니다. 새 서버에서 `--events --include-usage`로 사용률 별도 동의와 해제를, 오류 코드는 받지만 상세 정보를 지원하지 않는 서버에서는 `--events --legacy-events`로 기본 기록 전송과 안내를 검증합니다. 끊김 통계까지만 지원하는 서버에는 `--events --disconnect-guide`로 실행 환경과 사건별 기록이 모두 빠지는지 확인합니다.

- [poyal/passport-server](https://github.com/poyal/passport-server)를 앱 저장소와 같은 상위 폴더에 복제합니다. 개인 계정과 실시간 로그를 지원하는 `feat/remote-workspace`의 대응 버전을 확인한 뒤 **서버 저장소**에서 `npm ci`, `npm run build`를 차례로 실행하면 관리 화면이 포함된 `release/passport-guide.cjs`가 생성됩니다. 실행에는 Node.js 24.x(24.24.0 이상) 또는 26.15.0 이상, 최초 인증서 생성에는 OpenSSL이 필요합니다. [사용자 매뉴얼](../README.md#remote)에서 시작 방법과 권한 범위를 확인하세요. 한 서버에서 여러 계정을 관리할 수 있습니다. 기기 목록과 승인, 접속 이력은 계정별로 분리됩니다. 데이터 폴더는 사용자별 비공개 경로로 지정하고 등록키와 관리 주소를 로그나 Git에 저장하지 않습니다.
- 앱의 일반 빌드·실행·단위 시험에는 서버 저장소가 필요 없습니다. `groups.mjs`와 `build.mjs --product`는 기본적으로 앱 루트 기준 `../passport-server/release/passport-guide.cjs`를 사용합니다. 다른 위치라면 `PASSPORT_GUIDE_PATH`에 신뢰하는 서버 배포 파일의 절대 경로를 지정합니다. 제품 실기 폴더에는 이 파일을 `guide.cjs`로 복사합니다. 변경한 서버를 검사할 때는 서버와 해당 실기 폴더를 다시 빌드합니다.
- 인자는 광고할 주소, TCP 포트, 데이터 폴더 순서입니다. `PASSPORT_BIND`는 바인딩할 로컬 주소입니다. 기본 설정은 STUN을 사용하지 않습니다. `PASSPORT_STUN=self`는 같은 번호의 UDP 포트에서 TLS 접속 중인 승인 기기의 IPv4 출발지에만 [STUN Binding](https://www.rfc-editor.org/rfc/rfc8489.html#section-14.2)을 제공합니다. 별도 서버를 쓰는 경우 `stun:호스트:포트`를 지정합니다. TURN은 지원하지 않습니다. 공인 주소로 전환해도 등록 데이터와 인증서를 유지하고 기기마다 주소를 갱신하세요.
- 안내 경로에서는 고정한 TLS 인증서, 기기별 Ed25519 서명과 이전 등록 기록을 확인합니다. WebRTC 접속 정보는 수신 기기와 연결 시도에 묶어 서명합니다. 직접 연결된 경우에만 구독한 패널의 화면과 후속 출력을 보냅니다. 원격 창은 일반 앱 IPC를 사용할 수 없고 호스트는 원격 작업 목록과 터미널 세대·조작권을 다시 검사합니다. 사용자 설정·인증·친구 편집과 원격 승인 우회 경로를 추가하지 마세요.
- `history: true`를 요청한 1.5.2 방식의 구독은 최대 10,000줄을 포함하고 JSON 크기가 2MiB를 넘으면 이전 줄 수를 절반씩 줄입니다. 호스트의 `progressiveHistory`와 구독의 `progressive`가 모두 참이면 첫 화면에 최근 128줄까지 포함하되 64KiB를 기준으로 줄입니다. 현재 화면은 항상 온전히 보냅니다. 대체 화면에서는 이전 출력 전송을 중단합니다.
- 첫 화면을 그린 뒤 약 300ms 후부터 현재 탭에 보이는 패널을 한 번에 하나씩 처리합니다. 검색·스크롤 중인 패널과 선택한 패널을 우선합니다. 호스트는 일반 버퍼를 64줄 단위로 읽고 자동 줄바꿈 경계를 고려해 길이를 조절합니다. 약 32KiB씩 개별 압축을 시도하고 응답을 기다리는 조각은 3개로 제한합니다. 입력 중에는 수신 속도를 낮춥니다. 탭을 닫거나 숨길 때는 같은 시점에 사라진 패널을 대기열에서 제외한 다음 전송할 패널을 고릅니다.
- 수신 측은 전송 시작 시점에 화면 위쪽에 이미 있는 줄 수와 첫 줄의 위치를 기록합니다. 이전 출력은 화면에 띄우지 않은 xterm에서 해석합니다. 조합과 드래그가 끝나면 두 버퍼가 이어지는 지점을 확인하고 현재 터미널 앞에 빠진 줄만 추가합니다. 실시간 출력은 같은 터미널에서 계속 처리하므로 저장된 커서, 스크롤 영역, 수신 중인 제어 명령이 유지됩니다. 첫 줄이 지워졌으면 해당 기록을 버립니다.
- xterm 6.0.0의 공개 API는 버퍼 앞에 줄을 삽입하는 기능이 없습니다. 내부 버퍼 접근은 [scrollback.ts](../src/renderer/remote/scrollback.ts)에 한정합니다. xterm 변경 시 [이전 출력 시험](../tests/remote-history.test.ts)과 아래 `--selection`으로 줄바꿈, 커서, 선택 위치와 검색 순서를 확인하세요.
- 같은 연결의 탭을 다시 열 때만 패널·세대·열 수와 호스트의 SHA-256이 일치하는 조각을 재사용합니다. 메모리 캐시는 UTF-8 데이터 기준 연결당 32MiB이며 마지막 사용 후 5분이 지나거나 연결이 끊기면 비웁니다. 원격 화면의 이전 출력을 디스크에 저장하지 않습니다.
- 앱 저장소에서 `node tests/e2e/remote-workspace/groups.mjs`는 루프백 임시 그룹 두 개로 등록·해제·키 재발급·오프라인 동기화와 STUN 응답을 검사합니다. `--ui`를 추가하면 설치된 Chrome을 숨김 모드로 열어 기기 수, 이력 필터와 키 발급·취소를 확인합니다. 복사 동작은 시험 페이지 안에서만 확인합니다. `node scripts/test.mjs tests/remote-workspace.test.ts`는 위조·재전송·권한·파일 충돌을 검사합니다. 두 저장소는 `Passport-v1`의 직렬화와 서명 규격을 각각 구현하므로 규격을 바꿀 때는 실제 배포 파일로 상호운용성을 확인합니다.
- 그룹 시험은 같은 등록 정보를 사용하는 두 번째 프로세스가 연결되면 원래 프로세스의 권한이 사라지고, 수동 재접속 시 같은 서명 이력으로 기기 목록이 복원되는지 검사합니다. 보안 저장소 쓰기가 차단돼도 해제된 기기의 권한을 즉시 회수하고 저장소 복구 후 변경을 보존하는지 확인합니다. `node tests/e2e/remote-workspace/groups.mjs --recovery --ui`는 서버 프로세스를 강제 종료하고 동일한 포트와 데이터 폴더로 다시 시작해 앱의 재접속을 확인합니다. 이어서 앱이 서버 응답을 읽지 못하게 해 무응답 감지와 재시도를 검사합니다. macOS 자동 재시작은 서버 저장소의 `npm run test:launchd`로 따로 확인합니다.
- 위의 한 패널 시험과 같이 두 OS의 의존성·도우미와 시험 폴더를 준비합니다. `node tests/e2e/remote-workspace/build.mjs <작업폴더>/product --product`로 만든 `product`를 Mac으로 복사한 뒤 각 플랫폼의 helper를 넣으세요. 이 모드는 시험용 렌더러를 삽입하지 않습니다. Windows에서 `node tests/e2e/remote-workspace/product.mjs <Windows-product> <Mac-SSH-별칭> <Mac-product-절대경로> <Mac-node-절대경로> <Mac-LAN-IPv4> <사용하지-않는-포트>`를 실행합니다. 지정한 Mac 주소에서 해당 번호의 TCP·UDP 포트를 잠시 사용합니다. 제어 경로에 SSH를 쓰고 작업 데이터는 제품의 WebRTC로 전송합니다.
- 시험은 숨김 앱 세 개, Mac의 Chromium 시험 키체인, 격리된 PTY, 시험용 파일 선택 경로, 로컬 SSH와 루프백 쪽지 친구를 사용합니다. 실제 OS 화면 잠금·키체인 잠금·물리 IME·외부 인터넷은 별도 검증 대상입니다. 양쪽 작업 리소스를 회수·정리하고 실제 종료를 확인합니다.
- `product.mjs`의 마지막 인자에 `--inline`을 추가하면 두 기기의 숨김 앱에서 실제 zsh와 Passport Bash를 실행합니다. 양방향 원격 창에서 제안을 수락한 뒤 파일 내용으로 실행 결과와 한글 입력을 대조합니다. Windows Bash는 조작권 회수와 재개, 프로파일 별칭, 줄 중간에서의 방향키 처리도 확인합니다.
- 설치 패키지를 검사할 때는 동일한 소스의 `--product` 시험 도구를 준비하고 `PASSPORT_E2E_EXECUTABLE`에 NSIS에서 추출한 `Passport.exe`의 절대 경로를 설정합니다. `product.mjs`와 `mesh.mjs`에서 SSH로 실행할 Mac 쪽은 `PASSPORT_MAC_E2E_EXECUTABLE`을 설정합니다. 예를 들어 Mac에 `check/product`와 같은 상위 작업 경로의 `Passport.app`이 있다면 `../../Passport.app/Contents/MacOS/Passport`를 씁니다. 상대 경로는 각 Mac의 product 폴더를 기준으로 해석합니다. DMG에서 복사한 앱의 서명과 실행 파일을 확인하고 기존 설치본은 그대로 둡니다.
- 설치본 시험은 숨김 모드에서만 실행합니다. 각 실행 호스트에서 `@electron/asar`로 숨김 모드 지원을 확인하고 실행한 뒤 `app.isPackaged`와 시험 프로필 경로를 검사합니다. Windows 종료 검사도 해당 설치본의 PTY와 내장 런타임 경로를 사용합니다. Mac에서 로컬 네트워크 접근 요청이 나타나면 기기 사용자가 직접 승인해야 합니다. 허용 후 앱을 완전히 종료하고 재실행한 상태에서도 양방향 연결을 확인합니다. 설치 패키지에서 꺼낸 앱의 검사와 운영체제의 실제 설치·업데이트 검사는 구분합니다.
- [전원 관리 실기](../tests/e2e/remote-workspace/power.mjs)는 `node tests/e2e/remote-workspace/power.mjs <로컬-product>`로 실행합니다. 루프백 안내 서버와 숨김 앱 두 개에서 충전 상태·배터리 잔량을 주입하고 깨우기 패킷을 소켓 전송 전에 가로챕니다. 연결이 성립된 수신 세션만 세며 마지막 연결이 닫히면 접속 중 정책을 해제합니다. 배터리 경고와 원격 설정 변경 차단, 깨우기 대기·취소와 상대가 온라인으로 돌아올 때의 접속을 검증합니다. 물리 배터리·실제 네트워크 기상은 별도 확인합니다.
- 전원 정책과 깨우기 대상은 기기별 암호화된 그룹 등록 파일에 저장합니다. 이전 `awake` 값은 전원 연결 정책으로 변환합니다. MAC 주소를 안내 서버·그룹 명단·원격 창에 보내지 않습니다. 깨우기는 로컬 창의 명시적인 요청에 한해 저장 시와 같은 인터페이스·사설 IPv4 서브넷에서 브로드캐스트합니다. 시험용 네트워크를 실제 사무실이나 가정의 장비에 적용하지 마세요.
- [원격 창 시나리오](../tests/e2e/remote-workspace/interface.mjs)는 `node tests/e2e/remote-workspace/interface.mjs <로컬-product>`로 실행합니다. 격리된 프로필에서 테마·최소 창 크기, 보기 전용과 조작권, 파일 위치 변경, 재접속 전후 쪽지 초안과 수신 결과를 확인합니다. 조합 이벤트·수정·150줄 붙여넣기와 해시 비교는 기본 6회입니다. `--performance`를 추가하면 36회 반복하고 6회마다 메모리를 기록합니다. 물리 입력기와 외부 회선은 따로 검사합니다.
- `node tests/e2e/remote-workspace/interface.mjs <로컬-product> --selection`은 접속 전에 일반 터미널에 2,400줄을 출력합니다. 이전 출력이 추가되기 전후로 중복 검색 결과의 순번과 다음 결과 이동, 검색 단축키를 확인합니다. 전체·가로·세로 맞춤에서 스크롤 방향과 자동 확대·축소를 확인하고, 수동 전환 후 창 크기를 바꿔도 글자 크기가 유지되는지 검사합니다. 여러 창 크기에서 실제 글자 범위를 마우스로 선택하고 시험용 클립보드의 결과와 비교합니다. 휠·스크롤바로 첫 줄을 확인하고 재접속 후에도 같은 검사를 반복합니다. 원격지의 화면 위치와 터미널 크기, 입력 해시도 대조합니다.
  - 같은 검사에서 시험용 PTY가 Claude Code와 Codex의 실행·종료 이벤트와 하단 입력줄을 재현합니다. 실행 상태와 화면이 도착하는 순서를 바꿔 상단·하단 정렬, 드래그 선택, 축소 후 Chromium 한글 조합 위치와 넘친 화면의 첫 줄을 확인합니다. 실제 CLI나 운영체제 입력기를 실행하는 검사는 별도입니다.
  - 전체 맞춤에서 기본 간격을 쓸 때는 줄 간격을 1까지 줄이고 셀 너비의 최대 10%를 자간에 더해 가로 여백을 줄입니다. xterm의 실제 셀 크기로 계산하고 원격 PTY 크기와 줄바꿈을 유지합니다. `tests/remote-fit.test.ts`에서 화면 배율, 간격을 지정한 경우, 맞춤 방식 전환 시의 복원을 검사합니다.
  - 호스트는 비활성 탭도 글꼴 적용 후와 Orbit 첫 화면 전송 전에 측정합니다. `screen`과 `size`의 `fontSize`는 해당 패널에 적용된 값입니다. 원본 글자 크기 모드에서 이 값이 없거나 범위를 벗어나면 해당 패널만 전체 맞춤으로 표시합니다. `interface.mjs` 기본 검사에서 원본 탭 최초 선택과 탭별 글자 크기를, `--panes`에서 4개·16개 패널의 개별 확대와 복원을 확인합니다.
  - 하단 여백을 옮긴 뒤에는 일반 버퍼의 같은 실행 기록만 위에 표시합니다. 호스트는 `screen`에 실행 종류와 현재 화면 첫 줄을 기준으로 한 시작 위치(`agentStart`)만 추가합니다. 시작 위치가 없는 호스트에서는 연결 뒤 쌓인 출력으로 제한합니다. 대체 버퍼와 마우스 추적 모드에서는 확장을 해제합니다. `remote/history-view.ts`는 xterm 6의 DOM 표시·선택·스크롤에만 추가 행을 적용합니다. xterm을 변경하면 연속된 한글 행의 번호, 경계를 가로지르는 복사, 조합 위치, 검색·휠·스크롤바, 읽는 중의 새 출력, 재접속, 화면 다시 그리기와 기록 삭제를 양쪽 OS에서 확인합니다.
  - 외형 패널이 옆에 붙는 창과 터미널 위에 겹치는 창을 모두 검사합니다. 글꼴 변경 시 xterm이 원격 행 수로 DOM을 다시 만들므로 확장한 행 수와 스크롤바의 픽셀 위치를 함께 맞춥니다. 이전 출력을 읽을 때는 보이던 첫 줄을, 실시간 출력에서는 하단 입력줄을 유지합니다. 위쪽·오른쪽 여백에서의 세로 휠은 일반 버퍼에만 적용하고, 본문 휠은 xterm이 처리합니다.
- 같은 명령의 `--panes` 모드는 4분할과 16분할에서 패널마다 한글 800줄을 출력한 뒤 접속합니다. 접속 요청부터 첫 화면 확인까지의 시간과 모든 패널의 조작권 획득까지의 시간을 따로 기록합니다. 집중 보기와 분할 복원 후 각 패널에서 한글 명령 결과와 첫 줄 검색을 확인합니다. 패널 수에 따라 지연이 급증하면 xterm의 글자 폭 측정 중 발생하는 스타일 재계산 시간을 확인하세요. 다른 화면에 쓰이는 CSS도 `:has(...)` 뒤에 `> :not(...)`처럼 광범위한 자식 선택자를 붙이면 영향을 줄 수 있습니다.
- 위 `product.mjs` 명령 끝에 `--history`를 추가하면 Windows와 Mac 양쪽에 색상을 바꾼 한글 9,900줄을 미리 출력합니다. 양방향으로 접속해 입력 반영, 첫 줄과 마지막 줄 검색, 포커스 유지, 수신한 입력의 해시를 검사합니다. `tests/remote-history.test.ts`에서는 12MiB가 넘는 기록과 전송 도중의 추가 출력, 중단과 재시도, 캐시 만료 및 1·4·16개 패널의 처리 순서를 검사합니다.
  - 이미지 검사는 시스템 클립보드를 건드리지 않고 붙여넣기 이벤트를 보냅니다. 손상된 이미지와 뒤따른 입력이 폐기되는지, 여러 블록으로 보낸 PNG의 크기와 원격 PTY에 전달된 경로·설명 순서가 맞는지 확인합니다. Windows에서는 다운로드 보호 표시도 대조합니다.
  - 기본 창과 Orbit의 왼쪽 작업 목록 순서를 대조하고 탭 이름 변경, 우클릭 편집, 분할 경계 조절, 탭 분리와 재배치, 여러 창 사이의 이동을 검사합니다. 재배치 전후의 세션 세대와 터미널 출력을 함께 확인합니다. 원격 창의 외형은 해당 창 안에서만 관리합니다.
- [안내 서버 화면 검사](../tests/e2e/remote-workspace/guide-ui.mjs)는 `node tests/e2e/remote-workspace/groups.mjs --accounts --ui --recovery`로 계정 분리와 복구도 함께 확인합니다. 밝은 테마와 어두운 테마, 여섯 가지 너비에서 현황과 실시간 로그를 확인합니다. 시험 페이지에만 가상 로그 500건을 넣고 반복 갱신 때 행 재사용과 읽던 위치 유지를 검사합니다.
- [재접속과 단절 검사](../tests/e2e/remote-workspace/reliability.mjs)는 `node tests/e2e/remote-workspace/reliability.mjs <로컬-product>`로 실행합니다. 숨김 프로필 세 개에서 호스트의 종료 통지 한 건을 지연시키고 즉시 재접속, 별도 창·다른 기기의 조작권 유지, Enter 직후 단절, 업로드·다운로드 중단과 처음부터 재전송을 확인합니다. 실제 어댑터는 유지하고 시험 연결에만 WebRTC 연결 끊김을 주입합니다. 안내 서버만 정지했을 때는 등록 해제 비활성화, 호스트의 조작권 회수와 연결 끊기, LIVE 해제 및 원래 터미널 유지를 확인합니다.
- [패킷 손실 검사](../tests/e2e/remote-workspace/network.mjs)는 `node tests/e2e/remote-workspace/network.mjs <호스트-product> [조작기-product]`로 실행합니다. 두 임시 프로필이 같은 기기의 루프백 소켓만 거치도록 시험용 ICE 후보를 제한합니다. 1.8초 동안 100% 차단해 수신이 멈추는지 먼저 확인합니다. 이후 양방향 지연, 순서 변경과 패킷 손실을 주고 한글 조합·수정·150줄 붙여넣기 결과를 매번 해시로 비교합니다. 일반 9초 기준 초과를 기록하고 같은 입력의 도착을 최대 40초까지 기다립니다. 실제 외부망 수치와 구분합니다. 두 번째 경로를 주면 서로 다른 빌드를 조합합니다. UDP 바이트 수는 전체 차단 확인 뒤부터 마지막 입력 확인 후 900ms까지 양쪽 루프백이 받은 패킷의 본문 합계입니다. 손실·재전송·유지 신호를 포함하고 IP·UDP 헤더와 안내 서버 트래픽은 제외합니다.
- `network.mjs <로컬-product> --recovery`는 두 격리 앱 사이의 UDP를 1·3·5·10·20초 동안 양방향으로, 5초씩 각 한 방향으로 차단합니다. STUN도 차단합니다. 기존 연결과 새 연결을 구분하고 실제 ICE 재협상, PTY 실행 식별자, 입력 해시와 중단 중 입력 폐기를 확인합니다. `--trace-ice`를 추가하면 SDP 없이 상태 전이 시각을 기록합니다.
  - `--recovery-files`는 업로드와 다운로드 도중 각각 5.5초 차단 후 파일 크기와 SHA-256을 비교합니다. `--recovery-files-10`은 각각 10초씩 양방향 통신을 차단하고 입력 중지, 기존 세션 유지, 파일 무결성을 확인합니다. 여기에 `--restore-lag`를 더하면 경로 복구 직후 2초간 왕복 지연을 180ms로 설정합니다. `--recovery-controls`는 두 탭을 유지한 채 기존 UDP 경로를 폐기하고 새 포트로 전환합니다. Windows에서는 루프백 IP도 바꿉니다. 시험 앱의 절전·복귀 이벤트, 호스트 연결 종료와 등록 해제를 확인합니다. `--recovery --offline-stop`은 안내 서버와 직결이 모두 중단된 동안 호스트가 끊은 연결의 자동 복구를 거부하고 수동 재접속을 확인합니다.
  - 양쪽에서 기능을 알린 연결은 2초 간격으로 응답을 확인합니다. 응답 대기가 4초를 넘기거나 ICE 단절을 감지하면 입력을 멈춥니다. 응답만 멈추면 감지 후 5초, ICE 단절이 확인되면 감지 후 8초가 지나서 조작기만 서명된 기존 세션에서 새 ICE 경로를 제안합니다. ICE 실패가 발생하면 바로 제안합니다. ICE 연결이 먼저 복구되고 기기 연결 상태가 한 이벤트 늦게 갱신돼도 재협상을 시작하지 않습니다. 기본 대기는 장애 감지 후 10초이고 실제 ICE 단절을 감지한 호환 기기는 경로 복구 알림을 12초까지 기다립니다. ICE 경로가 복구되면 불필요한 재협상을 피하고 처음 돌아온 시점부터 최대 28초, 장애 감지부터 최대 30초까지 순서가 보장된 데이터 채널의 응답을 기다립니다. 경로가 다시 바뀌어도 이 기한을 연장하지 않습니다. 복구가 확인되지 않으면 기존 연결을 종료하고 다시 접속합니다. 경로 변경 중에도 파일·화면 프레임의 순서와 대기 한도를 유지합니다. 입력 재개 전에는 새 왕복 응답과 작업 공간 응답을 모두 확인합니다.
- `network.mjs <호스트-product> --boundaries`는 손실 주입을 해제하고 한영 혼합·결합 문자·압축률이 낮은 텍스트와 정확히 4MiB인 입력에 이어 Enter를 즉시 보냅니다. 1바이트 초과 거부 후 정상 입력과 활성 기기 등록 해제 후 재접속 차단도 대조합니다. Windows에서는 저장소 루트에서 실행하고 Rust 콘솔 수신기를 빌드하도록 `PASSPORT_RUSTC` 또는 `rustc`를 준비합니다. 이 시험은 다른 GUI 부하 검사와 순서대로 실행합니다.
- 원격 전송은 양쪽에서 준비 신호 `2`를 교환했을 때만 작은 JSON 요청을 한 프레임으로 보냅니다. 1~256KiB의 붙여넣기·화면·출력만 개별적으로 압축하고, 결과가 작아지면서 16KiB에 들어갈 때만 압축본을 사용합니다. 나머지 큰 메시지와 이전 버전 상대는 기존 길이와 조각을 유지합니다. 압축·해제와 다음 요청은 도착 순서를 지킵니다. 일반 텍스트는 첫 입력을 즉시 보내고 같은 조작권에서 5ms 이내에 이어진 일반 문자만 묶습니다. 제어키와 붙여넣기 전에 먼저 비우고 조작권 상실이나 단절 시 미전송 입력을 버립니다.
- 위 `product.mjs`의 마지막 인자 뒤에 `--reliability`를 추가하면 Mac에서 Windows로 조합·붙여넣기 8회를 반복한 뒤 두 기기 사이에서 [64 MiB 이상 파일의 단절과 해시](../tests/e2e/remote-workspace/transfer-check.mjs)를 확인합니다. `--echo`는 입력을 40회 반복합니다. `--soak 35`는 [35분 동안](../tests/e2e/remote-workspace/soak.mjs) 5초 간격으로 원격 PTY에 합성 문자열을 보내고 창을 재개방합니다. 양쪽 Electron 프로세스의 작업 집합 합계·유형별 메모리·메인 프로세스의 JS 힙과 CPU를 30초마다 표본 추출합니다. 보기 창을 닫을 때마다 창과 웹 콘텐츠 수가 연결 전으로 돌아오는지 확인합니다. 트래픽은 보기 창의 선택된 WebRTC 후보 쌍 통계이고 지연은 키 입력 요청부터 원격 바이트 수가 화면에 반영될 때까지입니다.
- [MacBook 현장 시험](../tests/e2e/remote-workspace/air.mjs)은 Mac의 독립된 `--product` 빌드에 이 파일을 복사하고 시험용 HOME·TMPDIR에서 실행합니다. 기본 `node air.mjs`는 숨김 모드로 모의 CLI를 사용합니다. 사용자가 실제 화면과 계정 사용을 요청한 경우에만 `PASSPORT_AIR_HOME`에 실제 로그인 홈을 지정하고 `node air.mjs --show`로 충전기 전환, 재접속 후 물리 한글 입력과 Claude Code 단일 응답을 확인합니다. `--show --ime-only`는 충전기 전환이나 Claude 실행 없이 물리 입력을 재검사합니다. `--claude-only`는 숨김 모드에서 자동 입력 후 실제 Claude를 호출합니다. 실제 호출은 계정 사용량이 발생합니다. 사용자 IME 입력은 지정된 두 글자와 편집 키만 판별하고 임시 프로필은 종료 시 삭제합니다.
- 보기 창이 이미 종료된 직결의 식별자만 로컬 메모리에 최대 48개·60초 동안 유지합니다. 같은 상대에게 새로 직결한 뒤 첫 작업공간을 받으면 패널 구독 전에 종료 목록을 보냅니다. 수신 측은 첫 요청에서만 현재 연결과 다른 동일 기기의 수신 연결을 정리합니다. 새 창에 이전 조작권이나 미확인 입력은 전달하지 않습니다.
- 인증된 원격 창은 각 패널의 첫 `screen`을 받은 직후 해당 스트림에 한 번만 `take`를 요청합니다. 요청과 일치하는 조작권과 성공 응답을 모두 받아야 입력을 허용합니다. 분할된 각 패널에도 같은 규칙을 적용하고, 늦은 응답이 검색창이나 다른 패널의 포커스를 가져가지 않게 합니다. 다른 창이 사용 중이면 **입력 재개**로 재시도합니다. 원본의 조작권 회수는 원격 창에서 패널 ID와 세대로 기억합니다. 탭 전환이나 네트워크 재연결로 회수 상태를 해제하지 않습니다.

- [세 기기 동시 접속](../tests/e2e/remote-workspace/mesh.mjs)은 `product.mjs` 대신 `mesh.mjs`를 지정하고 같은 인자 뒤에 두 번째 Mac의 SSH 별칭, product 절대 경로, Node 절대 경로를 추가합니다. 안내 서버는 첫 번째 Mac에서 실행합니다. 세 기기를 고리 모양으로 동시 연결한 뒤 방향을 바꿔 여섯 경로에서 입력 해시를 비교합니다. 서버가 멈춘 동안 기존 연결은 입력을 계속 받고 새 접속은 거부해야 합니다. 같은 서버를 다시 시작하고 조작 창 렌더러 종료·기기 회수·조작권 충돌도 확인합니다.
- `mesh.mjs`는 기본으로 내장 STUN을 씁니다. 마지막에 `--external-stun`을 추가하면 Cloudflare STUN으로 주소를 확인하고 실제 앱이 연결 경로를 선택합니다. `--lan-only`는 같은 외부 STUN을 사용하면서 시험 렌더러가 상대 SDP를 적용할 때 사설 IPv4의 `srflx` 후보만 남깁니다. 두 옵션 모두 외부 STUN에 시험 기기의 IP와 포트가 전달됩니다. 후자는 다른 연결 후보를 제거한 진단이므로 일반 접속 결과와 따로 기록합니다. 특정 방향에서 실패하면 두 기기의 로컬 네트워크 접근과 해당 실행 파일에 적용되는 수신 규칙을 확인합니다.
- [내부망 후보](../src/main/remote/lan.ts)는 서명이 검증된 제안에 응답할 때 수집합니다. 안내 서버 연결에 쓰인 자기 사설 IPv4에서만 임시 UDP 소켓을 열고 같은 주소의 요청에만 답합니다. 수집이 끝나거나 연결이 폐기되면 즉시 닫고 최대 수명은 6.5초입니다. 두 SDP에서 공통으로 확인된 외부 IPv4가 없으면 추가한 사설 주소를 서명 전에 제거합니다. 주소 일치 여부는 기기 승인이나 인증에 쓰지 않습니다.
- `reliability.mjs <로컬-product> --extended`는 시험 서버와 직결을 함께 끊고 55초 후 같은 그룹의 서버를 재시작합니다. 자동 재접속 후 조작권을 다시 요청하고 원래 PTY와 입력 해시를 대조합니다. 기본 재시도 간격은 1·2·4·8·12·15·15·15초입니다. 네트워크 복구 이벤트가 재시도를 앞당길 수 있으며 시도마다 소요되는 접속 시간은 별도입니다. `--long-outage`는 재시도 8회를 소진하고 네트워크 복구 대기 상태가 표시된 뒤에 서버를 재시작합니다. 연결이 복구돼도 기존 조작권이나 미전송 키를 재사용하지 않습니다. 명시적으로 접속을 끊은 뒤에는 서버와 OS의 온라인 알림이 와도 다시 붙지 않아야 합니다.
- `reliability.mjs <로컬-product> --guide-expiry`는 격리된 호스트에서만 시간 경과와 복귀를 모의합니다. 등록 상태 확인이 5분간 실패하면 양쪽 앱이 각자 직결을 종료합니다. 유예 중 입력, 복구 후 새 조작권 요청, 원래 프로세스와 입력 해시를 확인합니다.
- `reliability.mjs <로컬-product> --long-outage --concurrent`는 두 기기가 같은 패널을 보는 동안 임시 안내 서버를 두 번 재시작합니다. 직결 유지와 조작권 충돌을 확인한 뒤 두 연결을 함께 끊습니다. 재시도를 소진한 두 창이 자동 복구되면 동시에 조작권을 요청해 한 곳만 입력할 수 있는지 확인하고 원래 프로세스와 입력 해시를 대조합니다.
- 이미 연결된 직결 세션이 끊기면 현재 안내 서버 연결에 응답 확인을 한 번 보냅니다. 여러 창에서 함께 끊겨도 같은 확인 요청을 공유하고, 2초간 응답이 없으면 이전 소켓을 닫습니다. 주기 검사는 4초 간격이며 마지막 응답으로부터 12초 이상 지나면 연결을 갱신합니다. 안내 서버 재접속 대기는 1·2·4·8초 순으로 늘리고 이후 12초를 유지하며, 동시 재시도를 줄이기 위해 매번 0~249ms를 더합니다. 인증이나 승인 대기 확인에 성공하면 처음부터 다시 계산합니다. 상대 기기가 온라인으로 돌아오면 재시도 대기 중인 창이 즉시 연결을 시도합니다. 접속 요청을 보낸 뒤 응답을 기다리던 중 어느 한쪽의 안내 서버 연결이 바뀌면, 서명을 검증한 기기 목록과 양쪽의 새 연결 정보를 확인하고 해당 요청만 교체합니다. 이미 응답을 받은 협상과 사용 중인 직결은 유지합니다. `groups.mjs --recovery`에서 정상 응답, 단방향 무응답, 기존 주기 검사와 권한을 회수한 기기의 재접속 차단을 구분해 검사합니다.
- [회선 전환 중 응답 유실 검사](../tests/e2e/remote-workspace/route-change.mjs)는 `node tests/e2e/remote-workspace/reliability.mjs <로컬-product> --route-change`로 실행합니다. 숨김 앱 두 개에서 첫 응답 한 건을 누락시키고 호스트 또는 조작기의 안내 서버 연결을 갱신합니다. 양쪽 모두 요청이 한 번만 교체되고 갱신 시작 후 10초 안에 원격 화면이 복구되는지 확인합니다. 원래 터미널과 입력 해시, 첫 접속, 협상 중인 연결과 기존 조작권 유지, 등록 해제 후 재시도 중단도 확인합니다. 10초는 격리 시험에서 이전 15초 대기를 검출하기 위한 기준입니다. 실제 회선 전환 시간은 별도로 측정합니다.
- [프로세스 재시작](../tests/e2e/remote-workspace/crash.mjs)은 `node tests/e2e/remote-workspace/crash.mjs <로컬-product>`로 실행합니다. 루프백 호스트는 살려 두고 일회용 프로필 경로를 대조한 뒤 조작 앱의 실제 메인 프로세스만 세 번 강제 종료합니다. 재가입 없이 기존 등록, 자동 입력 준비, 입력 원문과 원격 PTY를 확인합니다. 시험 중 강제로 종료한 앱을 정상 종료 통계에 넣지 않습니다.
- 연결 종료 신호는 등록 기기가 상대·연결 ID·상대의 일회용 연결값과 함께 서명하며 작업 데이터가 없습니다. 호스트는 보낸 기기와 ID가 일치하는 수신 연결만 닫습니다. 안내 서버가 끊겼거나 조작 앱이 갑자기 종료되면 다음 직결의 첫 요청에서 최근에 닫은 연결 ID와 앱 실행별 난수를 대조합니다. 같은 기기의 이전 실행과 종료된 창만 정리하며 조작권은 새로 요청합니다.

#### Orbit 조작 기기의 잠금 복귀

- `npm run build:helper`와 `npm run build`는 `native/owner-auth`를 해당 OS에서 Node-API 모듈로 빌드합니다. Windows 11 SDK의 C++/WinRT 헤더와 macOS의 LocalAuthentication 프레임워크를 각각 사용합니다. 시스템 인증은 접속하는 기기의 메인 프로세스에서 실행하고 설치본은 자체 리소스에서만 모듈을 읽습니다. OS 인증 실패와 모듈 누락은 접속 거부로 처리합니다.
- 원격 창을 처음 열 때, 연결키 발급·승인·등록 해제 시 인증합니다. 사용자가 선택한 재접속 예외는 로컬 등록과 상대 기기 ID에 묶어 프로세스 메모리에만 보관하며 관리 작업에 적용하지 않습니다. 잠금 시 열려 있는 뷰어 렌더러를 폐기하고 진행 중인 인증과 재접속 예외를 무효화합니다. 잠금 해제 시 새 창의 인증이 끝난 후에만 직결을 시작하고 조작권은 자동으로 새로 요청합니다. 원격지 PTY와 이 PC로 들어오는 연결은 유지합니다.
- `node tests/e2e/remote-workspace/reliability.mjs <로컬-product> --owner-auth`는 격리된 앱의 Playwright 메인 프로세스에서만 시스템 인증 모듈의 응답을 대체합니다. 인증 취소, 수단 부재, 재접속 예외와 해제, 관리 작업 재인증, 화면 잠금 후 직결 차단, 원본 PTY 유지를 검사합니다. 실제 OS 인증 UI와 물리 잠금은 별도 확인합니다.
- 화면 잠금 없는 절전 복귀·창 복원 시 최소화되지 않은 Orbit 창만 다시 그립니다. 창 활성화는 로컬 표시만 갱신합니다. 기존 xterm과 원본 PTY를 유지하고, 두 애니메이션 프레임을 거친 응답이 1.5초 안에 오지 않으면 메인 프로세스가 한 번 더 그리기를 요청합니다. 이 응답은 실제 모니터 표시 여부까지 보장하지 않습니다.
- 연결된 작업공간에는 상태 변경이 없는 `probe`를 보내고, 5초 뒤에도 응답이 없으면 한 번 더 보냅니다. 1.5.1의 미지원 응답도 수신 확인으로 처리합니다. 추가로 7초 동안 두 확인 요청 및 이후에 보낸 작업 요청에 모두 응답이 없을 때만 해당 직결을 닫고 재시도합니다. 키 입력, 탭 추가, 조작권 요청을 재전송하지 않습니다.
- `node tests/e2e/remote-workspace/reliability.mjs <로컬-product> --viewer-recovery`는 격리한 두 앱에서 잠금 없는 복귀 신호를 주입합니다. 프레임 처리 지연과 작업 요청 무응답을 분리해서 검사하고, 복구 상태 표시, PTY 세대·프로세스·입력 해시, 조작권 유지, 재접속 후 자동 입력 준비, 원본에서 회수한 패널의 차단 유지와 새 탭 생성을 확인합니다. 실제 OS 잠금과 디스플레이 전원 전환은 별도 실기 대상입니다.
- `node tests/e2e/remote-workspace/reliability.mjs <로컬-product> --typing`은 시험용 터미널에서 키 입력, WebRTC 전송, 요청 응답, 출력 수신, 화면 텍스트 변경을 같은 뷰어 시계로 측정합니다. 한글 조합 직후 연속 문자와 편집키를 입력해 원본 PTY의 수신 해시를 대조하고, 보기 전용 입력·붙여넣기와 호스트 직접 입력에 따른 조작권 회수 안내를 확인합니다. 실제 모니터에 표시되기까지의 시간은 별도 실측이 필요합니다.
- `node tests/e2e/remote-workspace/network.mjs <로컬-product> --typing`은 루프백의 일시 단절, 왕복 80ms 지연과 0%·2% 손실에서 같은 지표와 입력 순서를 확인합니다. 시험 연결의 패킷만 지연하거나 버립니다.
- `node tests/e2e/remote-workspace/network.mjs <로컬-product> --stages`는 연결 확인을 유지한 데이터 유실, 호스트 메인 프로세스 정지, 호스트 송신 대기, 데이터그램 1개 유실을 각각 재현합니다. 진단 창의 상세 표시, 입력 무결성, 접수·다운로드·삭제를 확인합니다. 상세 진단을 지원하는 안내 서버 빌드가 필요합니다. 기본 통계만 지원하는 안내 서버에는 `--typing --diagnostics --basic-guide`를 사용합니다.
- 입력의 마지막 프레임을 받은 상대 창에서 응답을 전송하기 직전까지의 경과 시간만 돌려줍니다. 기기 사이의 절대 시각은 비교하지 않습니다. 5초 구간별 최장 응답에 해당하는 처리 시간만 짝지어 저장합니다. 호스트가 `timingV1`을 알린 뒤에만 비교 채널을 열며 입력 직후 5초 동안 최대 초당 두 번, 그 외에는 5초 간격으로 번호만 보냅니다. 두 채널은 같은 WebRTC 연결을 공유합니다.
- `node tests/e2e/remote-workspace/reliability.mjs <로컬-product> --device-files`는 숨긴 두 앱에서 양방향 드래그, 다중 선택, 폴더 복사, 충돌 처리, 대기열 취소와 재시도, 단일 파일 전송 중 단절 및 64MiB 이상 파일의 왕복 해시를 검사합니다. 시험용 폴더 선택 경로와 DOM 드래그 이벤트를 사용합니다.
- 일반 창과 Orbit은 파일 패널과 대기열 UI를 공유합니다. Orbit에서 선택한 이 기기의 폴더는 해당 창과 연결에 한정하며 연결 종료 시 접근 권한을 해제합니다. 두 기기 간 복사는 기존 파일 전송 채널에서 한 작업씩 처리하고, 원격지 PC와 등록 서버 간 복사는 원격지의 전송 대기열을 사용합니다.

#### Mac 잠금과 크롬 원격 전송량 실기

[실기 스크립트](../tests/e2e/remote-workspace/live.mjs)는 위의 `--product` 빌드와 접속 인자를 사용합니다. Windows에서 `node tests/e2e/remote-workspace/live.mjs <Windows-product> <Mac-SSH-별칭> <Mac-product-절대경로> <Mac-node-절대경로> <Mac-LAN-IPv4> <사용하지-않는-포트> <hidden|desktop|locked|tui>`를 실행합니다. Mac에 Python 3와 Git이 필요하며, 지정한 Node 옆의 `codex`가 로그인돼 있어야 합니다. **실제 계정의 사용량이 발생합니다.** `tui`는 11건을 전송하고 나머지 모드는 `codex exec --ephemeral`로 1건을 전송합니다. 계정 정보와 Chrome 원격 PIN은 수집하지 않습니다.

- [Claude 대화형 화면](../tests/e2e/remote-workspace/claude.mjs)은 같은 명령의 마지막 모드로 `claude`를 지정합니다. Codex는 필요하지 않습니다. Mac 로그인 계정의 `~/.local/bin/claude`와 GUI 세션이 필요합니다. 앱은 숨김 모드로 실행하며 [일회용 실행 항목](../tests/e2e/remote-workspace/claude-host.sh)은 작업 폴더 안에서만 만들고 종료 시 해제합니다. 폴더와 Node 경로에는 영문·숫자·마침표·밑줄·하이픈을 사용합니다. 신뢰 확인은 직접 만든 빈 시험 폴더에 한정합니다.
- 실제 계정 사용이 허용된 경우에만 실행합니다. `claude --smoke`는 질문을 제출하지 않고 초안 편집·재접속·취소를 한 번씩 검사합니다. `claude`는 30분간 도구·MCP·프롬프트 기록을 끄고 한글 질문 7회, 혼합 150줄 붙여넣기 2회, 초안 수정·취소 54회, 창 재접속 5회를 진행합니다. 프로세스와 세션 세대, 응답 표식, 처음 보낸 단어의 재현을 확인합니다. 송수신량은 조작권 획득 이후 연결별 WebRTC 카운터 증분을 더합니다. Claude의 서비스 통신이나 화면에 넣은 모든 문자의 원문 일치까지 측정하지는 않습니다.
- Windows의 종료 검사는 같은 설치 경로에서 새로 시작한 터미널 프로세스를 모두 대조합니다. 같은 실행 파일을 쓰는 실기는 순서대로 실행하세요.
- `crash.mjs <로컬-product> --repeat-input`은 프로세스 종료 없이 조합 취소 직후 한글·영문·이모지 입력과 Backspace를 200회 반복합니다. `reliability.mjs <로컬-product> --local-input`은 로컬에서 한글 조합 직후 영문 입력을 500회 대조합니다. 전원 검사의 잠금·절전·복귀는 시험 프로세스에 주입한 이벤트이며 실제 OS 잠금과 구분합니다.

- `hidden`은 두 시험 앱을 숨겨 Codex 응답, 로컬 터미널과 루프백 SSH의 한영 입력·150줄 붙여넣기를 대조합니다.
- `desktop`은 사용자가 실제 화면 비교를 요청했을 때만 사용합니다. Mac 시험 창을 표시하고 Windows의 크롬 원격 데스크톱에서 해당 Mac에 접속합니다. `WAITING_FOR_CHROME` 이후 창이 보이면 Windows에서 `New-Item -Path '<Windows-product>/chrome-ready' -ItemType File -Force`로 이번 실행의 준비를 알립니다. 시험이 끝날 때까지 화면 조작을 멈춥니다. 입력은 Passport에서만 발생합니다. 두 앱의 Mac `nettop` 송수신 합계를 비교하고 초기 접속과 유휴 구간은 따로 기록합니다. 소켓 변화나 WebRTC 전송량 누락으로 실패한 구간은 폐기합니다.
- `locked`는 사용자가 Mac을 직접 잠근 뒤 실행하거나 `WAITING_FOR_LOCK`에서 3분 안에 잠급니다. 잠금 표시 두 가지를 확인하고 입력·보기 창 종료·4초 대기·재접속 후 세 작업을 검사합니다. 잠금 전환과 이미 잠긴 상태에서 시작한 시험을 구분합니다. 시험은 화면 잠금을 해제하지 않습니다.
- [`tui` 장시간 시험](../tests/e2e/remote-workspace/tui.mjs)은 30분간 하나의 대화형 Codex를 유지합니다. Mac의 새 비공개 시험 디렉터리에만 설정과 대화 기록을 만들고 기존 파일 로그인을 심볼릭 링크로 참조합니다. 한영 입력·수정, 150줄 붙여넣기 두 번, 응답 도중과 초안 편집 중 보기 창 닫기·재접속을 검사합니다. 질문 원문의 SHA-256을 시험 대화의 수신 기록과 대조하고 답변별 표식과 마지막 답변의 첫 요청 기억 여부를 확인합니다. `control blocked`는 첫 조작 요청 실패입니다. 이전 창이 사라진 뒤 재시도가 성공해도 최초 실패를 따로 보고합니다. 연결별 WebRTC 카운터 차이를 합산하며, 첫 화면을 받기 전의 전송량과 연결 사이 공백은 제외합니다.

**키체인 확인**에는 별도의 [Mac용 검사](../tests/e2e/remote-workspace/keychain.mjs)를 사용합니다. 실제 계정의 HOME을 유지한 채 Mac에서 `node <Mac-product-절대경로>/keychain.mjs --locked-login <사용하지-않는-포트>`를 실행합니다. 해당 실행 세션에서 기본 로그인 키체인의 잠금 상태를 먼저 확인합니다. 이 검사는 사용자 키체인을 잠그거나 해제하지 않습니다.

- Playwright의 Electron 실행기는 시험 키체인을 강제로 사용합니다. 로그인 키체인 검사는 Electron을 직접 실행해 모의 스위치가 없는지 확인하고 제품의 `Group`과 `safeStorage`로 새 등록을 시도합니다. 거절 시 시험 프로필에 기기 파일이 없어야 합니다.
- [임시 키체인 시험](../tests/e2e/remote-workspace/private-keychain.mjs)은 독립된 macOS 키체인을 만들고 두 시험 기기를 루프백 안내 서버에 등록합니다. 제품의 `Group`에 시험용 저장소를 연결해 실제 키체인 잠금 뒤 서명 교환, 기기 키 읽기와 설정 쓰기 거절, 등록 데이터 유지, 해제 뒤 재시작을 검사합니다. 일반 앱의 GUI 로그인 세션과 SSH 세션의 키체인 상태는 구분합니다. 종료할 때 임시 키체인을 삭제하고 검색 목록이 그대로인지 확인합니다.

잠자기를 확인할 때는 `pmset -g assertions`와 `pmset -g log`를 함께 확인합니다. 화면 잠금, 본체 잠자기, 네트워크에 반응하는 부분 기상(DarkWake), 일반 기상을 구분합니다. 준비용 `caffeinate` 등 외부 절전 방지가 켜진 구간은 Passport 자체의 절전 방지 검증에서 제외합니다. 각 시험이 끝나면 양쪽의 시험 프로세스와 포트를 확인하고 작업에 만든 준비 파일, 시험 빌드, 의존성과 임시 프로필을 정리합니다.

## E2E 실행과 작성

Windows에서 WebRTC 시험을 반복할 때는 프로젝트에 설치한 Electron의 고정 경로를 재사용합니다. 매번 다른 작업 폴더에서 `electron.exe`를 실행하면 Windows 방화벽이 새 프로그램으로 인식해 네트워크 액세스를 다시 물어볼 수 있습니다. 프로필과 빌드 결과는 계속 격리합니다. 별도 작업 복사본을 쓸 때는 두 Electron의 버전과 실행 파일 해시가 같은지 확인하고, 시험 프로세스에만 원본 프로젝트의 `node_modules/electron/dist` 절대 경로를 `ELECTRON_OVERRIDE_DIST_PATH`로 전달합니다. 패키지 검사는 검증 대상 실행 파일을 그대로 사용합니다. 알림을 줄이기 위해 방화벽 설정이나 예외 규칙을 변경하지 않습니다.

GUI 시험 소스는 **`tests/e2e/` 하나**입니다. 릴리즈는 같은 시험을 소스 앱과 최종 설치 파일에서 각각 실행합니다. `tests/release.test.mjs`는 manifest·해시·GUI 판정·게시 정책을 검사하는 Node 회귀 시험이며 별도의 GUI E2E가 아닙니다.

로컬 E2E 기본은 `hidden`입니다. 창 생성부터 표시·네이티브 포커스를 막으며 일반 Playwright 입력은 계속 검사합니다. 숨김 모드도 Electron 데스크톱 세션은 필요합니다. 사용자가 창 표시·실제 데스크톱 검사를 **명시적으로 요청한 경우에만** 다음 모드를 사용합니다.

| 모드 | 명령 | 의미 |
| --- | --- | --- |
| hidden | `npm run test:e2e` | 표시·네이티브 포커스 없이 일반 GUI 검사 |
| passive | `npm run test:e2e:show` | 창 표시, 네이티브 포커스 차단 |
| desktop | `npm run test:e2e:desktop` | `@desktop` 실제 포커스·클립보드 검사 |

빌드된 앱에는 `node scripts/e2e.mjs [--show 또는 --desktop] <spec>`을 사용할 수 있습니다. `PASSPORT_E2E_EXECUTABLE`에 검증할 패키지의 실행 파일 절대 경로를 지정하면 격리 데이터로 그 앱을 검사합니다. 숨김 모드를 지원하지 않는 예전 바이너리는 실행 전에 거부하며 자동으로 창 표시 모드로 바꾸지 않습니다. 설치된 사용자 앱을 임의로 교체하지 않습니다.

Windows 숨김 검사는 Electron의 [offscreen 렌더링](https://www.electronjs.org/docs/latest/tutorial/offscreen-rendering)을 사용합니다. Chromium 152는 표시되지 않는 Windows 창에서 프레임 표시 시각을 기다리는 TextRecord를 계속 보관하므로, 숨김 상태에서도 렌더링이 완료되는 대상을 제공합니다. 일반 창과 원격 창 모두 숨김 시험에서 공유 텍스처를 사용하고 `paint` 이벤트로 전달된 텍스처를 즉시 해제해 프레임별 CPU 이미지 복사 비용을 줄입니다. 오프스크린 창은 보이지 않는 네이티브 테두리도 제거해 150% 배율에서 콘텐츠와 렌더러 크기가 1px 달라지는 것을 막고, GUI에서 정확한 너비·높이를 확인합니다. 메모리 상한·하이라이트·출력량은 그대로 검사하고 강제 GC를 사용하지 않습니다. 표시 창과 실제 데스크톱 검사는 일반 렌더링을 사용하며, 숨김 검사 결과를 물리 화면의 표시 지연으로 해석하지 않습니다.

### 앱 재사용과 복구 계약

Playwright worker는 1개이며 `fullyParallel: false`입니다. 각 파일은 독립 실행 가능해야 합니다. 파일·describe 안에서 초기화 가능한 UI 사례는 `tests/fixtures/reusable-app.ts`의 `reusableApp()`으로 앱과 기본 창을 재사용합니다. 종료·재시작·시작 환경·CLI 환경 상속·복잡한 전송·쪽지의 두 앱 검사는 독립 실행을 유지합니다.

fixture는 테스트 등록 시 한 번 호출하고 `beforeAll` 이후에 앱·page를 읽습니다. 각 사례는 자신의 초기 상태를 준비하며 공유 앱·기본 창을 본문에서 종료하지 않습니다. 사례 사이의 복구는 다음 순서를 유지합니다.

1. PID·기본 창을 확인하고 네이티브 API descriptor와 IPC handler를 복원합니다. `net.fetch`는 renderer reload 전에 복원합니다.
2. 사례가 추가한 dialog·request·pageerror 리스너를 제거하고 오류 수집기를 다시 연결합니다.
3. 정상 bootstrap/save IPC와 현재 revision으로 최초 문서를 복원합니다. 제거된 연결은 제품의 정상 정리를 거칩니다.
4. 시험 활동·로그·인증·storage·paste-images를 비우고 추가 창을 닫으며 기본 창을 1440×900으로 되돌립니다.
5. 같은 PID·기본 창에서 renderer만 reload하고 문서·빈 상태·오류 없음·표시/포커스 0을 검사합니다.

새 mock·리스너·지속 상태·진행 중 promise를 추가하면 직접 정리하거나 복구 fixture와 `tests/e2e/reuse.spec.ts`를 함께 갱신합니다. clipboard·dialog·openExternal·net.fetch·execFile·isFocused/isVisible·Date.now·passport:call 복원을 유지합니다. 서버·named pasteboard 같은 외부 자원도 사례가 정리합니다. Windows의 격리 사용자 프로필에는 Electron 실행 전에 Downloads 폴더를 준비합니다.

### 결과 판정

`scripts/e2e.mjs`는 `release/checks/<실행-ID>/`에 보고서·로그·`lifecycle.jsonl`·`artifact.json`을 만듭니다. 재사용 reset 횟수와 프로세스 실행 횟수를 구분하고 **launches = exits = auditedShutdowns**, 숨김 **shown = focused = 0**을 확인합니다. 정상 종료는 코드 0·시그널 없음이며 10초 종료 제한을 유지합니다. 종료 시 네이티브 정리 뒤 디버거를 분리합니다. 강제 종료는 정상 종료로 처리하지 않습니다.

Windows는 시험 전부터 실행 중이던 프로세스를 제외하고 잔류 PTY·자식 프로세스를 감사하며 조회 실패도 실패입니다. GUI 파일·제목·플랫폼·모드를 바꾸면 `tests/e2e/release-policy.json`을 함께 수정하고 `npm run test:release`로 판정 회귀를 확인합니다. 안정적인 시험 ID는 이름 변경 시에도 유지합니다. 필수 사례 생략·누락·재시도·전역 timeout 확대로 통과시키지 않습니다.

모의 API·루프백·실제 다른 PC의 LAN·물리 IME·OS 권한을 구분합니다. 두 앱 쪽지 fixture의 safeStorage mock 성공을 Keychain/DPAPI 실기 성공으로 기록하지 않습니다. 최종 결과만 버전 AI 문서에 반영한 뒤 실행 결과를 삭제합니다.

## 구현 경계와 플랫폼 계약

macOS 로컬 셸은 실행 환경에 언어 설정(`LANG`, `LC_ALL`, `LC_CTYPE`)이 모두 비어 있으면 UTF-8을 기본으로 사용합니다. 파일 전송은 실제 대상 파일시스템의 이름 규칙을 확인하며 Windows 로컬 대상에서는 예약 장치 이름, 대체 데이터 스트림과 끝의 점·공백을 거부합니다.

main은 세션과 데이터를 소유하고 renderer는 sandbox·contextIsolation·CSP와 제한된 preload IPC만 사용합니다. IPC에서 송신 창·메인 프레임·입력 스키마·세션 소유권을 검사합니다. 사용자 DB 경로는 Mac `~/Library/Application Support/Passport`, Windows `%APPDATA%/Passport`입니다. safeStorage 실패를 평문 인증 저장으로 우회하지 않습니다.

OS 기능은 `src/main/platform/contracts.ts`의 타입 계약과 `darwin/`·`win32/` 구현으로 나눕니다. `index.ts`가 유일한 OS 선택 지점이며 구현끼리 import하거나 renderer가 main/platform을 참조하지 않습니다. import 시 OS 조회·프로세스·소켓 부작용을 만들지 않습니다. 공통 세션·IPC·DB·셸 시작 문법을 OS별로 복제하지 않습니다. 계약 변경은 두 구현·호출부·시험·문서를 함께 갱신하고, 주입 단위 검사를 다른 OS의 실기 검사로 쓰지 않습니다.

| 계약 | 지켜야 할 동작 |
| --- | --- |
| `TerminalPlatform` | 셸 탐색·실행 파일 아키텍처·기본 인수·경로·profileKey·환경 준비·PTY 동작만 담당. `configureEnvironment`는 새 세션 환경을 수정하고 사용자 셸 파일을 덮어쓰지 않음 |
| `PtyBehavior` | PTY마다 새 인스턴스 생성. 출력은 큐에 넣기 전에 observe, input은 동기 문자열 변환이며 직접 PTY write 금지. 실제 크기 변경 때 resized 호출. terminate 반환을 네이티브 종료 완료로 보지 않음 |
| `ClipboardPlatform` | 파일 형식 없음은 `undefined`, 빈 목록은 `[]`, 읽기 실패는 reject. 파일·이미지·텍스트 순서와 비동기 전후 소유 창·세대 재검사 유지 |
| `DesktopPlatform` | Windows AppUserModelID 설정 → 숨김 생성 → ICO·setAppDetails → ready-to-show → 표시. 숨김 시험의 offscreen 렌더링 여부를 OS 구현이 정하며 표시·포커스 차단 정책을 마지막에 적용 |
| `batteryPercent` | Windows의 PowerStatus 또는 macOS의 pmset에서 정수 백분율을 읽고 측정 불가 시 null을 사용합니다. 전원 공급원은 Electron의 powerMonitor로 확인합니다. 배터리 사용 중 수신 연결이 있거나 배터리 정책이 ‘항상’일 때만 최초 및 30초마다 조회합니다. 전원 전환·절전·종료 전의 늦은 응답은 폐기합니다. |
| `powerSource` | Windows는 Electron 전원 이벤트를 사용합니다. Mac은 무인 접속이 활성화된 동안 pmset으로 전원 공급원을 추가 확인합니다. 내장 배터리가 있으면 5초마다 확인하고 데스크톱에서는 최초 확인 뒤 주기 조회를 멈춥니다. |
| `waitForDeviceStorage` | Windows에서 사용자가 그룹 가입을 요청할 때만 암호화 가능 여부와 프로필의 `Local State` 파일 생성을 확인합니다. 초기화가 15초를 넘으면 등록 정보를 쓰기 전에 중단합니다. Mac은 기존 키체인 처리 경로를 사용합니다. |
| `ActivityEndpoint` | 생성 → 서버 listen → listening(권한 설정), 연결·서버 종료 → dispose. Mac은 유닉스 소켓 경로를 UTF-8 103바이트 이내로 제한합니다. 긴 임시 경로에서는 짧은 이름을 쓰고 그래도 넘으면 /tmp에 전용 폴더를 만듭니다. 디렉터리 0700·소켓 0600을 유지합니다. Windows는 기존 명명된 파이프를 사용합니다. |
| `protectDownload` | Mac quarantine, Windows IAttachmentExecute의 Save와 ZoneId 3 적용 후 파일 해시 재검사. 보호 실패 시 파일 공개 중단; 자동 실행 금지 |
| `UpdatePlatform` | 설치 루트·helper 이름·업데이트 대상만 OS별로 결정. 설치된 앱의 업데이트는 사용자가 적용을 선택한 경우에만 별도 updater가 수행하며 공유 첨부파일의 `protectDownload` 계약과 혼용하지 않음 |

Windows에서 업데이트 도우미가 재실행한 첫 창은 준비된 뒤 표시합니다. 도우미가 잠금 파일을 쓴 이후 사용자 입력이 없었음을 확인할 수 있으면 활성화를 한 번 요청합니다. 창이 포커스를 얻지 못하면 작업 표시줄 버튼을 깜박이고, 사용자가 창으로 돌아오면 멈춥니다. 일반 실행·추가 창은 기존 표시 방식을 사용합니다. `tests/e2e/update-window.spec.ts`의 Windows 데스크톱 검사는 첫 창의 실제 전경 핸들이나 그 창에 대한 셸의 작업 표시줄 깜박임 신호를 확인합니다.

앱 내 업데이트는 `updates.download`·`updates.cancel`·`updates.install` IPC를 사용합니다. 공개 키는 `PASSPORT_UPDATE_PUBLIC_KEY`로 main 번들과 Rust updater에 동일하게 내장합니다. 키가 없는 개발·기존 빌드는 수동 다운로드를 유지합니다. updater는 Ed25519 서명과 ZIP 크기·SHA-256을 재검증하고, 정상 종료 후 파일 교체·DB 스냅샷·시작 확인을 수행합니다. 서명 개인 키를 앱·저장소·로그에 넣지 않습니다.

`node scripts/test-updater.mjs`는 네이티브 시험용 앱의 교체·복구·변조 거절 검사입니다. 실제 Passport 검사는 `node scripts/verify-installed-update.mjs <이전-app-폴더> <서명된-업데이트-폴더>`로 수행하며, 이전 앱을 격리 복사한 뒤 숨김 모드에서 서로 다른 버전·암호화 데이터 복원·문서 보존을 확인합니다. 두 빌드는 동일한 업데이트 공개 키를 포함해야 합니다. 네이티브 fixture 통과를 실제 앱·Gatekeeper·최소 OS 검사로 대체하지 않습니다.

설치본 업데이트 시험은 서명된 실제 패키지를 루프백으로 전달하며 GitHub 게시 없이 다운로드·교체·재시작을 검사합니다. `--flow-only`는 키체인 승인이 준비되지 않은 환경에서 암호화 데이터 검사를 제외한 진단 옵션입니다. 결과는 `flow-verified`이며 릴리즈 통과 증거로 사용할 수 없습니다. 기본 검사는 실제 OS 암호화와 저장한 인증·설정 보존을 필수로 확인합니다.

임시 버전 두 개를 만들 때는 독립 Git 루트인 작업 복사본에서 `package.json`·`package-lock.json`의 버전을 함께 바꾸고 같은 시험용 업데이트 키로 빌드합니다. 해당 복사본에서 `npm ci`를 실행합니다. `node_modules`를 다른 프로젝트의 junction으로 공유하면 패키징 시 간접 의존성이 빠질 수 있으며, 상위 저장소의 하위 폴더만 복사하면 `git apply` 기반 네이티브 패치의 적용 위치도 달라집니다. 원래 작업 폴더의 버전·사용자 설치본·프로필을 변경하지 않고 시험이 끝나면 임시 키와 앱을 정리합니다.

SSH와 로컬 PTY는 한 이벤트 루프에 도착한 출력을 모아 보냅니다. 연결 중에는 xterm 쓰기 완료 ACK를 기다리는 UTF-8 바이트를 기본적으로 패널당 256 KiB로 제한합니다. SSH 세션이 4개 이상이면 마지막으로 키 입력 또는 붙여넣기를 받은 SSH 연결만 기본값을 유지하고 나머지 SSH 연결은 16 KiB까지 보냅니다. 입력이 옮겨가면 앞서 보낸 데이터의 확인을 기다립니다. 대기열과 미확인 바이트의 합이 해당 한도에 이르면 읽기를 멈추고 절반 아래에서 재개합니다. 스트림 종료 시에는 유니코드 문자 경계를 보존하며 마지막 출력을 로그 종료 전에 전달합니다.

SSH의 PTY 셸과 PTY를 요청한 원격 명령은 stdout·stderr의 로컬 읽기 버퍼 기준을 256 KiB로 둡니다. 출력 소비자가 읽기를 멈추면 ssh2는 1초간 수신 윈도우를 최대 256 KiB까지만 보충해 입력 에코 앞에 쌓이는 출력을 줄입니다. 마지막 일시 정지 후 1초가 지나면 다음 보충부터 기본 2 MiB를 사용합니다. SFTP·포트 포워딩·일반 원격 명령은 기본 흐름 제어를 사용합니다.

세대가 다른 콜백은 새 연결을 바꾸지 못하게 하며 탭·창 이동 중 버퍼·출력 순서·소유권을 보존합니다. 종료 전 읽기를 재개하고 `pendingExits`로 네이티브 종료 콜백 반환까지 기다린 뒤 DB·Electron을 닫습니다. Windows 자식은 job object로 관리하며 POSIX 시그널을 쓰지 않습니다. ConPTY 소스 해시·강제 재빌드를 유지합니다. Windows Passport Bash의 resize 보정은 해당 세대·조건에만 적용하고 다른 셸·TUI에 퍼뜨리지 않습니다.

터미널 붙여넣기는 `session.paste`에서 소유 창·연결 세대·UTF-8 본문 4 MiB를 검사합니다. 클립보드 전체 항목과 구분 줄바꿈을 합산하고 끝 줄바꿈 제거·제어 문자 검사·줄바꿈 정규화는 분할 전에 한 번 적용합니다. main의 연결별 입력 큐는 일반 키·스니펫·CLI 입력을 포함해 순서를 유지하고, 최대 32 KiB씩 실제 쓰기 완료를 기다립니다. 본문은 진행 중을 포함해 패널당 8 MiB·앱 전체 32 MiB, 요청은 1,024개·4,096개로 제한합니다. renderer의 클립보드 읽기·IPC 접수 대기와 main의 클립보드 읽기도 각각 별도의 같은 바이트 예산을 사용하며 이 값은 프로세스 전체 메모리 상한을 뜻하지 않습니다.

`scripts/patch-pty-input.mjs`는 고정 node-pty 버전의 macOS 쓰기 큐에 부분 쓰기·오류·종료 완료 콜백을, Windows에는 준비 완료 후 입력 소켓 쓰기 콜백을 노출합니다. 의존성 준비·빌드·시험·패키징에서 적용 여부를 검사하고 알려지지 않은 구현은 실패 처리합니다. 네이티브 완료는 대상 프로그램의 처리 완료가 아닙니다. Ctrl+C는 미전송 입력을 취소하고 현재 조각 뒤에 필요한 붙여넣기 종료 구분자와 중단 키를 보냅니다. 종료·재연결 때 큐와 예약 용량을 폐기하고 이전 콜백으로 새 연결을 변경하거나 입력을 재전송하지 않습니다. 큐가 남은 탭은 창 이동을 거절합니다. SSH 연결 세대는 복원 설정과 관계없이 발급합니다.

클립보드 네이티브 읽기는 3초 timeout·4 MiB maxBuffer·Windows 숨김 실행을 유지합니다. 파일 수·경로 길이 한도와 절대 경로·NUL/CR/LF 검사를 통과해야 하며 경로를 셸 문자열에 삽입해 실행하지 않습니다. Mac 시험은 고유 named pasteboard를 사용합니다. Electron의 텍스트 읽기를 모의 처리한 경우에도 AppKit 파일 읽기 경로를 같은 시험용 pasteboard로 분리해야 합니다. 파일 드롭은 실제 경로 검증과 동일한 인용·패널별 큐를 사용하며 Enter·복사본·SSH 업로드를 추가하지 않습니다.

Unicode 11 addon은 첫 출력·스냅샷 전에 적용하며 로컬·SSH·일반/대체 화면·창 이동에 같은 규칙을 사용합니다. 기본 모드에 임의 폭 표를 적용하거나 사용자 셸 설정을 변경하지 않습니다. 명시적으로 선택한 macOS zsh 호환 모드에만 실제 zsh 5.9 재현으로 확인한 국기·분해형 한글·ZWJ 폭 차이를 적용합니다. 유효 모드는 세션과 스냅샷에 전달하며 첫 출력·복원 전에 설정하고, 모드 변경 시 화면·스크롤백을 초기화합니다. IME·일반 Enter·Shift+Enter를 구분하고 키보드 문맥은 창이 소유하며 탐색 때 초기화합니다. 시작 프로파일은 사용자 셸 파일·CLI 설정·신뢰 정책을 덮어쓰지 않습니다. 시작 준비는 실제 다음 프롬프트를 확인하고 PTY 연결이나 직전 명령 결과만으로 판정하지 않습니다.

SQLite 스키마는 7, 문서·portable 형식은 2입니다. 이행 전 백업·구버전 쓰기 차단·revision 기반 다중 창 저장을 유지합니다. 템플릿은 탭 배치·설정만 저장합니다. 쪽지는 TLS 1.3·기기 지문 고정·상호 인증·등록 및 수신 승인과 파일 검사를 유지합니다. CLI는 친구 등록 승인을 제공하지 않습니다. 수신 목록·승인·저장된 본문 읽기는 기존 수신·암호화·파일 보호 경로를 사용합니다. AI 가이드는 대화에서 사용자가 허락한 대상과 범위만 처리하도록 요구하며, 앱이 대화상 허락을 독립적으로 검증하지는 않습니다. 수신 승인 준비 후에도 호출 세션·권한을 재검증합니다. CLI 토큰은 새 로컬 PTY에만 상속하며 로그·문서로 추출하지 않습니다. 요청 성공과 상대 프로그램의 작업 완료를 구분하고 `DELIVERY_UNKNOWN`을 자동 재전송하지 않습니다. SSH·SFTP·터널은 인증·지문 검증을 공유하고 파일 전송은 임시 파일·크기 확인·최종 이름 전환·실패 복구를 유지합니다.

새 로컬 PTY는 앱을 실행한 부모 Passport 세션의 제어·알림 인증, AI 실행 ID, 복원·시작 로더 환경변수를 제거한 뒤 자신의 인증과 설정을 적용합니다. 일반 사용자 환경변수와 `ZDOTDIR`은 보존하며, 부모의 `PASSPORT_RESUME` 값으로 새 세션의 복원 연동 여부를 판단하지 않습니다.

외부 링크는 main이 소유권·HTTP/HTTPS URL을 검사하고 실제 주소 확인 후 `openExternal` 직전에 다시 검사합니다. 외부 탐색·임의 창·권한 요청을 차단합니다. 쪽지 파일은 확장자·크기·해시·경로·OS 다운로드 보호가 모두 통과해야 공개하며 자동 열기·실행·사용자 요청 없는 AI 전달을 추가하지 않습니다.

### 로컬 패널 경로와 Windows 메뉴

로컬 패널의 `SessionState.currentCwd`는 연결 세대별로 메모리에 유지합니다. 셸 프롬프트의 인증된 helper 이벤트와 cmd의 연결별 OSC에서 폴더를 받습니다. AI 실행 중에는 현재 실행 ID와 일치하는 세션·턴 훅, Codex의 명시적 `-C`·`--cd`, AI 실행 폴더 순으로 표시하고 종료하면 셸 경로로 돌아갑니다. 개별 도구의 임시 작업 경로는 반영하지 않습니다. 시작 프로파일로 PATH를 추가하거나 단축 명령에 고정 인자를 지정해도 실행 인자와 기본 프로그램 선택을 유지합니다.

실행 환경의 `cwd`와 CLI의 `launchCwd`는 시작 시점의 값입니다. 표시용 경로로 복원 대상을 바꾸거나 Orbit에 현재 경로를 전송하지 않습니다. 경로 표시를 위해 복원·알림이나 새 AI 훅을 켜지 않습니다. 복원이 꺼진 상태에서는 실행 인수와 설정 폴더를 수집하지 않습니다. `workspace-identity.live-paths`에서 분할 패널과 프로파일, `session-resume.lazy-history`에서 재시작 전후 경로를 검사합니다.

Windows에서 터미널이 처리한 Alt 조합은 같은 창에서 Alt를 놓을 때 메뉴가 포커스를 가져가지 않게 합니다. Alt 단독 조작은 유지하고 창이 비활성화되거나 페이지를 다시 열면 상태를 지웁니다. `paste.windows-cli-image-focus`는 메뉴가 있는 실제 Windows 시험 창에서 두 가지 키 해제 순서와 후속 입력을 확인합니다. 숨김 모드의 입력 바이트 검사와 구분합니다.

### 세션 복원 계약

여러 창 중 하나를 사용자가 닫으면 해당 창 소유의 탭을 문서에서 제거하고 연결·전송·복원 레코드를 정리합니다. 먼저 최신 문서를 저장하고, 저장 실패 시 창과 연결을 유지합니다. 닫기 취소는 상태를 바꾸지 않습니다. 마지막 창 닫기와 앱 전체 종료는 탭을 보존하며 기존 체크포인트·복원 설정을 따릅니다. 여러 창을 동시에 닫으면 탭을 보존할 마지막 창은 앞서 닫기가 확정된 창들의 종료가 끝날 때까지 기다립니다. 확인 대화상자에서 응답을 기다리는 창은 종료가 확정된 창에 포함하지 않습니다. 앱 종료 요청 중 다른 창에서 취소하더라도 이미 시작한 종료를 탭 삭제로 바꾸지 않습니다. 닫힌 창의 탭을 다른 창에 자동 배정하지 않으며, 종료가 확정된 창의 이동 요청과 늦은 스냅샷은 거절합니다. 비정상 종료의 자원 해제는 문서 재조회에 의존하지 않습니다.

`settings.sessionResume`은 기본 false인 전역 설정입니다. `session_resume` 테이블은 문서 revision과 분리하며, 일반 백업·portable·템플릿에서 제외합니다. DB 7 이행 전에 백업하고 구버전 앱의 쓰기를 차단합니다. main은 연결 대상·소유 창·연결 세대·설정 세대를 검사하고, OFF와 패널 삭제 뒤 도착한 응답으로 기록을 되살리지 않습니다.

설정을 켤 때 기존 연결의 실제 로더·SSH 추적기 적용 여부를 확인합니다. 미적용 연결은 화면만 저장하며 패널에 다시 연결 안내와 확인 동작을 제공합니다. 실행 중인 프로그램에 셸 명령을 주입하거나 자동 종료하지 않습니다. 적용된 연결을 OFF→ON으로 전환하면 기존 인증 세대를 유지해 이후 AI 실행을 추적합니다. 미적용 상태의 저장 기록에는 사유를 남겨 재실행 뒤에도 화면만 복원된 이유를 표시합니다.

변경된 xterm 일반 화면을 5초 주기로 저장하며 종료 전에 최대 1초의 병렬 체크포인트를 요청합니다. 패널당 10,000줄·2MiB, 전체 64MiB를 제한하고 대체 화면·입력 모드를 저장하지 않습니다. 화면 복원은 renderer에만 전달하고 live PTY 입력·로그·알림 처리로 재생하지 않습니다. 창 이동은 기존 live snapshot 경로를 유지합니다.

helper의 인증된 실행 시작·종료·대화 시작 이벤트로 패널별 AI 실행 인수와 native ID를 묶습니다. 실행 인수는 암호화하고 최초 프롬프트·첨부·선택기 인수는 재전송하지 않습니다. 사용자 설정·훅·신뢰를 보존하며 알 수 없는 옵션이나 ID 미확인 시 자동 AI 재개만 생략합니다. 알림 허용과 복원 추적은 별개입니다. 종료 처리 전에 AI 실행 상태를 고정하며 사용자 AI 종료와 앱의 종료 처리를 구분합니다.

자동 탭 아이콘의 `SessionState.activeAgent`는 기존 인증된 `run-start`·`run-end`로 관리하는 메모리 상태입니다. 알림 허용·복원 저장과 독립이며 연결 세대와 실행 ID가 일치할 때만 갱신합니다. 내장 helper 폴더의 네이티브 `codex`·`claude` 실행기는 일반 로컬 셸에서도 실행 이벤트를 보냅니다. 실제 CLI 탐색에서 자신의 폴더와 `passport-agent-launchers.json`으로 식별되는 다른 Passport 실행기 폴더를 제외해 재귀 실행을 막고 인수·종료 코드를 전달합니다. 감지만으로 CLI 훅·알림·대화 복원을 켜거나 셸 로더·실행 정책을 변경하지 않습니다. 사용자 함수·별칭·앞선 PATH·절대 경로는 실행기를 우회할 수 있습니다. 단일 로컬 패널과 자동 아이콘 선택에만 적용하고, 직접 지정한 아이콘·문서·템플릿은 변경하지 않습니다. 응답 완료·대화 세션 종료는 CLI 실행 종료와 구분하며, 연결 종료·재연결 시 이전 실행 상태를 제거합니다.

`SessionStart`의 ID 발급과 대화 저장을 구분합니다. `startup`·`clear`만 확인된 빈 세션은 같은 옵션으로 새로 열며, 입력·완료·재개 이벤트가 확인되면 ID로 재개합니다. 같은 ID의 늦은 시작 이벤트로 입력 상태를 되돌리지 않습니다. Claude의 보고된 transcript 경로는 암호화한 복원 정보에 보관하고 재개 전에 파일 존재·크기를 확인합니다. 다른 세션 파일을 검색하거나 최근 ID로 대체하지 않습니다.

복원을 켠 로컬 대화형 Codex는 CLI 도움말에 `--no-daemon` 지원이 있을 때 이를 추가해 공유 서버의 다른 연결 환경이 훅 인증 정보를 대신하지 않게 합니다. 명시한 원격·비대화형 명령은 제외하며 원본 사용자 옵션을 저장합니다. 훅 명령은 같은 앱 경로에서 일정하게 유지하고 Codex 자체의 검토·신뢰 절차를 따릅니다. [Codex 훅 문서](https://learn.chatgpt.com/docs/hooks)와 [Claude 훅 문서](https://code.claude.com/docs/en/hooks)의 이벤트 의미가 바뀌면 실제 CLI 선택 검사도 함께 갱신합니다.

SSH는 기존 인증·호스트 키 확인 후 제한된 exec 채널로 Bash·zsh 임시 로더를 준비합니다. 연결별 nonce에 맞는 작업 폴더·준비 메타데이터만 소비하고, 미지원 환경에서는 일반 SSH 셸로 연결합니다. 시작 스니펫은 준비 신호 뒤 한 번 실행하고 자동 네트워크 재시도에서 재전송하지 않습니다. 실제 PTY를 사용하는 SSH2 루프백 fixture와 실제 OpenSSH 서버 검증은 구분합니다.

### 세션 로그 묶음 계약

DB 7의 `session_log_groups`·`session_log_segments`는 원본 `session_logs` 파일과 북마크 바이트 위치를 보존하며 구간 순서·시작 이유·종료 시각을 연결합니다. 기존 로그는 각각 독립 묶음으로 이행하고 이름·서버·AI 대화 ID만으로 합치지 않습니다. 복원 레코드의 `logGroup`은 대상 검증을 통과한 터미널에서만 재사용합니다. 새 터미널·접속 대상·SSH 지문 변경은 새 묶음으로 시작하며, 복원을 사용하지 않는 SSH 자동 재연결도 현재 연결의 묶음을 유지합니다.

기록 설정은 복원과 독립입니다. 새 접속·수동 기록 재개·용량 회전마다 새 원본 파일을 만들고, 기록을 끈 구간과 renderer 복원 화면을 로그에 채우지 않습니다. AI 도구가 재출력한 이전 대화는 live 출력이므로 기록합니다. 오래된 구간을 지우기 전에 최근 출력을 새 구간으로 넘기며, 묶음에는 만료·수동 삭제 개수를 남깁니다. 파일이 모두 만료되어도 복원 레코드나 현재 연결이 참조하는 묶음의 만료 정보는 유지합니다.

묶음 조회 커서는 구간 순번·파일 바이트 위치를 사용합니다. 앞 구간 삭제로 뒤 북마크 위치를 바꾸지 않고, 조회·검색은 제한된 페이지로 처리합니다. 전체 내보내기는 구간 경계와 원본 바이트를 합치며 개별 구간 내보내기는 원본 그대로입니다. 묶음 삭제·개별 구간 삭제와 기존 자동 기록 설정을 존중하며 삭제된 파일·묶음을 복원 데이터로 되살리지 않습니다.

### 로컬 프롬프트 편집

로컬 프롬프트 편집은 `resources/terminal/editing/`의 셸별 바인딩을 사용합니다. 셸이 OSC 133으로 알린 편집 구간과 세션 세대가 일치할 때 해당 패널에만 입력을 보냅니다. ble.sh는 `editor=ble`로 자신의 바인딩을 알립니다. Windows ConPTY에서 연속된 기능 키의 일부가 문자로 입력되는 것을 막기 위해 이 모드의 커서 이동과 삭제에는 제어 키 조합을 사용합니다. IME 조합과 TUI 마우스 입력은 기존 입력 경로에서 처리합니다. 두 OS에서 `tests/e2e/prompt-edit.spec.ts`로 실제 셸 버퍼와 실행 결과를 확인합니다.

Windows 내장 Bash의 ble.sh에서 Alt+클릭으로 커서를 이동할 때는 이동 명령 앞에 NUL을 한 번만 보냅니다. 첫 제어 문자가 빠져 거리가 셸 입력에 섞이는 것을 방지합니다. NUL이 편집기에 도달하면 선택이 시작될 수 있으므로 이동 위젯은 선택을 해제합니다. 실제 셸에서 한글의 두 번째 셀을 클릭하고 문자를 삽입한 뒤 양쪽 원문이 남는지 확인합니다.

### 터미널 쪽지 메뉴 계약

로컬·SSH 터미널 메뉴는 열 때 선택한 원문과 연결 세대를 고정합니다. 이후 출력이 바뀌어도 원문을 바꾸지 않으며, 패널 이동·숨김·연결 세대 변경 후에는 실행하지 않습니다. TUI가 마우스를 사용하는 동안 일반 드래그·우클릭은 선택 영역 유무와 관계없이 TUI에 전달하고, Shift를 누른 우클릭·키보드 메뉴 요청에서 앱 메뉴를 엽니다. 마우스를 사용하지 않는 일반 셸에서는 우클릭으로 앱 메뉴를 엽니다. 오른쪽 버튼 누름부터 해제까지 같은 처리 대상을 유지하며, DOM contextmenu는 xterm의 클립보드 입력 요소 이동으로 전파하지 않습니다. 전역 마우스 리스너는 터미널 폐기 시 해제합니다. 붙여넣기는 기존 패널별 큐와 파일·이미지·텍스트 처리를 재사용합니다.

**바로 보내기**의 친구 선택은 정확한 기기 ID와 선택 원문으로 기존 `share.send`를 한 번 호출합니다. 작성 화면·기존 초안·첨부는 건드리지 않으며, 준비 중 중복 요청을 막습니다. 성공 알림은 전송 요청 접수만 뜻하고 상대 수신 승인·실제 전달 완료와 구분합니다. 오류는 표시하며 자동 재전송하지 않습니다. 친구 등록·수신 승인·본문 한도·암호화 등 기존 쪽지 검사는 그대로 적용합니다.

**쪽지로 작성**은 선택 원문만 작성 화면으로 가져오고 받는 사람은 직접 고릅니다. 기존 본문이나 첨부가 있으면 버리기·취소 확인을 거칩니다. 취소는 받는 사람·본문·첨부를 보존하고, 버리기는 기존 초안을 지운 뒤 새 원문을 채웁니다. 이 경로는 사용자가 전송 버튼을 누르기 전까지 `share.send`를 호출하지 않습니다. 선택 원문은 클립보드를 거치지 않습니다.

## 사용자 매뉴얼과 문서 관리

루트 `README.md`는 제목 **Passport 사용자 매뉴얼**의 전체 사용자 안내입니다. 링크 모음으로 축소하지 않습니다. 처음 설치한 사람이 실제 메뉴를 찾아 **진입 위치 → 입력·선택 → 저장·확인 → 결과**를 따라 할 수 있게 한국어 존댓말로 쓰고 실제 메뉴·버튼은 굵게 표시합니다. 메뉴 이름·저장 결과·제한을 구현과 대조하며 계획을 구현된 기능으로 적지 않습니다.

설치, 화면·메뉴, 로컬 셸·AI·프로파일·CLI, SSH·분할, 붙여넣기, 파일 전송, 쪽지, 템플릿, 알림·외형·단축키, 백업, 업데이트, 문제 해결을 유지합니다. 로컬 경로와 SSH 업로드, 이미지 경로와 AI 해석, 붙여넣기와 Enter 실행, 템플릿과 실행 프로세스, 수동 백업과 동기화를 구분합니다. 삭제·복원·충돌·인증 포함 범위는 해당 조작 옆에서 설명합니다. 플랫폼별 공개 버전이 다르면 실제 설치 파일이 있는 릴리즈로 연결합니다.

화면은 실제 앱의 격리 예제 데이터로 촬영하고 사용 설명 가까이에 alt·원본 링크와 함께 배치합니다. `npm run docs:screenshots`는 임시 프로필·루프백 fixture를 사용합니다. 실제 사용자 DB·서버·키·쪽지 내용은 쓰지 않습니다. 촬영 버전·조건을 매뉴얼과 해당 버전 AI 문서에 밝히고 개인정보·배치를 확인합니다. 화면 촬영도 창 표시가 필요하면 명시적인 허용 범위에서 수행합니다. 변경되지 않은 이미지는 재사용하되 과거 화면을 새 버전 촬영이라고 쓰지 않습니다.

문서는 다음 기준으로 관리합니다.

- 루트 README는 현재 사용자 매뉴얼, `docs/development.md`는 공통 개발 규칙, `docs/release.md`는 공통 릴리즈 절차입니다. `docs/README.md`는 문서 입구, 루트 `AGENTS.md`는 필수 규칙과 연결입니다. 공통 문서는 특정 버전의 AI 문서를 필수 규칙의 출처로 삼지 않습니다.
- 버전별 `docs/releases/v<버전>/`에는 `README.md`·`AGENTS.md` 두 개를 유지합니다. README는 해당 버전의 사용자 매뉴얼, AGENTS는 해당 버전의 검증 소스·환경·최종 결과·남은 제한·후속 확인 사항입니다. 공통 개발·E2E·문서·릴리즈 규칙을 복제하지 않습니다. 이전 버전 쌍도 보관합니다.
- 새 버전의 사용자 문서는 루트 매뉴얼을 기준으로 만들되 이미지·문서 상대 경로를 맞춥니다. AI 문서의 과거 검사 수·해시를 새 후보의 성공으로 복사하지 않습니다. 현재 문서 연결도 새 버전으로 갱신합니다.
- 작업 중 메모·계획·로그는 최종 결과를 반영한 뒤 삭제합니다. 완료 표시·archive 폴더로 보관하지 않습니다. 다음 작업에 필요한 공통 절차·구현 계약은 해당 가이드에, 버전별 최종 결과·미검증 제한은 해당 버전 AI 문서에 남깁니다.
- 패치 노트는 GitHub Release 본문에만 작성합니다. 로컬 릴리즈 MD·중복 검증 보고서·날짜별 일지를 만들지 않습니다. 공개 소스와 이후 문서 마무리 커밋은 구분합니다.
- `docs/assets/`는 사용하는 이미지만 유지합니다. 이전 버전에서 참조하는 이미지는 보존하고 바뀐 화면은 별도 이름을 사용합니다. `notes-compose.png`·`notes-pending.png`는 앱도 import합니다. 원본 소스·fixture·법적 고지는 문서 정리 대상이 아닙니다.

문서 변경 후 상대 링크·앵커·이미지·명령·현재 소스와의 일치, `git diff --check`를 확인합니다. 문구·링크·배치 수정만으로 전체 빌드·E2E·원격 Actions를 반복하지 않습니다. 확정된 문서는 저장소에 커밋·푸시하되 생성물·사용자 데이터·토큰은 넣지 않습니다.
