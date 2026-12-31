# Passport 호스트 원격 화면 실험 재개 안내

2026-12-31 · 93~95차 격리 검증 완료 · 연구 브랜치 전용 · 제품 편입 보류

**[최근 작업 목록 · 93~95차](Passport-Desktop-Lab-20261221/live-43/offline-74/work-95.md)**에서 구현과 수정 7개, 최종 검사 9개 그룹의 결과, 남은 검증 5개를 확인할 수 있습니다.

이 브랜치는 별도 실험실의 텍스트 파일을 당시 Passport 소스와 함께 보존합니다. 사용자 화면, 덤프, 비공개 자료, 이전 실험의 캡처가 들어 있는 종합 HTML, 설치 도구, 임시 빌드는 포함하지 않았습니다. 작업 공간의 원래 실험실은 그대로 두었습니다. 외부에 게시하지 마세요.

## 출발점

1. [결정 사항](PLAN.MD)과 [60차 측정 및 대안](Passport-Desktop-Lab-20261221/live-43/offline-60/index.html), [재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-60/README.md)를 확인합니다. PLAN은 초기 검토 당시의 기록입니다. 후속 Mac 계정 인증, 화면 수신, 지연 검증은 [실험실 이력](Passport-Desktop-Lab-20261221/live-43/README.md)이 최신입니다. 기존 PLAN과 일부 과거 보고서의 상위 경로 링크는 원래 형제 폴더 배치를 기준으로 작성됐습니다.
2. Passport는 호스트에서 이미 켜진 RDP·VNC 서버에 직접 접속하는 클라이언트입니다. Orbit, 자체 서버, 수신 에이전트, 중계 설치는 범위에서 제외합니다. Windows Home의 기본 RDP 호스트 제한을 변경하지 않습니다. Windows Pro는 이전 중지 오류 때문에 원인과 별도 시험 범위가 정리되기 전까지 자동 접속하지 않습니다.
3. Mac mini 화면 공유와 Windows Home 보기 전용 시험은 한 대의 5120×2880 디스플레이를 2560×1440으로 표시했습니다. Mac mini와 MacBook Air는 별도 기기입니다. 암호는 보관하지 않습니다. 새 시험은 사용자와 일정을 맞추고 로그인 창에서 직접 입력받습니다. 시작 전에 원격 경로와 프로세스를 기록하고 결과 회수 후 이번 작업이 만든 자원만 종료·삭제·재조회합니다.

## 93~95차 · 전송 재개, 화면 복구, 입력 보호, 장시간 검사

[결과와 제한](Passport-Desktop-Lab-20261221/live-43/offline-74/offline-95.md) · [수치 기록](Passport-Desktop-Lab-20261221/live-43/offline-74/offline-95.json) · [수치 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-offline-95.mjs) · [로컬 재시험](Passport-Desktop-Lab-20261221/live-43/offline-74/run-offline-94.ps1) · [이전 기록 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-history-95.ps1) · [사용 방법](Passport-Desktop-Lab-20261221/live-43/offline-74/mac-preview.md)

한 제어 세션 안에서 한글 파일명과 빈 폴더가 포함된 묶음을 전송하고, 중간에 끊기면 받은 부분의 내용을 대조한 뒤 이어갑니다. 한 번에 합계 4 GiB, 최상위 16개, 하위까지 1,024개입니다. 새 화면을 확인할 때까지 제어를 막고, 붙여넣기 확인 중 Windows 클립보드가 바뀌면 전송을 중단합니다.

실기 검증을 재개할 때는 90~91차에 확인한 일반 파일과 이번에 추가한 경로를 구분합니다. Mac의 실제 폴더·클립보드 처리와 화면 갱신, 로그인·권한 전환은 아직 이번 결과로 판단할 수 없습니다. Windows Pro 접속은 보류 상태입니다. 로컬 재시험은 계정이나 실장비 없이 실행할 수 있습니다.

## 92차 · 파일이 저장된 뒤 클립보드 쓰기가 실패할 때

[복구 동작과 한계](Passport-Desktop-Lab-20261221/live-43/offline-74/recovery-92.md) · [검사 결과](Passport-Desktop-Lab-20261221/live-43/offline-74/recovery-92.json) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-recovery-92.mjs)

같은 제어 세션에서 **저장한 파일 다시 복사**를 지원합니다. 파일 저장 후 실패한 경우 원본과 같은지 검증하고 Windows 클립보드 쓰기만 다시 시도합니다. 91차의 시스템 클립보드 시험 이후 추가된 복구 기능은 격리된 모의 환경에서 검사했습니다. 실기 오류의 직접 원인은 미확정입니다.

## 91차 · 실제 시스템 클립보드

[결과와 재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-74/shell-91.md) · [숫자 기록](Passport-Desktop-Lab-20261221/live-43/offline-74/shell-91.json) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-shell-91.mjs)

Windows Home과 Mac mini에서 새 Finder·탐색기 창을 열어 일반 파일 3개씩 양쪽에 붙여넣고 도착한 파일을 원본과 비교했습니다. 실제 시스템 클립보드를 사용하는 검사는 별도 옵션으로 분리했습니다. 사용자가 직접 시험할 때는 아래의 일반 실행 파일을 사용합니다.

## 90차 · Mac mini 제어와 양방향 복사

[시험판 실행](Passport-Desktop-Lab-20261221/live-43/offline-74/Mac-mini.cmd) · [사용 방법](Passport-Desktop-Lab-20261221/live-43/offline-74/mac-preview.md) · [실기 결과와 한계](Passport-Desktop-Lab-20261221/live-43/offline-74/control-90.md) · [검산 코드](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-control-90.mjs)

Windows Home에서 **Mac mini 제어**를 선택하면 기존 Mac 화면 공유에 키보드와 마우스 입력을 보냅니다. 복사와 파일 전송은 명시적으로 요청할 때 기존 SSH 별칭을 사용합니다. **Mac mini 연결**은 보기 전용입니다. 실제 키 입력, 한글 조합, 양방향 텍스트와 파일 전송, 취소와 종료를 전용 시험 창에서 확인했습니다. 설치판에는 포함하지 않았습니다.

## 89-28~29차 · Mac mini 보기 전용 사용자 시험

[Mac mini 시험판 실행](Passport-Desktop-Lab-20261221/live-43/offline-74/Mac-mini.cmd) · [사용 방법](Passport-Desktop-Lab-20261221/live-43/offline-74/mac-preview.md) · [실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-28.md) · [장기 시험 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-28.mjs) · [수동 탭 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-manual-89-29.mjs)

Windows Home에서 Mac mini로 직접 접속하는 보기 전용 시험판을 준비했습니다. 한 연결로 2시간 동안 5,760개 표식과 119개 회차 전환을 모두 확인했습니다. 연속 이동 1,440개 중 1,438개가 150ms 이내였고 P95는 99.6ms였습니다. 원본 크기와 창 맞춤, 재접속, 21분 뒤 탭 복귀, 첫 구독을 보류한 조건에서 화면 갱신도 확인했습니다.

일반 사용 중 화면이 멈추면 마지막 갱신 이후 경과 시간, 화면 갱신 버튼에 대한 반응과 재접속 여부를 기록합니다. 갑작스러운 실제 전송 중단의 원인과 자동 복구는 확정하지 못했습니다. 90차의 입력 시험과 장시간 화면 보기 검증은 별도입니다.

