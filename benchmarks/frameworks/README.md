# Passport 데스크톱 프레임워크 비교

Windows 11 x64와 Apple Silicon Mac에서 Electron, Wails, Tauri가 같은 React·xterm.js 화면과 입력을 처리하는 비용을 비교합니다. 정식 Passport의 절대 성능은 1.4.1 설치본으로 별도 측정합니다.

네 대상의 기기별 수치, 입력 호환성, 회차와 출력 단계별 판정은 [HTML 비교 보고서](../desktop-comparison.html)에서 볼 수 있습니다. 로컬 원본을 회수한 환경에서는 저장소 루트에서 `node benchmarks/report/generate.mjs`로 보고서를 다시 만듭니다. 측정 중에는 `--watch`로 새 기록을 같은 HTML에 반영할 수 있습니다. 보고서 파일은 단독으로 열거나 인쇄할 수 있습니다.

## 빌드

Passport 저장소 루트에서 플랫폼에 맞는 npm 의존성, Go와 Rust의 릴리스 빌드 도구를 준비한 후 실행합니다. Go와 Cargo의 의존성 버전은 잠금 파일에 고정되어 있습니다. Windows에서는 Passport의 PortableGit과 아이콘이 필요합니다. `PASSPORT_LAB_RUNTIME`과 `PASSPORT_LAB_ICON`에 1.4.1 패키지에서 추출한 디렉터리와 ICO 경로를 지정할 수 있습니다.

```sh
node benchmarks/frameworks/build.mjs
node --test benchmarks/frameworks/fixture.test.mjs
node benchmarks/frameworks/run.mjs smoke
node benchmarks/frameworks/run.mjs full
```

빌드 도구는 동일한 Windows 리소스를 담은 NSIS 설치 파일 또는 macOS DMG를 생성하며, 부하 시험은 패키지에 넣은 앱을 독립 프로필로 실행합니다. `build.mjs wails`처럼 한 후보만 다시 빌드할 수 있습니다. macOS는 로그인한 GUI 세션을 사용합니다. 시험 중에는 같은 기기에서 다른 빌드를 실행하지 않습니다.

## 측정

- `full`은 새 앱 프로필로 10회 실행해 첫 로컬 셸의 응답을 기록하고, 대기·로컬 셸 하나·4 MiB 입력·단일 패널·16패널 10분·1 GiB까지의 포화 출력·16패널 30분을 각각 3회 측정합니다. 후보 실행 순서를 회차마다 바꿉니다. 한 시나리오나 후보만 실행할 때는 `run.mjs sustained wails`처럼 지정합니다.
- 로컬 셸에는 각 후보의 네이티브 PTY를 사용합니다. 제한 없는 바이너리 출력을 정확히 대조할 수 있도록 부하 시험에서는 세 후보가 같은 OS OpenSSH 클라이언트를 파이프로 구동합니다. 대화형 SSH에서는 PTY 크기 변경이 서버에 도달했는지 확인합니다. 이 비교는 후보별 SSH 암호 라이브러리 선택 비용을 포함하지 않습니다.
- 세 앱의 터미널 비교 영역은 1,200×640 CSS 픽셀입니다. 실행 시 보이는 영역 안에 전부 들어오는지 검사합니다. 일정 속도 부하는 같은 시각에 같은 패널로 입력하고, 포화 부하는 같은 페이로드 바이트 위치에서 같은 횟수로 입력합니다. 입력 응답을 기다리는 동안에도 다음 입력은 예정대로 전송합니다.
- 프런트엔드는 최대 32 KiB씩 읽어 xterm 쓰기가 끝난 뒤 다음 조각을 요청합니다. 이는 세 구현이 공유하는 흐름 제어 정책입니다. SHA-256은 4 MiB 입력이 서버에 도착했을 때 계산합니다. 대량 출력은 서버가 보낸 바이트 수와 마지막 화면 표식을 각각 대조합니다.
- 입력 왕복과 터미널 DOM 갱신 후 다음 렌더 프레임을 별도로 기록합니다. 메모리는 앱·웹뷰·GPU 프로세스의 RSS 또는 working set을 합산하고, 셸과 SSH 클라이언트를 별도로 기록합니다. Windows와 Mac 수치를 비교할 때는 각 OS의 Electron을 기준으로 사용합니다.
- 다시 빌드한 뒤 `run.mjs ime`를 실행하면 수동 입력 창이 열립니다. 입력 소스에 따라 신뢰된 조합 갱신 또는 조합 중 텍스트 교체를 인식하며 Backspace와 최종 화면도 검사합니다. 두 운영체제의 자동 시험은 여기에 일반 입력란 대조군과 삭제 전후 문구를 함께 기록합니다.
- macOS의 앱 내부 자동 시험은 `benchmarks/input-method/mac.py`가 담당합니다. 빌드한 프로토타입을 별도 작업 디렉터리에 복사하고, 그 복사본에만 네이티브 키 입력 드라이버를 연결합니다. 다음 명령은 현재 로그인된 Mac에서 두벌식이 활성화되어 있고 빌드에 사용한 Node·Go·Rust가 PATH에 있을 때 실행할 수 있습니다. 각 창에서 일반 입력란과 xterm.js를 차례로 검사합니다.
- 제품 기준값은 `PASSPORT_E2E_EXECUTABLE`을 1.4.1 실행 파일의 절대 경로로 설정한 후 `node benchmarks/frameworks/product.mjs`로 측정합니다. 제품의 16패널·포화 부하는 `PASSPORT_UI_STRESS=1`, `PASSPORT_TEXT_BENCH=1`을 설정하고 `node scripts/e2e.mjs --show tests/e2e/stress.spec.ts tests/e2e/throughput.spec.ts`를 사용합니다. Windows PowerShell에서는 `$env:PASSPORT_UI_STRESS='1'` 방식으로 환경 변수를 지정합니다.

