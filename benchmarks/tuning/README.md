# 네이티브 출력 경로 A/B 검증

Windows x64와 Apple Silicon Mac에서 같은 릴리스 앱의 전송 방식을 바꿔 비교합니다. 원본은 Git 객체 `c0059ea3d8c1533fbc810a0bf5d0a10a5f4c8682`입니다. 준비기는 이 소스를 별도 경로에 풀고 패치를 적용합니다. 기존 후보 패키지와 측정 소스는 그대로 사용할 수 있습니다.

`prepare.mjs`는 기존 프레임워크 실험에서 사용한 Node 의존성, Go·Rust 도구와 패키지 캐시, 아이콘이 있는 저장소를 사용합니다. Mac은 기존 패키지 Electron.app과 전면 창 관측기가 필요합니다. 관측기는 `benchmarks/foreground/mac-window.m`에서 빌드할 수 있고 `PASSPORT_TUNING_OBSERVER`에 실행 파일을 지정할 수 있습니다. 각 플랫폼의 사용자 데스크톱에서 다른 성능 시험과 겹치지 않는 시간에 실행합니다.

```text
node benchmarks/tuning/prepare.mjs <저장소> <1차-빌드-경로>
node benchmarks/tuning/run.mjs <1차-빌드-경로> <1차-결과>
node benchmarks/tuning/run.mjs <1차-빌드-경로> <1차-결과> --repair
node benchmarks/tuning/verify.mjs <1차-결과>
node benchmarks/tuning/prepare.mjs <저장소> <2차-빌드-경로> --refine
node benchmarks/tuning/run.mjs <2차-빌드-경로> <2차-결과> <1차-결과>
node benchmarks/tuning/run.mjs <2차-빌드-경로> <2차-결과> <1차-결과> --repair
node benchmarks/tuning/verify.mjs <2차-결과>
```

두 기기에서 같은 UI를 시험하려면 각 차수의 선행 빌드에서 `node benchmarks/tuning/assets.mjs <빌드-경로> <자산-폴더>`를 실행합니다. 자산 폴더를 다른 기기로 복사한 뒤 해당 차수의 준비 명령에 `--ui-assets <자산-폴더>`를 추가합니다. 준비 시 JavaScript·HTML·CSS·폰트 지문과 해당 차수의 패치 지문을 검사합니다. Rust는 차수별 전용 빌드 경로를 사용합니다.

- 1차는 원본과 전송 개선, 최대 한 조각의 선읽기를 비교합니다. Electron·Tauri는 바이트 배열을 직접 건네고 Wails는 읽기 버퍼 재사용과 디코딩을 바꿉니다. 2차는 원본·해당 기기의 1차 선정안·최대 네 건의 화면 쓰기를 비교합니다.
- 탐색은 단일 패널 16 MiB 세 회입니다. 선정 뒤 새 회차에서 원본과 후보의 순서를 바꾸며 16패널 30초와 한 패널 16 MiB를 3쌍 확인합니다. Windows는 같은 원본의 새 경로와 재사용 경로 시작을 각각 다섯 번 비교합니다. 2차는 Wails의 최초 장시간 시험에서 관측한 편차를 조사하기 위해 두 방식으로 16패널 10분도 실행합니다.
- 각 부하 실행은 PTY 크기 변경, 4 MiB 붙여넣기 해시, 화면 표식, 서버 바이트 수, OS 전면 창과 문서 포커스를 검사합니다. 2차는 시간 측정 전 188,435바이트 패턴의 모든 출력 바이트를 대조합니다. 회차별 원시는 `events.jsonl`, 판정은 `record.json`, 전체 순서와 빌드 지문은 `state.json`, 독립 재계산은 `audit.json`에 있습니다.
- 저장소의 `release/checks/tuning/{win32,darwin}`과 `{win32,darwin}-refine` 결과는 `node benchmarks/report/generate.mjs`로 HTML 보고서에 반영합니다.