## 89-27차 당시의 실험 계획

[89-27차 격리 검증](Passport-Desktop-Lab-20261221/live-43/offline-74/offline-89-27.md) · [장애 진단](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-faults-89-27.mjs) · [부하 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-cadence-89-27.mjs) · [묶음 시각](Passport-Desktop-Lab-20261221/live-43/offline-74/test-batch-89-27.mjs)

두 복구 요청을 모두 무시한 세 가지 모의 장애를 구분했습니다. 실제 Mac의 송신량을 알 수 없는 경우는 미상으로 남깁니다. 5120×2880 합성 화면의 연속 입력은 초당 143.45~143.95건을 처리했고, 순서를 바꾼 192개 구간의 마지막 갱신 표시 지연 P95는 75.086ms였습니다. 실기의 60번 지연은 재현되지 않았습니다.

2시간 숨김 모의 시험은 1,036,800건을 처리해 초당 143.983건을 기록했습니다. 총 1,441개 자원 표본에서 전용 메모리 합은 최대 509.87MiB였고 지속적인 증가가 관측되지 않았습니다. 실제 Mac의 장애 복구와 장시간 연결은 미검증입니다. [2시간 수치](Passport-Desktop-Lab-20261221/live-43/offline-74/wall-89-27.json) · [검산기](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-wall-89-27.mjs)

다음 실기는 별도 로컬 로그인으로 15분 동안 표식 720개, 회차 전환 14개, 처리 단계와 묶음 시각을 함께 확인합니다. 멈춤이 재현되면 재구독과 전체 화면 요청 전후의 수신 바이트, 쓰기 완료와 실제 표시를 비교합니다. 정상 연결만으로 장애 복구를 판정할 수 없습니다. 2시간 실기는 사용자 일정과 로그인 가능 여부를 확인한 뒤 별도로 진행합니다.

## 89-26차 실기

[89-26차 수신 중단과 복구](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-26.md) · [첫 연결](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-26.json) · [격리 시험](Passport-Desktop-Lab-20261221/live-43/offline-74/refresh-89-26.json) · [추가 연결](Passport-Desktop-Lab-20261221/live-43/offline-74/retry-89-26.json) · [첫 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-26.mjs) · [추가 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-retry-89-26.mjs)

첫 연결은 5회차 33번 뒤에 멈췄고 재구독에도 돌아오지 않았습니다. 같은 연결에서 한 번만 전체 화면을 다시 요청하는 코드를 추가했습니다. 추가 연결은 15분간 720개 모두 원본과 일치했고 연속 이동 180개가 모두 150ms 이내였습니다. P95는 120ms였습니다. 추가 연결에는 장애가 없어 Mac의 복구 응답은 미검증입니다.

다음에는 첫 연결이 멈췄을 때와 같은 조건에서 재구독과 전체 화면 요청 전후의 수신 바이트, 메시지 처리, 실제 표시 재개를 구분합니다. 지난 15분 시험보다 이번 갱신 수가 약 절반이어서 높은 부하에서의 재현성도 확인해야 합니다. 연속 이동 중 120ms 초과 9건 중 5건이 60번에 집중됐습니다. 60번의 헤더 처리 전 대기를 우선 조사합니다. 실제 연결에는 사용자의 새 로컬 로그인이 필요합니다. 2시간 실기와 제품 편입은 보류합니다.

세 시험의 [회차 내 비교](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-26.md)에서 60번과 다른 이동 구간 끝의 차이는 −15.61ms, +2.08ms, +21.24ms였습니다. 번호 자체가 원인인지 확인되지 않았습니다. 다음에는 움직임 시작 시점과 표식의 순서를 분리해 비교합니다.

## 이전 15분 재시험

[89-25차 15분 재시험](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-25.md) · [실기 수치](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-25.json) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-25.mjs) · [추가 진단 시험](Passport-Desktop-Lab-20261221/live-43/offline-74/test-sightings-89-25.mjs)

수정 후 14번 전환과 720개 표시를 확인했습니다. Mac 원본 확인은 719개로 한 건이 부족해 최종 검사는 실패했습니다. 재구독 요청은 없었습니다. 연속 이동 P95 144.5ms, 최대 286.9ms, 정지 최대 540.5ms였습니다. 실기 후 Mac 표식별 두 번의 확인 시각과 코드, Windows 수신 도우미의 쓰기 시간을 구분하는 검사를 추가했습니다. 다음에는 별도 로컬 로그인으로 같은 15분 시험에서 원본 누락과 헤더 처리 전 지연을 확인합니다. 2시간 시험은 보류합니다.

## 이전 실기 중단과 수정

[89-24차 중단 원인 검토와 수정](Passport-Desktop-Lab-20261221/live-43/offline-74/stall-89-24.md) · [중단 기록](Passport-Desktop-Lab-20261221/live-43/offline-74/stall-89-24.json) · [수치 검증](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-24.mjs)

5회차 시작부터 화면 입력이 멎어 15분 실기가 중단됐습니다. 앞 192개는 처리 단계까지 수집했습니다. 새 회차의 첫 화면이 오지 않을 때 복구 요청을 보내지 못하던 문제를 수정하고 격리 시험 7개를 통과했습니다. 최초 정지 원인과 실제 Mac 재구독 응답은 미확정입니다. 다음에는 사용자 로컬 로그인 후 같은 15분 조건에서 재검증합니다. 새 결과는 첫 실패 기록과 분리합니다.

## 이전 단계

[89-23차 표식별 지연 계측](Passport-Desktop-Lab-20261221/live-43/offline-74/markers-89-23.md) · [재생 검사](Passport-Desktop-Lab-20261221/live-43/offline-74/test-markers-89-23.mjs)

기존 단기 표식 144개로 구성한 5,760건의 처리 단계가 모두 일치했습니다. 다음은 사용자 일정이 맞을 때 Mac mini에서 15분 보기 전용 실기를 한 번 진행해 표식 720건의 단계 기록, 분당 입력 차이와 이동 지연을 확인하는 것입니다. 89-22차는 새 계측을 적용하기 전의 실기입니다.

[89-22차 15분 실기](Passport-Desktop-Lab-20261221/live-43/offline-74/soak-89-22.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-22.mjs) · [격리 검사](Passport-Desktop-Lab-20261221/live-43/offline-74/test-soak-89-22.mjs)

1.5.9 병합 후 Mac 화면 공유를 한 연결에서 15분 유지했습니다. 표식 720개와 글자 경계 재검사 180건이 모두 일치했습니다. 이동 168/180건이 150ms 이내였으며 P95 152.4ms, 최대 211.8ms로 목표에 미달했습니다. 수신 전후와 해독·표시 단계별로 10·28·44번의 지연을 구분한 뒤 재평가합니다. 2시간 실기와 제품 편입은 보류합니다.

## 이전 검증 기록

[89-21차 단기 실기와 후속 순서](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-21.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-89-21.mjs) · [구간별 표시 기록 시험](Passport-Desktop-Lab-20261221/live-43/offline-74/test-paints-89-21.mjs)