결과는 `release/checks/frameworks` 아래에 기록합니다. `summary.mjs <실행 디렉터리> ...`는 같은 장비·소스·시나리오의 중앙값과 범위를 표로 출력합니다. 메모리에서 웹뷰를 식별할 수 없으면 값이 비어 있습니다. 종합 권고에는 두 플랫폼의 반복 측정과 기능 시험 결과를 함께 사용합니다.
제품의 특정 대용량 단계만 재현하려면 `PASSPORT_TEXT_BENCH_ONLY_MIB=1024`를 별도 시험 프로세스에서 설정합니다. 기본 전체 시험의 판정과 독립 재현 결과를 각각 기록합니다.

```sh
python3 benchmarks/input-method/mac.py benchmarks/frameworks build/ime-test-mac "$PWD/release/checks/ime-mac" electron wails tauri --repeat 3
```

macOS 시험은 앱 자체의 창에 키 이벤트를 전달하고 입력 소스를 복원합니다. 결과의 `beforeDeletion`, `backspaces`, `finalText`와 각 창의 `events.jsonl`에서 표시 결과를 볼 수 있습니다. Windows 자동 시험은 빌드와 같은 Go·Rust 도구 환경에서 `node benchmarks/input-method/windows.mjs`로 실행합니다. 이 시험은 포커스가 해당 시험 앱에 있을 때 Microsoft IME에 키를 보내며, 앱을 닫기 전에 원래 IME 상태를 복원합니다. 이모지는 사용자 클립보드에 접근하지 않고 시험 창에 전달합니다.

### Mac 전면 창 재측정

장시간 시험 중 창이 숨겨졌거나 프레임 관측이 중단되면 `benchmarks/foreground/mac-retest.mjs`가 최초 실행의 `failures.json`을 읽어 해당 후보·시나리오·회차만 다시 시도합니다. 원래 시험과 같은 소스, 패키지, SSH 서버와 입력 일정으로 LaunchServices에서 앱을 엽니다.

```sh
clang -fobjc-arc benchmarks/foreground/mac-window.m -framework Cocoa -framework CoreGraphics -o build/observe-window
build/observe-window "$PWD/benchmarks/frameworks/bin/" "$primary/foreground.jsonl" "$primary/observer.stop" &
observer_pid=$!
node benchmarks/foreground/mac-retest.mjs benchmarks/frameworks "$primary" "$output"
touch "$primary/observer.stop"
wait "$observer_pid"
```

`primary`와 `output`에는 각각 원래 실행 디렉터리와 새 결과 디렉터리의 절대 경로를 지정합니다. 공용 Mac에서 기본 재실행 대기는 마지막 물리 입력 후 180초이며, 전용 장비에서는 `PASSPORT_LAB_IDLE_SECONDS`로 조정할 수 있습니다. 시험 창이 전면에 왔는지와 측정 중 전면을 잃었는지를 기록하고, 이 조건을 확인하지 못한 실행은 비교에서 구분합니다.