개선 → 기존 → 개선 순서의 실기 3회를 완료했습니다. 89-18차 기존판 기록 12개를 포함해 연속 이동은 각각 24개 모두 150ms 이내였습니다. P95는 기존 143.8ms, 개선 127.7ms입니다. 다음 후보는 `--window-band`입니다. 33번 전환 159.9ms와 이동 12·58번을 계속 추적합니다. 실기 종료 후 관측기의 선택적 구간 회수를 추가하고 오프라인에서 검증했습니다. 다음은 장시간 실행기와 자원 관측, 종료 시험을 마친 뒤 실제 15분 유지와 글자 화질 복원을 확인하는 것입니다. 실기 시간 제한은 그대로입니다.

[89-20차 큰 화면 해독과 탭 표시](Passport-Desktop-Lab-20261221/live-43/offline-74/lookahead-89-20.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-20.mjs)

격리 탭에서 `band`는 집중 48개 모두 통과, P95 102.86ms, 최대 119.29ms였습니다. 먼저 준비하는 방식은 최고 지연 기준을 통과하지 못했습니다. 다음 실기에는 `--window-slim` 추가 12개와 `--window-band`의 표식을 각각 검산합니다. 실기용 수신기의 `bandRows`와 `groupRows`로 두 최적화의 실제 적용 횟수를 확인합니다. 실기 판정과 제품 편입은 보류합니다.

[89-19차 부분 갱신 해독](Passport-Desktop-Lab-20261221/live-43/offline-74/residual-89-19.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-19.mjs)

고정된 시간 기록에서 화면 준비를 앞당기는 효과를 계산하면 집중 부하 P95가 122.59ms로 여전히 120ms를 넘습니다. 큰 갱신 해독과 최종 화면 전달도 함께 검토합니다.

실기 수치로 합성한 화면에서 부분 갱신 해독 시간이 55.11% 줄었습니다. 집중 부하 P95는 213.69 → 125.53ms, 150ms 이내 표식은 38 → 46개로 늘었습니다. 44번에서 최종 해독 후 직전 화면 표시를 11~15ms 더 기다렸습니다. 이 대기를 줄이는 동안 움직임 표시 빈도와 마지막 화면 정확성을 함께 확인합니다. 실기 기준 `--window-slim`의 추가 12개와 개선판 `--window-vector`의 표식·묶음 처리 타일 수는 각각 집계합니다. 이번에는 두 기기에 접속하지 않았습니다.

[89-18차 Mac mini 실기](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-18.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-89-18.mjs)

수동 로그인 창의 활성화 설정을 수정하고 실기 대조 두 번을 마쳤습니다. `--window-prefix`에서 실제 재사용은 0건이었습니다. 후속 기준은 `--window-slim`입니다. 이 방식의 연속 이동 12개가 150ms 안에 표시됐고 P95는 147.6ms였습니다. 44번 표식이 늦었던 구간의 이전 해독과 부분 갱신을 숫자 기록으로 분석합니다. 같은 방식의 실기 12개를 더 확인하기 전에는 첫 선별 결과를 확정하지 않습니다.

[89-17차 반복 측정](Passport-Desktop-Lab-20261221/live-43/offline-74/latency-89-17.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-17.mjs)

전용 스레드에 해독 개선과 잠금 단축을 적용한 `slim`, 동일한 타일의 재그리기도 생략한 `prefix`를 비교했습니다. `prefix`는 24구간씩 세 묶음이 모두 150ms 이내였습니다. 재사용이 불가능한 입력에서는 부분 갱신 처리 시간이 0.84% 늘었습니다. 실제 Mac의 재사용 빈도와 표시 지연을 측정하기 전까지 두 후보를 유지합니다. 앱 기본값과 원격 설정은 바꾸지 않았습니다.

[89-16차 전용 스레드](Passport-Desktop-Lab-20261221/live-43/offline-74/handoff-89-16.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-16.mjs)

전용 스레드만 사용한 `--tab-burst-dedicated`를 후속 후보로 둡니다. 집중 부하 47/48개가 150ms 안에 표시됐으나 반복한 4·1번은 22/24개였습니다. 89-17차에서는 반복 지연과 해독 비용을 더 확인합니다. 제품 편입과 실기 접속은 보류합니다.

[89-15차 격리 비교](Passport-Desktop-Lab-20261221/live-43/offline-74/stages-89-15.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-15.mjs)

독립 대조 2회에서 해독 시간이 약 34% 줄었습니다. 집중 부하에서 35/48개가 150ms 안에 표시됐습니다. 89-16차는 입력 처리 사이의 공백을 더 나눠 보고, 표시가 끊기는 구간과 함께 줄일 방법을 검증합니다. 기존 수치와 합성 입력으로 시작할 수 있습니다.

[89-14차 수신 대기 분석](Passport-Desktop-Lab-20261221/live-43/offline-74/queue-89-14.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/queue-89-14.mjs)

기존 합성 입력의 시간 기록을 검산했습니다. 89-15차에서는 갱신이 몰릴 때 해독과 입력 사이의 대기, 중간 출력에 걸리는 시간을 구분합니다. 실제 기기 로그인은 필요하지 않습니다.

[89-13차 결과와 재현](Passport-Desktop-Lab-20261221/live-43/offline-74/tab-89-13.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-13.mjs)

16회 합성 탭 시험을 마쳤습니다. 집중 부하에서 기존 15/48개와 두 개선을 적용한 26/48개가 150ms 안에 표시됐습니다. 전용 수신기를 빌드할 때 `-TabReplay`를 사용하며 실제 기기에는 연결할 수 없습니다. 다음에는 수신 대기와 입력 처리 순서를 확인합니다. 실기 판정은 남았습니다. 시험용 빌드와 프로필 16개는 정리했습니다.

## 이전 작업 · 89-12차

[89-12차 시험과 재현](Passport-Desktop-Lab-20261221/live-43/offline-74/continuous-89-12.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-12.mjs)

복사 순서를 지키며 같은 행의 타일을 묶는 두 번째 후보를 선택했습니다. 합성 입력의 전체 해독 시간은 29.28초에서 19.11초로 줄었습니다. 실행 옵션은 `-Replay -Continuous -CopyRuns`입니다. 실제 앱에는 연결하지 않았습니다. 다음에는 격리 탭의 수신 대기와 부분 갱신을 포함해 대조합니다. 실기 150ms 통과 여부는 미확인입니다. 임시 시험기는 정리했습니다.

## 이전 작업 · 89-11차

[89-11차 결과와 재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-74/continuous-89-11.md) · [기록 재검사](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-11.mjs)

8,728건을 네 구간으로 연속 재생했습니다. 48개 지점의 화면과 참조 상태는 일치했습니다. 큰 영역 해독에 걸린 시간이 실기 합계의 44.11%여서, 타일 구성과 처리 부담을 먼저 맞춥니다. 새로 측정할 때는 빌드 옵션 `-Replay -Continuous`를 사용합니다. Mac 로그인이 필요 없는 단계입니다. 임시 시험기는 정리했습니다.

## 이전 작업 · 89-10차

[89-10차 재생 결과](Passport-Desktop-Lab-20261221/live-43/offline-74/trace-89-10.md) · [검산과 연속 재생 범위](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-10.mjs)

합성 재생 16회와 기존 패턴 1회가 끝났습니다. 집중 부하에서는 표시 순서 변경 후 P95가 252.89ms에서 304.83ms로 길어져 기존 순서를 유지합니다. 임시 앱과 프로필 17개를 정리했습니다. 다음에는 4회 기록에서 총 8,728개 입력을 연속으로 재생합니다. 첫 이동까지 최근 75건을 포함하고, 25~79바이트 입력과 부분 갱신의 참조 화면을 보존합니다. 실기 해독 비용을 얼마나 재현하는지 먼저 비교합니다. 이 단계에는 Mac 로그인이 필요 없습니다.

## 이전 작업 · 89-9차

[89-9차 Mac mini 실기 결과](Passport-Desktop-Lab-20261221/live-43/offline-74/live-89-9.md) · [수치 재검사](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-89-9.mjs)

기존 → 개선 → 개선 → 기존 4회를 완료했습니다. 192개 표식이 모두 보였고 개선판에서 연속 이동 13/24개가 150ms 이내였습니다. P95 280.1ms로 미달했습니다. 무손실 반복 픽셀 압축은 기본으로 켜지 않습니다. 개선판에서 늦었던 11개 중 8개는 최종 전달 시작 전부터 150ms를 초과했습니다. 다음에는 실기 수치를 기반으로 큰 영역과 부분 갱신이 섞일 때 이전 해독 작업과 다음 입력이 겹치는 구간을 격리 시험합니다. Mac의 시험 창과 Windows 임시 앱은 정리했습니다.

## 이전 작업 · 89-8차

[89-8차 격리 시험 및 재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-74/blocks-89-8.md) · [동시 비교](Passport-Desktop-Lab-20261221/live-43/offline-74/loaded-89-8.json) · [단독 비교](Passport-Desktop-Lab-20261221/live-43/offline-74/solo-89-8.json) · [뷰어 검사](Passport-Desktop-Lab-20261221/live-43/offline-74/checks-89-8.json)

150ms 이내 비율은 같은 시점의 대조군 73/96에서 90/96으로 늘었습니다. 합성 P95는 159.46ms였습니다. 실기 뷰어에서 `--slot` 뒤에 `--blocks`를 추가해 무손실 전달을 선택할 수 있습니다. 다음은 로그인 일정을 맞춘 뒤 보기 전용으로 기존과 새 방식을 교차 비교하는 일입니다. `--handoff`와 `--slot`을 함께 쓰면 완전히 받은 입력이 기다리는 경우도 집계합니다. 실제 표시 요청을 뒤로 옮기는 옵션은 격리 합성 시험에서만 사용합니다.

## 이전 작업 · 89-7차

[89-7차 비교 및 재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-74/ready-89-7.md) · [동시 실행](Passport-Desktop-Lab-20261221/live-43/offline-74/loaded-89-7.json) · [단독 실행](Passport-Desktop-Lab-20261221/live-43/offline-74/solo-89-7.json) · [장시간 기록](Passport-Desktop-Lab-20261221/live-43/offline-74/soak-89-7.json)

전체 96쌍 중 수정판이 65쌍에서 빨랐고, 쌍별 차이의 중앙값은 −8.05ms였습니다. 한 픽셀 변경은 뚜렷한 개선이 없었습니다. 앱을 유지한 채 두 탭을 10회 닫은 시험에서는 첫 회 대비 마지막 회의 종료 30초 뒤 전체 메모리가 1.77MiB 높았습니다. 60초 뒤에는 처음 열기 전보다 낮았습니다.

수정판의 표시 요청 순서는 합성 단일 쓰기 경로에만 켤 수 있습니다. 실기 모드에서는 아직 동작하지 않습니다. Mac 실기 대조 전 기존 경로에서 완성된 입력이 대기하는지 계측하고, 관측만 하는 조건과 변경 조건을 분리합니다. 실제 장비의 화면과 암호를 저장하지 않고 기존 보기 전용 시간 제한을 유지합니다.

## 이전 작업 · 89-5~6차 비교

[89-5~6차 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/repeat-89-5.md) · [반복 종료](Passport-Desktop-Lab-20261221/live-43/offline-74/reopen-89-5.json) · [표시 순서 고정](Passport-Desktop-Lab-20261221/live-43/offline-74/fixed-89-6.json)

합성 이동 구간에서 같은 여섯 장을 표시해도 직전 화면의 순번에 따라 마지막 해독 이후 지연이 달라졌습니다. 36번을 표시한 쪽이 30번을 표시한 쪽보다 32쌍 모두 늦었고 차이 중앙값은 12.95ms였습니다. 기본 전달 설정은 유지합니다. 다음 비교에서는 앞으로 도착할 화면을 전제로 삼지 않고 이미 받은 갱신만으로 표시할 화면을 고릅니다. 마지막 갱신이 남거나 작은 변화가 빠지는지도 확인합니다.

앱을 다시 시작하지 않고 두 탭을 여섯 번 닫았습니다. 종료 30초 뒤 전체 전용 메모리는 첫 회보다 마지막 회가 2.74MiB 낮았습니다. GPU 프로세스는 7.98MiB 높았습니다. 시험 중 작업자와 캔버스, 공유 메모리 매핑은 닫을 때마다 0개로 돌아왔습니다.

## 이전 작업 · 89-2~4차 비교

[89-2~4차 전달과 종료 비교](Passport-Desktop-Lab-20261221/live-43/offline-74/mixed-89-2.md) · [저장 수치 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-2.mjs) · [중단과 입력 크기 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-3.mjs) · [계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

5K 합성 영상 26회로 10번과 44번의 갱신 순서를 대조했습니다. 입력을 두 건씩 넘기는 조건에서 출력 수가 같으면 지연 단축이 일관되지 않아 현행 설정을 유지합니다. 갱신 중 탭을 닫는 세 조건은 통과했습니다. 다음에는 44번 구간의 해독 완료 이후 표시까지 걸린 시간을 이전 출력과 대조합니다. 실기 재측정 전에는 기존 1분 제한을 유지합니다.

[15분 격리 기록](Passport-Desktop-Lab-20261221/live-43/offline-74/hold-89-3.json)에서 화면 대조 360건이 일치했습니다. [3분 단독 시험](Passport-Desktop-Lab-20261221/live-43/offline-74/idle-89-4.json)에서도 72건 모두 일치했습니다. 두 탭을 닫은 지 30초 뒤 GPU 프로세스의 전용 메모리가 시작 전보다 29.39MiB 높았습니다. 같은 앱에서 반복 종료 뒤에도 증가하는지 확인할 필요가 있습니다. 44번에서 이전 응답이 늦게 온 경우가 기존 7/12개, 두 건 전달 3/12개였습니다. 다음 전달 비교에서는 중간 출력 수를 고정합니다.

## 이전 작업 · 89-1차 입력 대기와 장시간 계측 준비

[89-1차 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/handoff-89-1.md) · [실기 기록 재분석](Passport-Desktop-Lab-20261221/live-43/offline-74/overlap-89.mjs) · [집계 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89-1.mjs)

이전 Mac 실기의 늦은 표식 5개 중 4개에서 도우미 전달 구간과 이전 해독이 62ms 이상 겹쳤습니다. 집계 중 기록 순서가 달라질 때 발생한 오류를 고치고 격리 탭 여섯 개에서 입력 49,200개와 종료를 확인했습니다. 다음은 44번과 10번의 입력 형태를 이용해 메인에서 앞선 쓰기를 기다리는 시간을 분리하는 합성 시험입니다. 실제 장비에 새로 연결하지 않았습니다.

[88-24차 Mac 실기 비교](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-24.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-24.mjs) · [89차 수치 재생](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-89.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

기존 Q와 공유 메모리 방식 모두 48개를 표시했습니다. 공유 메모리 방식의 첫 시도는 시간 초과로 보존하고 단계 진단을 추가한 후 실기를 완료했습니다. 연속 이동 중앙값은 188.05 → 139ms였고 5/12개가 150ms를 넘었습니다. 마지막 이동 표식 3개에서 목표를 넘겼습니다. 이전 화면 해독과 겹치는 대기를 먼저 분리합니다. 89차는 수치 반복으로 상세 기록 한도와 집계를 확인했습니다. 실행기 연동과 장시간 실기는 남아 있습니다. 실기 자동 연장과 추가 로그인은 하지 않습니다.

[88-23차 Windows 전달 경로](Passport-Desktop-Lab-20261221/live-43/offline-74/slot-88-23.md) · [모듈 빌드](Passport-Desktop-Lab-20261221/live-43/offline-74/build-slot-88-23.ps1) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-23.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

Windows 격리 시험에서 공유 메모리를 사용하니 150ms 이내 반영된 표식이 44/96 → 56/96개로 늘었습니다. 기존 Q를 비교 기준으로 두고 후보에는 `--slot`만 추가했습니다. 제품 편입과 기본값 변경은 보류합니다.

[88-22차 표식 대조](Passport-Desktop-Lab-20261221/live-43/offline-74/marks-88-22.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-22.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

같은 표식 288개가 모두 캔버스에 반영됐습니다. 준비 후 150ms 안에 반영된 표식은 기존 27/48개, RGB 25/48개였으므로 기존 Q를 유지합니다.

[88-21차 전송 검증](Passport-Desktop-Lab-20261221/live-43/offline-74/delivery-88-21.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-21.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

RGB는 앱 내부 전송량을 약 25% 줄였지만, 계속 보기에서 최신 입력의 표시 지연 중앙값이 99.78 → 105.20ms로 늘었습니다. 두 방식에서 47장씩 출력했으나 동일 번호는 15장뿐이었습니다.

[88-20차 격리 탭](Passport-Desktop-Lab-20261221/live-43/offline-74/queue-88-20.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-20.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

기본 Q는 연속 표시 전환 87건 모두 이전 출력 중 다음 해독을 진행했습니다. 선행 요청은 계속 끄고, 숨긴 뒤의 새 선행 요청을 차단했습니다. 실제 Mac의 중단 원인과 150ms 목표는 남아 있습니다.

[88-19차 합성 재생](Passport-Desktop-Lab-20261221/live-43/offline-74/bursts-88-19.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-19.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

표시를 더 합치는 방식은 보류했습니다. 전달과 다음 입력 처리를 겹치면 합성 재생은 빨라졌으나 직전 실기에서도 이미 22회 중 19회에 다음 입력이 먼저 도착했습니다.

[88-18차 복구 시험](Passport-Desktop-Lab-20261221/live-43/offline-74/recovery-88-18.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-18.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

격리 시험에서 정상 정지와 일부 수신에는 중복 구독이 없었습니다. 응답하는 송신기는 복구됐고 무응답에는 한 번만 요청했습니다. 실제 Mac의 중단 원인은 미확정입니다. Q의 마지막 표식 중앙값은 218.1ms로 8개 중 1개가 150ms 이내였습니다. 큰 영역과 부분 갱신이 섞인 구간의 해독 누적과 표시 대기를 함께 점검합니다.

[88-17차 실기 대조](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-17.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-17.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

Q의 연속 이동 중앙값이 401.25 → 186.25ms로 줄었습니다. 150ms 이내는 8/24개입니다. 기존판 4회차는 끝에서 21.938초간 갱신이 없었고 57~60번 표식을 받지 못했습니다. 중단 기록은 보존했고 추가 기존판은 완료했습니다.

[88-16차 격리 검증](Passport-Desktop-Lab-20261221/live-43/offline-74/partial-88-16.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-16.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

네 탭 화면과 종료, 손상 입력, 재연결을 확인했습니다. 일반 수신기에서 Q에만 `--partial-copies`를 붙입니다. 두 설정 모두 큰 영역 일괄 복사를 끕니다.

[88-15차 합성 대조](Passport-Desktop-Lab-20261221/live-43/offline-74/partial-88-15.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-15.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

Q는 복사 순서를 유지하면서 뒤에서 원본을 덮어쓸 위험이 있는 경우만 즉시 처리합니다. 마지막 표식 직전 부분 갱신의 누적 해독 시간이 세 배치에서 42.42~44.62% 줄고 두 축이 어긋난 배치에서 3.79% 늘었습니다.

[88-14차 실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-14.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-14.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

기존 → 후보 → 후보 → 기존 순서로 표식 192개를 확인했습니다. 이동 중앙값은 312.45 → 377.80ms로 늘었습니다. 큰 영역 일괄 복사를 기본으로 켜지 않습니다.

[88-13차 실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-13.md) · [실기 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-13.mjs) · [합성 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-dense-88-13.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

보기 전용 진단에서 48개가 모두 표시됐고 연속 이동 150ms 이내는 1/12개, 마지막 표식은 0/4개였습니다. 복사 전 직접 그리기가 전체 해독의 40.06%였습니다. 일반 수신기의 `--batch-copies`를 숨긴 격리 탭에서 검증했습니다.

[88-12차 합성 대조](Passport-Desktop-Lab-20261221/live-43/offline-74/copies-88-12.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-12.mjs) · [전용 수신기 검사](Passport-Desktop-Lab-20261221/live-43/offline-74/test-detail-88-12.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

복사가 있는 네 조건에서 누적 해독 시간이 23.49~28.33% 줄었습니다. 한 조건의 구간 끝 최장 처리 시간은 58.64 → 67.86ms로 늘었습니다. 상세 수신기와 격리 탭은 합성 입력으로 검증했습니다.

[88-11차 실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-11.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-11.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

Mac mini와 Windows Home 실기에서 기준 → 후보 → 후보 → 기준 순서로 표식 192개를 확인했습니다. 연속 이동 150ms 이내는 2/24개에서 6/24개로 늘었지만 마지막 표식은 두 방식 모두 0/8개였습니다. 기본 적용은 보류합니다.

[88-10차 합성 대조](Passport-Desktop-Lab-20261221/live-43/offline-74/replay-88-10.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-10.mjs) · [계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

실기 통계를 반영한 두 합성 패턴으로 28회 측정했습니다. 새 색차 조회는 누적 해독 시간이 7.4%와 5.4% 줄었고, 격리 탭에서 기준과 후보가 각각 72건을 처리했습니다. 88-11차에는 일반 수신기에서 기준과 `--chroma`만 비교했습니다. 이전 `--packed --sparse --paths`는 사용하지 않았습니다.

[88-9차 실기](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-9.md) · [측정값](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-9.json) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-9.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

실기 표식은 두 번 모두 48개를 확인했습니다. 첫 연결은 종료 오류로 경로 통계에서 제외했습니다. 수정 후 정상 종료한 연결에서 연속 이동 중앙값은 354.3ms, 150ms 이내는 1/12개였습니다. 계측 전용 빌드입니다. DC 동시 처리 성공률은 시도 대비 0.301%였고 부분 보정 축소는 0회였습니다. 88-10차는 입력 2,141개의 수치를 이용했습니다.

[88-8차 실기](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-8.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-8.mjs) · [계측 검사](Passport-Desktop-Lab-20261221/live-43/offline-74/test-paths-88-8.mjs) · [다음 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

표식은 96개 모두 확인했습니다. 연속 이동 중앙값은 기존 218.0ms, 개선 244.6ms였고 150ms 이내는 각각 2/12개와 4/12개였습니다. 기본 적용을 보류합니다. 88-9차에는 `-PathCounts` 전용 빌드에서 `--credits --shapes --packed --sparse --paths`로 실제 단축 경로 사용량과 대기를 구분했습니다.

[88-7차 단일 영역 최적화](Passport-Desktop-Lab-20261221/live-43/offline-74/single-88-7.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-7.mjs) · [다음 실기](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

합성 입력에서 큰 영역 해독 중앙값은 19~33%, 부분 갱신은 25~28% 줄었습니다. 혼합 무늬의 일부 최댓값은 늘었습니다. 실제 Mac에서는 이 개선 폭을 확인하지 못했습니다.

[88-6차 Mac mini 실기](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-6.md) · [합성 입력](Passport-Desktop-Lab-20261221/live-43/offline-74/sequence-88-6.mjs) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-6.mjs) · [계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

실기 입력 2,384개 모두 영역이 하나여서 묶음 후보를 적용할 수 없었습니다. 연속 이동은 중앙값 263.7ms, 150ms 이내 3/12개였습니다. 큰 영역 완전 갱신 400개와 부분 갱신 1,773개가 해독 시간의 99.8% 이상입니다.

[88-5차 합성 비교 16회](Passport-Desktop-Lab-20261221/live-43/offline-74/load-88-5.md) · [수치 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-5.mjs) · [계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

작은 영역에서 묶음 해독과 화면 우선을 함께 켜자 마지막 화면 중앙값이 160 → 64ms로 줄었습니다. 이동 입력 448개 중 개별 표시는 123 → 76개로 줄었고, 큰 영역에서는 가장 빠른 조합도 195.5ms였습니다. 88-6차 실기에서 해당 입력 구성이 관찰되지 않아 이 옵션은 기본으로 켜지 않았습니다.

[88-4차 실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88-4.md) · [수치 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88-4.mjs) · [후속 계획](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

표시 요청을 수락한 다음에도 새 입력을 계속 해독하는 사례를 확인했습니다. `--credits` 관측 후 `--priority`를 켜자 표시 가능 후 최대 대기는 145.076 → 0.530ms로 줄었습니다. 이동 중앙값은 222.3 → 236.7ms였고 150ms 이내는 각각 2/12, 3/12개였습니다. 앞선 MVS 해독이 두 회차 모두 연속 이동 지연 합계의 약 46%와 겹쳤습니다.

[88-3차 합성 대조 34회](Passport-Desktop-Lab-20261221/live-43/offline-74/credits-88-3.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88-3.mjs) · [다음 실기](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

일반 합성 조건에서는 실기의 27건·61건 묶음이 재현되지 않았습니다. 표시 요청을 지연시킨 조건에서만 최종 후보가 각 1회 중간 화면을 표시했습니다. 첫 변화 중앙값은 140 → 54.5ms, 마지막 번호는 58.5 → 71.5ms였습니다. 88-4차 실기에서는 첫 시험 표식 이후 보조 요청 조건을 충족하지 않아 `--guard`를 사용하지 않았습니다.

[88-2차 실기 교차 검증](Passport-Desktop-Lab-20261221/live-43/offline-74/live-88.md) · [실기 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-88.mjs)

기존 → 개선 → 개선 → 기존 네 번 모두 48개를 표시했습니다. 연속 이동 중앙값은 327.4 → 260.3ms, P95는 501.6 → 432.8ms, 150ms 이내는 2/24 → 3/24개로 목표 미달입니다. 반대 순서로 비교한 두 번째 쌍에서는 개선 후보가 느렸습니다. 재요청은 발동하지 않았습니다. 장시간 실기는 별도로 남았습니다.

## 직전 진행 기록

[88-1차 수신 대기와 해독 비교](Passport-Desktop-Lab-20261221/live-43/offline-74/flow-88.md) · [수치 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-88.mjs) · [판정 기준](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md)

15회 합성 시험의 입력 18,495건에서 내부 시각 역전은 1,225건에서 0건으로 줄었습니다. 기준과 결합 후보의 150ms 이내 표시는 225/768개와 234/768개였습니다. 마지막 번호 표시 중앙값은 113.5ms에서 126ms로 늘었습니다. 128KiB를 유지하며 해독 변경은 비교용으로만 켭니다. 이전 실기 대기 3,245회의 시간은 기록되지 않아 추정하지 않습니다.

[87차 Mac 실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/live-87.md) · [실기 검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-live-87.mjs)

87차 개선판에서 표식 48개를 모두 표시했습니다. 연속 이동 중앙값은 203.1ms, P95는 324.1ms였고 150ms 이내는 3/12개입니다. 초기 멈춤은 재현되지 않았습니다.

[87차 결과와 실행 방법](Passport-Desktop-Lab-20261221/live-43/offline-74/synthetic-87.md) · [검산](Passport-Desktop-Lab-20261221/live-43/offline-74/verify-87.mjs)

실기는 Windows Home에서 사용자가 직접 로그인할 수 있을 때만 진행합니다. 격리 탭의 `--stable` 뒤에 기존판은 `--flow`, 개선 후보는 `--retry --tuned --flow --lean`을 지정합니다. 공통 시계를 양쪽에 적용하고 자동 전송 활성화, 초기 화면 후 미수신, 버퍼 대기 시간, 복사 절감량, 표식 누락과 이동 지연을 대조합니다. 재요청 효과는 모의 송신기에서만 확인했습니다.

[86~89차 실행 계획과 판정 기준](Passport-Desktop-Lab-20261221/live-43/offline-74/plan-86.md) · [86-1차 완료 결과](Passport-Desktop-Lab-20261221/live-43/offline-74/stages-86-1.md)

[86-2차 실기 2회](Passport-Desktop-Lab-20261221/live-43/offline-74/live-86-2.md)에서 첫 연결의 이동 중앙값은 421.4ms였고, 앞선 MVS 해독과 겹친 시간은 이동 전체의 약 62.8%입니다. 두 번째 연결은 초기 화면 뒤 60초간 새 화면 0건입니다. 실기 암호는 사용자 로컬 입력으로만 받습니다.

## 85차 실기와 86차 예비 검사

[결과](Passport-Desktop-Lab-20261221/live-43/offline-74/live-85.html) · [실기 데이터](Passport-Desktop-Lab-20261221/live-43/offline-74/live-85.json) · [합성 유지 시험](Passport-Desktop-Lab-20261221/live-43/offline-74/hold-86.json) · [재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-74/README.md)

탭 → 독립 → 독립 → 탭 순서로 Mac mini에 네 번 직접 접속했습니다. 192개 표식이 모두 보였고 시험 문자 판정 차이는 0입니다. 이동 중앙값은 탭 409ms와 독립 뷰어 651.5ms이고 150ms 이내는 각각 1/24와 0/24입니다. 독립 뷰어는 이동 지연 합계의 85.6%가 앞선 MVS 작업에 쓰였습니다. 탭은 묶음 첫 처리 전 중앙값이 281.6ms로 길지만 같은 원인으로 단정하지 않습니다. 앱 내부 전송량은 1.8% 줄었습니다. 기본값은 유지합니다.

86차 예비 검사로 Windows 루프백 두 탭 5분간 6,002개 갱신, 60회 탭 전환, 정지 화면 120회 전수 대조를 마쳤습니다. 실제 Mac 장시간 연결 및 화질 복원은 아직 검사하지 않았습니다. 다음 실기에는 사용자가 직접 로그인하고 Windows Pro는 계속 제외합니다. 표식 제출에서 첫 갱신까지 앞선 수신기 처리가 차지한 구간을 새로 추가한 activity로 측정하고, 실제 회선의 대기와 분리할 수 있는 범위를 확인합니다. 차이 전송 효과가 작으므로 대기 및 해독 시간 단축을 우선합니다.

## 84-1~84-4차 · 부분 갱신과 수신 대기

[사전 조사](Passport-Desktop-Lab-20261221/live-43/offline-74/regions-research.md) · [결과](Passport-Desktop-Lab-20261221/live-43/offline-74/regions.html) · [숫자 원자료](Passport-Desktop-Lab-20261221/live-43/offline-74/regions-results.json) · [재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-74/README.md)

Windows 격리 앱에서 부분 전송, 한 건 선읽기와 버퍼 재사용, 이동 시 비교 생략을 18회 대조했습니다. 최종 후보 stable의 앱 내부 전송량은 같은 출력 대비 33.9% 감소했습니다. 이동 중앙값은 기준과 같은 30ms이며 별도 전수 비교에서 65장의 모든 바이트가 일치했습니다. 초당 50회 큰 변화는 96개 중 41개만 개별 표시했고 마지막 표식 최대 지연이 기준 85ms에서 131ms로 늘었습니다. 바뀐 기능은 기본값에서 꺼 두었습니다.

## 84차 · 실제 Mac 화면의 기존판과 수정본 대조

[실기 결과](Passport-Desktop-Lab-20261221/live-43/offline-74/live-84.html) · [측정 절차](Passport-Desktop-Lab-20261221/live-43/offline-74/README.md) · [기존판 수치](Passport-Desktop-Lab-20261221/live-43/offline-74/live-84-baseline.json) · [수정본 수치](Passport-Desktop-Lab-20261221/live-43/offline-74/live-84-optimized.json)

두 번 모두 번호 48개를 모두 표시했고 최종 번호와 시험 문자의 흑백 분류가 일치했습니다. 이동 중 중앙값은 506.1ms → 444.5ms, P95는 578.7ms → 521.9ms였습니다. 수정본 이동 12건 모두 목표를 넘겼고 11건은 출력 묶음의 첫 갱신 처리 이전부터 150ms를 초과했습니다. 앱 내부 차이 전송은 부분 갱신을 지원하지 않으며 실제 적용 0회입니다. 기기별 원인과 물리적 깜빡임은 확정할 수 없습니다.

## 81~83차 · 합성 5K 과부하와 무손실 전송

[비교 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/bursts.html) · [20회 수치](Passport-Desktop-Lab-20261221/live-43/offline-74/bursts-results.json) · [재현과 84차 준비](Passport-Desktop-Lab-20261221/live-43/offline-74/README.md)

Windows Home의 숨김 시험 탭에서 Mac 연결 없이 이전 갱신의 해독이 늦어질 때 밀리는 현상을 재현했습니다. 수정 후보는 AVX2 색상 계산 최적화와 전체 표시 데이터의 무손실 차이 전송을 함께 사용합니다. 한 장 선처리는 과부하에서 결과가 엇갈려 최종 대조에서 껐습니다. 최종 두 번씩의 비교에서 초당 15회는 150ms 이내 표시 72/96 → 95/96개, 30회는 40/96 → 51/96개였습니다. 50회는 지연 중앙값 386.5 → 224ms였습니다. 시각 역전이 관찰된 프로세스 경계는 합쳐서 해석합니다.

## 79~80차 · 실제 Mac mini 화면을 Windows의 격리된 Passport 탭에 표시

[실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/live.html) · [79차 수치](Passport-Desktop-Lab-20261221/live-43/offline-74/live-79.json) · [80차 수치](Passport-Desktop-Lab-20261221/live-43/offline-74/live-80.json) · [실행 및 검증](Passport-Desktop-Lab-20261221/live-43/offline-74/README.md)

두 연결에서 각각 번호 48개 모두 850ms 이내에 표시했습니다. 정지 중 중앙값은 93ms와 102ms였습니다. 연속 이동 중 24개 모두 목표 150ms를 초과했습니다. 연결별 중앙값은 570.5ms와 539ms, P95는 772.1ms와 667.1ms입니다. Windows 앱이 네이티브 수신기의 출력을 다 받은 뒤 캔버스에 반영하는 구간은 80차 연속 이동 중앙값 11.9ms였고 이때 이미 수신까지 중앙값 526.4ms가 지났습니다. 화면 번호로 확인한 결과이며 입력 지연과 무손실 품질은 측정하지 않았습니다.

80차 이동 중 12건 모두 여러 갱신이 합쳐졌습니다. 마지막 갱신 처리 시작까지의 중앙값 445.8ms를 Mac이나 네트워크 한쪽에 귀속하면 안 됩니다. 후속 코드에서 묶음의 첫 처리와 마지막 처리 사이 간격, 해독 작업 합계와 경과 시간을 추가했습니다. 모의 앱 72회와 별도 병합 예시까지만 확인했습니다. 다음에는 같은 시간 간격과 전송 조건에서 이 수치를 실측하고 독립 뷰어와 탭 실행 순서를 바꾸어 대조합니다. 추가 실기는 사용자가 직접 로그인할 수 있을 때만 진행합니다. 실기 시험 창과 수신기 종료 및 임시 작업 폴더 정리를 확인했습니다.

## 74~78차 · 표시 지연과 실험 탭

[결과 보고서](Passport-Desktop-Lab-20261221/live-43/offline-74/index.html) · [실행 방법](Passport-Desktop-Lab-20261221/live-43/offline-74/README.md) · [단기 측정](Passport-Desktop-Lab-20261221/live-43/offline-74/performance.json) · [장시간 검사](Passport-Desktop-Lab-20261221/live-43/offline-74/stability.json)

새 수신기는 모든 갱신을 순서대로 해독하고 최근 화면의 변경 셀만 탭에 전달합니다. 독립적인 블록 계산에는 최대 4개 작업 스레드를 사용합니다. 기본값은 다음 한 장의 선처리를 끕니다. 합성 입력에서 Windows·Mac용 임시 Passport 앱의 실제 SSH·SFTP와 네이티브 화면 수신기를 함께 확인했습니다. 실기 연결은 이후 79~80차에서 확인했습니다.

최종 수신기는 2시간에 합성 화면 216,000개를 처리했습니다. 두 OS의 최종 앱은 각각 75분 동안 261회 탭 전환, 170회 화면 대조, 89회 SFTP 조회를 통과했습니다. 단독 Windows 5K 합성 탭은 초당 10회일 때 90/90회와 중앙값 112ms, 초당 30회일 때 25/90회와 중앙값 241ms였습니다. Windows의 장시간 작업 집합 증가와 실제 회선의 지연은 추가 관찰 항목입니다.

Windows 실기 후보는 77차의 블록 병렬 처리와 기존 100ms 자동 MVS입니다. 목표는 실제 이동 지속 중앙값과 P95, 짧은 정지 변화의 기한 내 표시와 누락, 마지막 화면의 일치 여부를 같은 연결 조건에서 73차와 비교하는 것입니다. 이 단계는 Mac 사용자가 로컬 창에 직접 입력할 수 있을 때만 진행합니다. Windows Pro의 RDP 로그인 보류는 유지합니다.

## 73차까지 확인한 내용

[기본 복사 디코더 2시간](Passport-Desktop-Lab-20261221/live-43/offline-68/soak.json) 216,000프레임과 [Windows 격리 앱 75분](Passport-Desktop-Lab-20261221/live-43/offline-68/long-tabs.json) 탭 전환 261회를 통과했습니다. 빠른 복사의 다시간 안정성, 실제 화면 공유를 탭에 직접 연결하는 작업과 실회선 장기 검사는 남아 있습니다.

[68~73차 보고서](Passport-Desktop-Lab-20261221/live-43/offline-68/index.html)와 [검사 절차](Passport-Desktop-Lab-20261221/live-43/offline-68/README.md)가 최신입니다. Windows 네이티브 뷰어에서 Mac mini 원본 5120×2880을 2560×1440으로 표시했습니다. 기본 복사 연결의 이동 지속 중앙값은 677.5ms였습니다. 두 번째 연결의 빠른 복사와 자동 MVS는 96개가 모두 850ms 이내에 표시됐고 이동 지속 중앙값은 405ms, P95는 491ms였습니다. 처리 후 요청은 96개 중 51개가 표시되지 않았습니다. 두 연결은 당시 부하와 처리량이 달랐습니다.

두 운영체제에서 1.5.8 기준 소스를 임시 빌드해 합성 화면과 SSH·파일 탭을 함께 검사했습니다. 기존 앱에 실험 파일을 직접 덮어쓰지 않습니다. 숨김 시험 앱 생성기는 [격리 빌드](Passport-Desktop-Lab-20261221/live-43/offline-68/app/build.mjs), 회귀 절차는 [탭 검사](Passport-Desktop-Lab-20261221/live-43/offline-68/app/check.mjs)입니다. 실기 수신은 별도 뷰어에만 연결됐습니다. 실제 Windows Pro RDP는 이번에 접속하지 않았습니다.

[64~67차 보고서](Passport-Desktop-Lab-20261221/live-43/offline-64/index.html)와 [재검사 절차](Passport-Desktop-Lab-20261221/live-43/offline-64/README.md)는 초기 합성 기준입니다. Windows에서 MVS 본문 해석, 참조 관리, 축소 및 별도 작업 프로세스의 공유 메모리 출력을 검증했습니다. 합성 5K 처리 중앙값은 개선 JS 203.003ms, C++ 원본 전달 130.7475ms, C++ 축소 전달 96.018ms였습니다. 당시 5분간 120,942회 반복했습니다.

[63차 보고서](Passport-Desktop-Lab-20261221/live-43/offline-63/index.html)와 [재현 방법](Passport-Desktop-Lab-20261221/live-43/offline-63/README.md)에 Windows 단독 시험을 정리했습니다. 새 JS 렌더러는 합성 5K 혼합 화면의 파이프 처리 중앙값을 265.462ms에서 196.195ms로 줄였습니다. 반복 기준 화면은 0.265ms 느렸습니다. C++ 시제품은 타일의 역변환과 픽셀 생성만 담당합니다. 이 결과는 실기 지연 개선을 입증하지 않습니다.

[62차 실기 보고서](Passport-Desktop-Lab-20261221/live-43/offline-62/index.html)와 [재현 절차](Passport-Desktop-Lab-20261221/live-43/offline-62/README.md)를 먼저 확인합니다. [61차 계측](Passport-Desktop-Lab-20261221/live-43/offline-61/README.md)을 켜고 네 조건을 비교했습니다. 192건 모두 표시됐고 190건이 기한을 지켰습니다. 이동 지속 중앙값은 557.5ms였습니다. 이전 화면의 MVS 호출이 지속 표본 48건의 지연 합에서 79.5%였습니다. [59차](Passport-Desktop-Lab-20261221/live-43/pipeline.html)와 실행 환경 및 처리량에 차이가 있어 두 세션의 중앙값 차이를 개선 효과로 해석하지 않습니다. 실기 창과 임시 도구는 정리했습니다.

## 초기 연구 당시 재개 항목

- live-43에서 `pwsh -NoProfile -File ./offline-61/verify.ps1 -Runs 3`으로 재검사합니다. 이전 회귀 검사도 포함합니다. 외부 디코더 의존성, 실기 암호, 개인 자료는 이 커밋에 없습니다.
- `node --permission --allow-fs-read=. ./offline-68/verify.mjs --paced --soak`로 앞선 실측, 혼합 처리, 플랫폼과 장시간 검사를 확인합니다. 63차 JS와 C++는 뷰어 선택 옵션이며 둘 다 혼합 검사에 통과했습니다. 기존 네이티브 빠른 복사, 선읽기, 자동 MVS 조합을 실기 대조 기준으로 유지합니다.
- `node --permission --allow-fs-read=. ./offline-74/verify.mjs`로 화면 일치, 병렬 처리, 탭 수명과 장시간 검사 결과를 다시 확인합니다. 실제 회선에서의 장시간 연결, 사용자 입력, 권한 제어는 추가 검증이 필요합니다.
- 실기 후보가 생기면 사용자와 일정을 맞춰 계측을 켜고 끈 차이와 조건 순서의 영향을 확인합니다. 네 조건의 이동 지속 중앙값 차이는 기존 대비 최선의 경우 7ms였고 세션마다 차이가 커 기본값은 유지합니다. 60차의 중복 축소 억제는 합성 시험 전용입니다.
- 처리 후 요청은 이동에 유리했지만 작은 변화가 늦거나 누락됐습니다. 자동 MVS는 정지 구간에 유리했습니다. 전송량 단독 기준은 정지 336건 중 44건을 오판했습니다. 실제 전환 전에 자동 전송 중지·재구독과 미처리 응답을 검증합니다. 정지·이동·멈춘 직후의 기한 내 표시, 중앙값·P95, 전송량과 마지막 화면 일치를 함께 비교합니다.
- Apple 고성능 방식은 4:4:4 하드웨어 디코딩과 물리 화면 가림 문제가 남습니다. 현재 UHD 630의 D3D11 표준 4:4:4 프로필은 확인되지 않았습니다. 60차 보고서에 참고 문헌과 한계가 있습니다.
- Orbit 선배포용 두 기능 패치는 당시의 비교 자료입니다. 1.5.8 이상에 중복 적용하지 마세요. 제품 편입 단계에는 최신 공개 앱을 기준으로 새 브랜치에서 필요한 부분만 이식합니다.
