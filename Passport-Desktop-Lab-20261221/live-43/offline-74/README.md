# 74~89차 · 병렬 수신과 Passport 실험용 탭

[결과 보고서](index.html) · [단기 측정](performance.json) · [유지 시험](stability.json) · [직전 실기](../offline-68/index.html)

## 89-12차 · 연속 화면의 타일 복사 최적화

[성능 비교와 재현](continuous-89-12.md) · [실행기](continuous-89-12.mjs) · [검산](verify-89-12.mjs)

합성 입력 8,728건을 두 순서로 비교해 전체 해독 시간이 34.73% 줄었습니다. 실제 150ms 목표는 미확인입니다. 다음에는 부분 갱신과 탭의 대기를 함께 봅니다.

## 89-11차 · 화면 해독기 연속 재생

[실기와 합성 해독 시간 비교](continuous-89-11.md) · [측정 수치](continuous-89-11.json) · [검산](verify-89-11.mjs)

이동 구간 8,728건을 처리하고 표식 48개 지점의 화면과 참조 상태를 대조했습니다. 큰 영역이 실기와 합성 해독 시간 차이의 84.42%를 차지해 이 단계의 재현성을 먼저 개선합니다.

## 89-10차 · 실기 입력 간격과 집중 부하 재생

[비교와 다음 시험](trace-89-10.md) · [실기 대기 구간](pressure-89-10.mjs) · [검산](verify-89-10.mjs) · [기록 간격](trace-89-10.json) · [집중 부하](burst-89-10.json) · [기존 방식 확인](legacy-89-10.json)

집중 부하에서 표시 요청 순서를 변경하면 150ms 이내 표시가 16/48개에서 18/48개로 늘었지만 P95가 252.89ms에서 304.83ms로 길어졌습니다. 기존 순서를 유지합니다. 다음 시험은 앞선 입력의 해독이 겹치는 구간까지 포함하는 연속 재생입니다.

## 89-9차 · Mac mini 실기 교차 비교

[표시 지연과 압축 효과](live-89-9.md) · [검산](verify-live-89-9.mjs) · [기존 1](live-89-9-1.json) · [개선 2](live-89-9-2.json) · [개선 3](live-89-9-3.json) · [기존 4](live-89-9-4.json)

## 89-8차 · 반복 픽셀 무손실 전달

[측정과 재현 절차](blocks-89-8.md) · [동시 비교](loaded-89-8.json) · [단독 비교](solo-89-8.json) · [탭 전환](tabs-89-8.json) · [뷰어와 예외 검사](checks-89-8.json)

## 89-7차 · 이미 받은 갱신과 장시간 반복 연결

[비교 및 검증 결과](ready-89-7.md) · [동시 실행](loaded-89-7.json) · [단독 실행](solo-89-7.json) · [닫기](close-89-7.json) · [장시간 기록](soak-89-7.json) · [표시 검산](verify-89-7.mjs) · [메모리 검산](verify-89-5.mjs)

## 89-5~6차 · 반복 종료와 같은 화면 순서에서의 지연

[결과와 재현 절차](repeat-89-5.md) · [메모리](reopen-89-5.json) · [화면 순서 고정](fixed-89-6.json) · [메모리 검산](verify-89-5.mjs) · [지연 검산](verify-89-2.mjs)

## 89-2~4차 · 5K 합성 갱신과 입력 전달

[비교 보고서](mixed-89-2.md) · [대용량 입력](mixed-89-2.json) · [전송량 대조](sized-89-3.json) · [닫기](close-89-3.json) · [전달 검산](verify-89-2.mjs) · [종료 검산](verify-89-3.mjs) · [계획](plan-86.md)

[15분 유지](hold-89-3.json) · [탭을 닫은 뒤 메모리](idle-89-4.json) · [유지·메모리 검산](verify-86.mjs)

## 89-1차 · 해독과 전달 시간 분리 및 다중 탭 집계

[결과](handoff-89-1.md) · [이전 실기 대조](overlap-89.mjs) · [격리 시험 기록](handoff-89-1.json) · [검산](verify-89-1.mjs)

## 89차 · 장시간 계측 준비

[구간 집계](app/checkpoint-89.mjs) · [가속 재생 검증](verify-89.mjs) · [계획](plan-86.md)

## 88-24차 · Mac mini 실기와 Windows 공유 메모리 비교

[보고서](live-88-24.md) · [기존 Q](pipe-88-24.json) · [공유 메모리](slot-88-24.json) · [대기 종료와 합성 재검사](status-88-24.json) · [검산](verify-88-24.mjs) · [연결 단계 검사](test-stages-88-24.mjs)

## 88-23차 · Windows 공유 메모리 전달과 표시 대기

[보고서](slot-88-23.md) · [이전 표식 재계산](latency-88-23.mjs) · [교차 비교](slot-88-23.json) · [전송 직후 요청](post-88-23.json) · [격리와 해제](integrity-88-23.json) · [검산](verify-88-23.mjs) · [후속 계획](plan-86.md)

## 88-22차 · 같은 표식이 캔버스에 나타나는 시간

[보고서](marks-88-22.md) · [픽셀 확인 및 대조](marks-88-22.json) · [준비 후 시험](warm-88-22.json) · [검산](verify-88-22.mjs) · [후속 계획](plan-86.md)

## 88-21차 · 화면 전달 구간별 지연과 전송량

[보고서](delivery-88-21.md) · [분할 전송](slices-88-21.json) · [RGB와 버퍼 재사용](opaque-88-21.json) · [순서 교차](confirm-88-21.json) · [고정 크기](fixed-88-21.json) · [검산](verify-88-21.mjs) · [후속 계획](plan-86.md)

## 88-20차 · 해독 대기, 출력 겹침과 숨김 탭

[보고서](queue-88-20.md) · [기본 8회](queue-88-20.json) · [선행 요청 비교](paint-88-20.json) · [숨김 탭 수정 후](visibility-88-20.json) · [검산](verify-88-20.mjs) · [후속 계획](plan-86.md)

## 88-19차 · 표시 횟수와 다음 입력 처리

[보고서](bursts-88-19.md) · [묶음 시험](bursts-88-19.json) · [동시 처리 시험](overlap-88-19.json) · [검산 부하 제외](light-88-19.json) · [검산](verify-88-19.mjs) · [후속 계획](plan-86.md)

## 88-18차 · 갱신 중단과 마지막 표식 지연

[보고서](recovery-88-18.md) · [격리 수치](recovery-88-18.json) · [검산](verify-88-18.mjs) · [실기 기록 재분석](tail-88-18.mjs) · [후속 계획](plan-86.md)

시험 창에서 송신과 표시가 다르다고 확인된 경우에만 구독을 제한적으로 다시 요청했습니다. 정상 정지, 일부 수신, 무응답과 탭 종료도 검사했습니다. 일반 화면에서 자동으로 적용하지 않습니다.

## 88-17차 · Mac mini 부분 갱신 실기 교차 비교

[보고서](live-88-17.md) · [실기 수치 5회](live-88-17.json) · [검산](verify-live-88-17.mjs) · [자원 측정](app/resources-88-17.mjs) · [후속 계획](plan-86.md)

## 88-16차 · 격리 수신기와 네 탭의 부분 갱신

[보고서](partial-88-16.md) · [수치](partial-88-16.json) · [검산](verify-88-16.mjs) · [수신기 시험](test-partial-88-16.mjs) · [네 탭 시험](app/partial-88-16.mjs) · [후속 계획](plan-86.md)

## 88-15차 · 부분 갱신의 복사 순서와 해독 시간

[보고서](partial-88-15.md) · [합성 수치](partial-88-15.json) · [검산](verify-88-15.mjs) · [경계 시험](check-88-15.hpp) · [후속 계획](plan-86.md)

## 88-14차 · 일괄 복사 실기 교차 비교

[보고서](live-88-14.md) · [실기 수치](live-88-14.json) · [부분 갱신 검사](partial-88-14.json) · [검산](verify-live-88-14.mjs) · [후속 계획](plan-86.md)

## 88-13차 · Mac mini 복사 비용 실측과 방향별 합성 비교

[보고서](live-88-13.md) · [실기 수치](live-88-13.json) · [실기 검산](verify-live-88-13.mjs) · [합성 수치](dense-88-13.json) · [합성 검산](verify-dense-88-13.mjs) · [후속 계획](plan-86.md)

## 88-12차 · 타일 복사 순서와 색차 부호 길이 합성 대조

[보고서](copies-88-12.md) · [기본 24회](copies-88-12.json) · [역순 8회와 진단 검사](confirm-88-12.json) · [검산](verify-88-12.mjs) · [전용 수신기 검사](test-detail-88-12.mjs) · [후속 계획](plan-86.md)

## 88-11차 · Mac mini 색차 해독 실기 교차 비교

[실기 보고서](live-88-11.md) · [실기 수치](live-88-11.json) · [추가 합성 계측](detail-88-11.json) · [검산](verify-live-88-11.mjs) · [후속 계획](plan-86.md)

## 88-10차 · Mac 갱신 통계와 일치하는 합성 대조

[결과 보고서](replay-88-10.md) · [20회 측정](replay-88-10.json) · [8회 추가 대조](confirm-88-10.json) · [검산](verify-88-10.mjs) · [후속 계획](plan-86.md)

## 88-9차 · 실제 해독 경로 사용량과 작업 대기

[실기 보고서](live-88-9.md) · [실기 수치](live-88-9.json) · [중단 회차 표식](incomplete-88-9.json) · [검산](verify-live-88-9.mjs) · [후속 계획](plan-86.md)

## 88-8차 · 단일 영역 최적화 Mac mini 실기 대조

[실기 보고서](live-88-8.md) · [측정값](live-88-8.json) · [검산](verify-live-88-8.mjs) · [후속 계측 검사](test-paths-88-8.mjs) · [후속 계획](plan-86.md)

## 88-7차 · 단일 영역과 부분 갱신의 해독 최적화

[합성 대조 결과](single-88-7.md) · [측정값](single-88-7.json) · [검산](verify-88-7.mjs) · [다음 실기](plan-86.md)

## 88-6차 · Mac mini의 단일 영역 갱신과 해독 비용

[실기 보고서](live-88-6.md) · [측정값](live-88-6.json) · [합성 입력](sequence-88-6.mjs) · [검산](verify-live-88-6.mjs) · [후속 계획](plan-86.md)

## 88-5차 · 작은 영역 묶음 해독과 이동 후반 지연

[합성 비교 16회](load-88-5.md) · [측정값](load-88-5.json) · [검산](verify-88-5.mjs) · [다음 실기](plan-86.md)

## 88-4차 · 실제 Mac 화면의 표시 요청과 해독 대기

[실기 보고서](live-88-4.md) · [측정값](live-88-4.json) · [검산](verify-live-88-4.mjs) · [후속 계획](plan-86.md)

## 88-3차 · 표시 요청 대기와 중간 화면 표시

[합성 34회 결과와 재현](credits-88-3.md) · [측정값](credits-88-3.json) · [검산](verify-88-3.mjs) · [계측 검사](test-credits.mjs) · [후속 계획](plan-86.md)

## 88-2차 · Mac mini 교차 측정 4회

[실기 보고서](live-88.md) · [수치](live-88.json) · [검산](verify-live-88.mjs) · [후속 계획](plan-86.md)

## 88-1차 · 수신 버퍼 대기, 공통 시계와 해독 비교

[합성 결과와 재현](flow-88.md) · [수치](flow-88.json) · [검산](verify-88.mjs) · [시계 검사](test-flow.mjs) · [버퍼 검사](test-pressure.ps1)

## 87차 · 개선판 Mac mini 실기

[실기 결과](live-87.md) · [수치](live-87.json) · [검산](verify-live-87.mjs) · [다음 계획](plan-86.md)

## 87차 · 첫 화면 재요청과 MVS 해독 실험

[합성 결과 및 재현](synthetic-87.md) · [측정값](synthetic-87.json) · [검산](verify-87.mjs)

## 86-2차 · Mac mini 실기와 첫 화면 이후 갱신 실패

[두 차례 실기 결과와 후속 검사](live-86-2.md) · [측정 수치](live-86-2.json) · [검산](verify-86-2.mjs)

## 86-1차 · 계측 검증

[합성 결과와 재현 방법](stages-86-1.md) · [측정 수치](stages-86-1.json) · [후속 계획](plan-86.md)

## 85차 · Mac mini 직접 연결 비교

[실기 결과](live-85.html) · [수치](live-85.json) · [검증](verify-85.mjs)

실제 사용자가 Windows Home의 로컬 로그인 창에서 직접 네 번 인증했습니다. Mac 설정을 바꾸거나 Windows Pro에 접속하지 않았습니다. 판정과 제한은 보고서를 참고합니다.

1. 79~80차와 동일한 로컬 대상 확인, 저장된 SSH 호스트 지문과 화면 공유 공개키 지문 확인을 매 연결마다 수행합니다. 2560×1440 표시, 5120×2880 전송, 모니터 한 대라는 전제를 확인합니다. 사전에 사용자와 시험 시간을 맞춥니다. SSH는 자동으로 닫히는 시험 창과 시간 비교에만 씁니다.
2. 84-1~84-4차 격리 탭에서 `node ./stream/preview.mjs --live --show --measure --stages --compact --regions --pipeline --stable`을 사용합니다. 시험 문자 마스크는 79~80차와 같습니다. 별도의 정상 빌드에는 측정 기능을 넣지 않습니다.
3. 독립 뷰어는 `live-43` 내부의 전용 빈 경로에서 `./offline-64/build.ps1 -OutputDirectory $native`로 빌드합니다. 아래 설정으로 외부 연결이 없는 검사를 먼저 실행합니다.

```powershell
$flags = @('-Scope','Live','-Repeat','1','-MvsCompare','-MvsPaced','-BulkCopy','-FastPixels','-ReadAhead','-MeasureQueue','-NativeWorker',"$native/worker.exe")
pwsh -NoProfile -STA -File ./mac-frame.ps1 @flags -DecoderCheck
```

4. 실기 시 `-DecoderCheck`를 빼고 `-MeasureStages`와 검증한 주소·계정·공개키 지문을 지정합니다. `-Repeat 1`은 독립 뷰어에서 시작부터 자동 전송만 사용하는 단일 시험입니다. 기존 `-Repeat 4`는 그대로 유지됩니다. 탭 → 독립 → 독립 → 탭 순서로 각각 새 연결을 만들며 매번 Mac 시험 창과 작업자 종료를 확인합니다. 직접 로그인한 비밀번호와 화면을 파일로 저장하지 않습니다.
5. 독립 뷰어의 숫자 기록은 `offline-62/compare.mjs`의 `collect(input,'singlePush')`로 검사합니다. 결과에는 탭의 `measured`, `traffic`, `localTransfer`, `previewReport` 및 독립 뷰어의 숫자 결과만 남깁니다. `live-43`에서 `node --permission --allow-fs-read=. ./offline-74/verify-85.mjs`로 구간 합계와 표시, 글자 품질, 연결 종료 및 손상 자료 거부를 재검산합니다. 배열 값은 표본 수, 150ms 이내 수, 중앙값, P95, 최댓값 순입니다. 이전 결과의 `timely`와 `withinSlot`은 150ms 기준이 아닙니다.
6. 다음 탭 측정에는 `activity`를 추가했습니다. 표식 제출부터 표시 묶음의 첫 처리 시작까지를 이전 수신기 작업 구간과 겹치는 시간으로 분석합니다. 작업 구간은 수신기 내부 대기를 포함하며 누락 또는 잘못된 시각은 null로 구분합니다. 85차 수치에는 소급하지 않습니다.

## 86차 예비 검사 · 합성 화면 두 탭

[검사 코드](app/hold.mjs) · [수치](hold-86.json) · [재계산](verify-86.mjs)

84-1~84-4차 빌드의 `regions.bin`을 사용해 임시 앱에서 `node ./stream/hold.mjs 60`을 실행합니다. 로컬 루프백만 사용하며 실제 계정 로그인과 외부 접속은 없습니다. 한 주기는 5초입니다. 각 탭에 초당 10회씩 MVS 이동, 원시 데이터와 Zlib 표식을 보내고 50번째 갱신마다 원시 데이터로 배경을 복원합니다. 활성 탭을 확인하고 다른 탭으로 전환해 전체 픽셀과 탭 식별 표식을 대조합니다. 두 연결에서 모두 확인한 뒤 다음 주기로 넘어갑니다. 메모리 측정은 약 30초 간격입니다. `checks`는 순서대로 활성 탭의 로컬 전송 시작부터 검사 시점, 다른 탭의 전환 명령부터 검사 시점까지 걸린 ms입니다. 자동화 폴링을 포함하므로 정확한 화면 복원 시각은 이 값보다 빠를 수 있습니다. 실제 Mac의 장시간 연결과 자동 화질 복원은 별도 검증 대상입니다.

## 84-1~84-4 · 부분 화면 전송과 수신 대기

[사전 조사](regions-research.md) · [비교 보고서](regions.html) · [숫자 원자료](regions-results.json) · [재계산](verify-bursts.mjs)

아래 81~83차 절차에서 `-TileTeam -FastLuma`로 빌드한 Windows 임시 앱 한 곳을 사용합니다. 모든 조건에서 같은 색 변환을 씁니다. 사용자 계정이나 네트워크 없이 실행합니다.

1. `live-43`에서 `node ./offline-74/fixture.mjs synthetic 5120 --region-band > "$copy/regions.bin"`을 실행합니다. 아래 절차의 `motion.bin`도 만듭니다. 이진 리디렉션을 지원하는 PowerShell 7.4 이상이 필요합니다.
2. `node ./offline-74/compact-test.mjs "$copy/bin/receiver.exe" "$copy/motion.bin" --regions`와 끝에 `--stable`을 추가한 경우를 각각 실행합니다. 일반 전송과 픽셀 단위로 비교하고 잘못된 기준 화면·본문·범위와 두 탭의 분리를 검사합니다.
3. 임시 앱에서 `node ./stream/bursts.mjs baseline`의 마지막 인수를 아래 순서로 바꿉니다. 매번 숨김 창과 별도 프로필을 씁니다. 각 시험은 아래 순서와 그 역순을 이어서 실행합니다.
   - `region`은 baseline → regions → both → pipeline입니다.
   - `overload`는 baseline → both이고 매번 명령 끝에 `--overload`를 추가합니다.
   - `move`는 baseline → both → stable입니다. 이동 회피 옵션을 추가한 뒤 같은 빌드에서 세 조건을 다시 측정했습니다.
4. `live-43`에서 `node --permission --allow-fs-read=. ./offline-74/verify-bursts.mjs --regions`로 저장 자료를 검사합니다. 속도별 출력 순서는 조건, 예정 수, 표시 수, 150ms 이내 수, 지연 중앙값·P95·최대, 해독·시작 지연·IPC·병합 수·묶음 폭·해독 합계의 중앙값과 마지막 표시의 최대 지연입니다. `series`의 형식은 81~83차와 같습니다. 실제 장비의 시간으로 환산하지 않습니다.

### 실험 옵션

- `baseline`은 84차의 전체 화면 비교만 사용합니다. `regions`는 표시할 사각형을 탭별 참조에서 같은 순서로 모아 16바이트 단위로 비교합니다. 32KiB 미만, 정렬 불일치, 표본 일치율 25% 미만 또는 결과가 원본의 87.5%를 넘으면 그대로 보냅니다. 종류 1·2는 전체, 3·4는 부분 참조를 갱신합니다. 종류 0은 표시만 바꿉니다. 전송이 완료된 순서대로만 기준을 변경합니다. 첫 프레임과 기준 크기가 맞지 않으면 차이 전송을 사용하지 않습니다.
- `pipeline`은 1회 쓰기와 1MiB 이하 다음 갱신 한 건의 읽기를 겹칩니다. 한 조각에 들어가는 MVS 본문의 중간 복사를 줄이고 수신 버퍼를 재사용합니다. 해독 중에는 참조 순서를 유지하고 표시용 변경 검사에서 각 행의 후보 범위만 순회합니다. `both`는 두 옵션을 함께 사용합니다.
- `stable`은 both에 이동 회피를 추가합니다. 충분히 큰 부분 전송에서 면적의 절반을 넘는 사각형의 위치나 크기가 바뀌면 해당 출력을 종류 0으로 보냅니다. 양쪽 모두 이전 참조를 유지하며 다음 비교에서 새 부분 전체를 복원해 그립니다. `skip`은 종류 0의 비어 있지 않은 부분 전송 횟수입니다. baseline과 pipeline의 부분 출력도 여기에 포함됩니다.
- 추가 실험은 기본값에서 꺼져 있습니다. 향후 별도 승인된 실기에서만 기존 미리보기 인수 뒤에 `--stages --compact --regions --pipeline --stable` 중 필요한 순서대로 붙입니다. `--regions`는 `--compact`가 필요하고 `--stable`은 `--regions`가 필요합니다. `queue`는 표시 묶음의 관측 가능 건수와 읽기 대기 하한의 최댓값·첫 값, 첫 처리 시작 시각에 앞선 해독이 끝나기까지의 시각 차이를 기록합니다. 모르는 값은 null입니다. 서로 다른 프로세스의 시계 오차를 고려합니다.

## 84차 · Mac mini의 실제 화면을 Windows에서 대조

[보고서](live-84.html) · [기존판](live-84-baseline.json) · [수정본](live-84-optimized.json) · [검증 코드](verify-84.mjs)

아래 81~83차의 빌드와 79~80차의 직접 로그인 절차를 조합했습니다. 한 장 선처리를 끄고 기존판부터 각 한 번씩 실행했습니다. 두 세션은 각각 약 60초였고 5120×2880 수신과 2560×1440 표시, 자동 전송 조건은 같았습니다. 48개 번호의 제출 순서는 같았지만 동일한 압축 스트림을 재생한 시험은 아닙니다. 안정적인 효과를 확정하려면 실행 순서를 바꿔 반복합니다.

- 연속 이동 중앙값은 506.1ms → 444.5ms, P95는 578.7ms → 521.9ms였습니다. 수정본에서 이 묶음의 첫 갱신 처리 시작 이전 지연 중앙값은 321.5ms, 출력 준비 이후 캔버스 반영은 17.1ms입니다. 첫 시각은 마커가 포함된 출력의 마지막 처리 시작 시각에서 묶음 폭을 뺀 값입니다. 실제 마커를 포함한 최초 패킷은 식별하지 않았습니다.
- `traffic.wire`는 처음 전체 화면을 받은 다음 약 60초간 수신 처리기가 읽은 네트워크 바이트 수입니다. `traffic.body`는 MVS 본문 합계입니다. 앱 내부 픽셀 전달량 `transfer.pipeBytes`와 구별합니다. 최적화판에서는 픽셀이 있는 474개 출력 중 472개가 부분 갱신으로 차이 전송 대상에서 빠졌습니다. 전체 화면 출력 2개를 포함해 차이 전송은 0회였습니다.
- Windows는 정상 번호를 처음 읽었을 때에만 고정 시험 창의 320×24 글자 영역을 메모리에서 대조하고 끝에 한 번 더 확인합니다. 네 모서리 정렬을 확인한 뒤 304×24 영역에서 휘도 128 기준 흑백 분류 차이, 잃은 글자 픽셀 수와 절대 휘도 오차 합을 셉니다. 두 연결에서 각 번호의 분류 차이는 0이고 휘도 오차 합은 4,512입니다. 전체 화면의 무손실 복원 시간은 이 시험으로 판정할 수 없습니다.
- `quality.unreadable`은 최초 판독 이후 유효한 번호로 읽지 못한 캔버스 갱신 수입니다. 물리 모니터의 깜빡임 횟수로 해석하지 않습니다. 사용자 화면·암호·식별 정보는 결과에 포함하지 않습니다.
- `live-43`에서 `node --permission --allow-fs-read=. ./offline-74/verify-84.mjs`로 수치와 구간 합계, 문자 판독 및 일시적 번호 오류 처리를 오프라인에서 확인합니다.

## 81~83차 · Windows 합성 5K 과부하와 무손실 전송

[표시 지연 비교](bursts.html) · [수치](bursts-results.json) · [오프라인 집계 검사](verify-bursts.mjs)

이 단계는 Mac에 연결하지 않습니다. Windows 임시 앱의 숨김 탭에서 RFB 합성 입력을 기존 C# 갱신 처리기에 직접 공급하고, 실제 앱 메인 프로세스와 C++ 수신기, 격리된 프리로드, 캔버스까지 통과시킵니다. Mac의 화면 캡처·인코딩과 실제 네트워크·인증·암호화 시간은 들어가지 않습니다. `late`에는 합성 입력의 예약 시각 이후 Windows의 스케줄링과 이전 갱신 처리 대기가 함께 들어갑니다.

### 설계와 결과 해석

- 5120×2880 원본에서 5120×2872 영역을 세 가지 혼합 MVS 영상으로 교대합니다. 나머지 8줄 안의 2×2 RGB565 표식은 실제 일련번호입니다. 화면 전체와 표식을 따로 덮어쓰지 않도록 영역을 분리했습니다. 표시 크기는 2560×1440입니다.
- 속도별 48번의 큰 변화마다 작은 갱신을 4개씩 붙입니다. 10번째와 29번째에는 각각 38개를 붙입니다. 속도별로 총 308개 갱신을 해독합니다. 첫 기준 화면까지 포함하면 81차는 925개, 82~83차는 1,233개입니다. 50회/초는 과부하용이며 실제 Mac 송신 빈도를 나타내지 않습니다.
- 큰 변화가 만들어진 뒤 다음 큰 변화가 덮기 전에 해당 묶음의 표식이 한 번이라도 캔버스에 나타나면 1회로 셉니다. 150ms 이내 표시는 **예정했던 48개 전체**를 분모로 둡니다. 지연 중앙값과 P95는 표시한 변화에 한합니다. 여러 갱신을 합친 횟수와 표시하지 못한 큰 변화 수는 서로 다릅니다. 매 속도 구간의 마지막 일련번호, 표시 크기, 모든 표시의 표식, 종료와 숨김 상태를 검사합니다.
- `normal`은 기존 방식입니다. `ahead`는 큰 패치를 보낼 때 한 장을 미리 요청합니다. `compact`는 앱 내부의 완전한 화면끼리 16바이트 단위로 정확히 비교해 바뀐 묶음과 비트맵만 전송합니다. 일부 영역은 기존 방식으로 보내고 이전 전체 화면은 그대로 유지합니다. 크기 조건을 만족하지 않거나 바뀐 비중이 높은 경우 전체 전송으로 돌아갑니다. 프리로드는 탭별로 원본을 하나씩 관리하고 종료하면 해제합니다. `compact-ahead`는 두 옵션을 모두 사용합니다.
- `-FastLuma`는 Windows AVX2 전용 빌드에서 색차가 일정한 블록의 RGB 변환을 묶어 처리하고 같은 계수를 반복 복사하는 비용을 줄입니다. MVS 참조 순서와 화면 크기는 유지합니다. 두 최적화 모두 실험용 선택 사항입니다. 추가 전체 화면 버퍼가 필요하므로 실기와 장시간 메모리 대조 전에 기본값으로 채택하지 않습니다.
- `83-transfer`는 같은 수신기에서 내부 전송 방식만 비교하고 `83-fast`는 색상 계산 최적화 빌드의 옵션을 탐색합니다. `83-final`은 기존판 → 두 최적화 적용 → 두 최적화 적용 → 기존판 순서로 검사합니다. 모두 한 장 선처리를 끕니다. `bytes`는 실험 프로세스 간 화면 본문 바이트, `plain`은 같은 출력에서 압축 전 본문 바이트입니다. 인터넷 트래픽 감소량과는 다릅니다.
- JSON의 각 `series`는 `metrics` 순서에 맞춘 48개 값의 배열입니다. 표시하지 않은 항목의 표시 지연은 null입니다. `report`의 세 값은 중앙값·P95·최댓값입니다. `elapsed`는 예정 시각부터 캔버스까지, `through`는 해당 큰 변화의 해독 완료까지, `after`는 그 뒤 출력 준비까지입니다. `head`는 직전 표시 이후 첫 갱신의 예정 시각부터, `tail`은 현재 출력에 속하는 마지막 갱신의 처리 시작부터 캔버스까지입니다. `span`은 첫 처리 시작과 마지막 처리 시작 사이, `work`는 그 사이에 합쳐진 모든 갱신의 해독 시간 합계입니다. 시계가 다른 프로세스 사이의 짧은 구간에 최대 12ms 역전이 관찰되어 원값을 보존했습니다. 구간별 중앙값을 합쳐 전체 지연으로 사용하지 않습니다.

### 재현 순서

1. 아래 74~78차의 앱 격리 절차를 사용합니다. Windows PowerShell 7.4 이상에서 기준판은 `./offline-64/build.ps1 -OutputDirectory $serial -StreamOnly -TileTeam`, 최적화판은 `./offline-64/build.ps1 -OutputDirectory $team -StreamOnly -TileTeam -FastLuma`로 만듭니다. 출력 폴더는 다른 빈 전용 폴더 두 곳입니다. 각 수신기를 해당 임시 앱의 `bin/receiver.exe`로 배치합니다.
2. `live-43`에서 아래 명령으로 각 앱의 합성 입력을 만듭니다. `$copy`는 전용 앱 루트입니다. 생성기는 외부 디코더 없이 동작합니다. 새 프로필만 사용합니다.

```powershell
node ./offline-74/fixture.mjs synthetic 5120 --motion-band > "$copy/motion-band.bin"
node ./offline-74/fixture.mjs synthetic 5120 --motion > "$copy/motion.bin"
node ./offline-74/compact-test.mjs "$team/receiver.exe" "$copy/motion.bin" "$serial/receiver.exe"
$env:PASSPORT_LAB_TEST_LUMA='1'
try { & "$team/receiver.exe" } finally { $env:PASSPORT_LAB_TEST_LUMA=$null }
```

3. 임시 앱 루트에서 `node stream/bursts.mjs normal`, `node stream/bursts.mjs compact`를 해당 빌드별로 실행합니다. 출력한 임시 프로필 경로와 PID를 기록합니다. 현재 구동기는 82차 이후의 네 속도를 사용합니다. 81차 기록은 세 속도입니다. 83차 최종 대조는 같은 합성 입력으로 순서를 반대로 한 번 더 측정합니다. 시간 비교 중에는 다른 부하 시험을 동시에 실행하지 않습니다.
4. 저장된 기록 검증은 `live-43`에서 `node --permission --allow-fs-read=. ./offline-74/verify-bursts.mjs`를 실행합니다. 모든 20회 측정에서 표시 횟수, 기한, 중앙값, P95와 구간 합계를 대조합니다. Windows 앱에서 관찰된 시각 역전 때문에 `toMain + toWorker` 및 `toApp + paint`를 묶어 판단합니다. 후속 실기 계측은 이 합계와 역전 여부를 `joined`에 남깁니다.
5. 다음 실기에서 사용자와 시간을 맞추고 79~80차의 동일한 대상 검증 절차를 따릅니다. 기존 수신기의 `node stream/preview.mjs --live --show --measure --stages`와 최적화 수신기의 `node stream/preview.mjs --live --show --measure --stages --compact`를 비교합니다. 81~83차에서는 이 실기 옵션을 쓰지 않았습니다.

## 79~80차 · 실제 Mac 화면과 탭

[실기 보고서](live.html) · [79차](live-79.json) · [80차](live-80.json) · [오프라인 검증](verify-live.mjs)

기본 화면 공유를 켠 Mac mini에서 Windows Home의 임시 Passport 앱으로 두 번 연결했습니다. 두 연결 모두 100ms 자동 전송과 MVS, RGB565를 요청했습니다. 인코딩별 실제 사용 횟수는 집계하지 않았습니다. 화면 번호가 바뀐 시점부터 캔버스에 반영된 시점까지를 측정했습니다. 연속 이동 중 두 번 모두 목표 150ms를 넘겼습니다. 80차의 추가 계측을 성능 개선으로 해석하지 않습니다.

- 실기 없이 저장된 결과를 확인하려면 `live-43`에서 `node --permission --allow-fs-read=. ./offline-74/verify-live.mjs`를 실행합니다. 아래 절차로 만든 Windows 임시 앱의 루트에서 `node stream/preview.mjs --stages`는 합성 갱신 72개를 확인합니다. 로그인이나 SSH 연결은 하지 않습니다.
- 실제 측정은 사용자와 합의한 시간에만 진행합니다. Windows의 기존 SSH 별칭 `mac-mini-m4`의 저장된 호스트 지문과 해당 장비의 화면 공유 공개키 지문을 먼저 확인합니다. 검증한 IPv4, 화면 공유 키의 SHA256 64자리 16진수, SSH와 동일한 로컬 계정명을 이 세션의 `PASSPORT_LAB_IP`, `PASSPORT_LAB_PIN`, `PASSPORT_LAB_USER`에 지정합니다. 별칭의 대상과 계정이 일치해야 합니다. 암호는 로컬 로그인 창에서만 입력합니다.
- 임시 앱 루트에서 PowerShell 7로 `$env:PASSPORT_LAB_MASK=[Convert]::ToBase64String((& "../../../../Passport-Desktop-Lab-20261221/live-43/offline-74/chart-mask.ps1"))`를 실행합니다. 이 값은 로컬에서 그린 고정 문자 패턴입니다. 79차는 `node stream/preview.mjs --live --show --measure`, 80차는 끝에 `--stages`를 추가합니다. 실행 중 시험 창을 가리거나 디스플레이 설정을 바꾸지 않습니다.
- SSH는 별도 시험 창의 생성과 시계 비교에만 사용합니다. 화면은 Mac 화면 공유에 직접 접속합니다. Mac은 160ms와 610ms 시점에 자기 창에서 번호를 대조하며 Windows는 2560×1440 캔버스 중앙 1024×11 영역에서 번호만 판독합니다. 데이터에 문자 품질이나 전체 화면의 일치 여부는 포함하지 않습니다. 종료 시 `chartClosed`와 `previewReport`의 종료 상태를 확인하고 PID와 임시 폴더를 다시 검사합니다. 전용 PowerShell 세션을 종료합니다.

### 구간별 수치 해석

80차에만 기록한 `timing`은 표시한 갱신 묶음의 **마지막 일련번호** 기준입니다. `toHeader`는 Mac 제출부터 Windows의 해당 갱신 처리 시작까지이며, 이전 갱신이 밀린 시간과 전송 대기가 섞일 수 있습니다. `assembly`는 읽기와 묶음 구성, `toMain`과 `toWorker`는 앱과 네이티브 수신기로의 전달, `decode`는 잠금 대기 포함 해독, `ready`는 표시 준비, `toApp`은 앱의 픽셀 수신 완료까지, `paint`는 그 뒤 캔버스 반영까지입니다. 앞뒤 구간이 겹치거나 시계 정밀도 차이로 1ms 안팎의 음수가 나올 수 있습니다. `queueLowerMs`는 선읽기 큐의 시간 하한으로 확인할 수 없으면 −1이며 전체 시간에 더하지 않습니다.

`merged`는 직전 출력 이후 따로 표시하지 않은 중간 갱신 수입니다. 80차 이후의 `batch`는 같은 구간의 갱신 수, 첫 처리와 마지막 처리 시작 시각의 차이, 첫 해독 시작부터 마지막 완료까지 걸린 시간, 각 해독 시간의 합을 남깁니다. 중간 기록이 없으면 null을 반환합니다. 80차에는 이 값을 기록하지 않았습니다. 계측은 단일 탭 전용이며 최대 4096개 갱신을 메모리에 보관합니다.

## 74~78차 · 합성 시험 범위와 판단

기존 서버에 직접 접속하는 보기 전용 클라이언트를 실험했습니다. 이번 입력은 전부 합성했습니다. Windows와 Mac mini에서 각각 수신기를 실행했고, 네트워크 상대는 같은 장비에서만 접근할 수 있는 일회성 시험 서버였습니다. 사용자 세션, 실제 Mac 화면, Windows Pro, 운영 프로필, 설치본과 배포 설정을 건드리지 않았습니다.

기존 실제 화면 공유의 이동 지속 중앙값 405ms와 이번에 측정한 합성 5K 수치는 서로 다른 구간입니다. 실제 연결에서 150ms 목표를 달성했는지는 여전히 확인해야 합니다. 기존 서버의 부호화 속도와 실회선 대기 시간은 이번 측정에 포함되지 않습니다.

최종 Windows 단독 재검사에서 생성 예정 시각부터 캔버스 반영까지 초당 10회는 90/90회 표시, 중앙값 112ms, P95 133ms였습니다. 초당 15회는 63/90회와 140.3ms, 30회는 25/90회와 241ms였습니다. 이 재검사에서는 다른 실험을 함께 실행하지 않았습니다. Mac mini 자체의 수신 탭은 초당 10·15·30회에서 90·90·89회를 표시했습니다. 두 기기 모두 합성 화면을 각자 로컬에서 주고받았습니다.

| 버전 | 연구 커밋 | 변경점 |
| --- | --- | --- |
| 74 | `3a1ac47` | 수신과 표시 스레드 분리, 변경 영역 대조, 실험 탭 연결 |
| 75 | `478b18e` | Windows 고해상도 단발 타이머, 연속 영역 복사, AVX2·NEON 축소 |
| 76 | `9fa7822` | 대형 화면의 독립 블록 변환 병렬화, 캔버스 표시 시각 측정 |
| 77 | `5cc66ce` | 격리된 프리로드에서 직접 그리기, 정상 종료와 오류 구분, 한 장 선처리 비교 |
| 78 | 현재 연구 브랜치 | 비교 수치, 장시간 측정, 실패와 재개 절차 |

## 구현

- [latest.hpp](latest.hpp)는 완결된 한 메시지의 모든 사각형을 처리한 뒤 일련번호를 증가시킵니다. 디코더는 숨겨진 탭에서도 참조 화면과 캐시를 계속 갱신합니다. 표시 작업이 밀리면 이전 메시지의 변경 영역을 합쳐 가장 최근 상태만 복사합니다. 정지 중에는 입력을 기다립니다.
- 원본 32×32 셀의 실제 바이트를 비교합니다. 변경된 셀을 가로와 세로로 묶고 영역이 512개를 넘으면 완성된 전체 화면 한 장을 보냅니다. 같은 화면은 픽셀 0바이트로 처리합니다. 탭 전환 중 이미 요청한 조각은 숨겨진 캔버스에도 적용합니다.
- 첫 미표시 갱신에서 표시 후보 셀 비중이 2% 이하면 4ms, 25% 미만이면 8ms, 나머지는 16ms를 최소 간격으로 사용합니다. 시간은 직전 스냅샷 기준입니다. [표시 코드](present.hpp)가 실제 표시에 쓸 픽셀을 잠금 밖에서 변환합니다. 이 간격이 네트워크 지연이나 실제 FPS를 보장하지 않습니다.
- [tiles.hpp](tiles.hpp)는 262,144픽셀 이상인 MVS 사각형에서 최대 4개 작업 스레드와 고정 크기 작업 묶음 12개를 사용합니다. 비트 읽기, 예측값, 참조와 캐시 순서는 한 스레드가 소유합니다. 이전 픽셀 복사 전, 영역 완료 전, 오류 종료 전에 진행 중인 계산을 모두 마칩니다.
- [수신기](receiver.cpp)는 전용 파이프로 완성된 갱신을 받습니다. [탭 연결](app/receive.ts)은 탭별로 수신기 하나를 소유하고 출력의 크기, 위치, 순서와 바이트 수를 확인합니다. [프리로드](app/preload.ts)에서 캔버스를 갱신하고 페이지에는 표시 완료 신호만 넘깁니다. 기본값에서는 표시 요청 하나만 허용합니다.
- [Apple 연결 어댑터](TabFeed.cs)는 기존의 인증된 읽기 경로를 사용합니다. 최초 BGRA 화면, Raw, 연결 내내 유지하는 Zlib, MVS 1011을 같은 순서로 전달합니다. MVS로 덮인 위치를 Raw가 다시 덮을 수 있어 Raw 캐시만 보고 생략하지 않습니다. 합성 모드는 인증 후 데이터 처리부터 시작합니다. 실제 연결은 직접 확인한 대상·지문·계정과 로컬 자격 증명 창을 요구합니다. 실기 모드는 기존 단일 5120×2880 화면의 60초 보기 전용으로 한정합니다.
- 시험 앱의 무인증 RFB 모드는 127.0.0.1의 합성 서버에만 연결됩니다. 렌더러는 IP, 포트, 실행 경로, 계정 또는 비밀번호를 지정할 수 없습니다. 실험 앱의 포트는 창과 탐색에 귀속되며, 다른 창의 탭 조작 요청은 거절합니다. RDP나 일반 VNC 서버 인증을 이 실험에서 검증하지 않았습니다.

## 측정값 해석

1. `test.mjs`의 `pipe`는 한 번에 한 장씩 전송해 로컬 수신기와 출력 재조립까지 잰 값입니다. `burst`는 30개를 모두 해독한 후 한 번만 표시합니다. 부분 갱신과 참조 재사용이 섞인 입력입니다.
2. `--paced`는 90회 생성 예정 시각을 미리 정합니다. `fromScheduled`는 예정 시각부터 재조립 완료까지, `fromWrite`는 실제 쓰기부터, `writeDrift`는 쓰기가 밀린 시간입니다. `5120`은 반복·부분·혼합을 교대합니다. `motion`은 세 가지 복잡한 전체 MVS 화면을 교대합니다. 매번 모든 출력 바이트를 앞서 계산한 화면과 대조합니다.
3. 앱 시험은 로컬 RFB 서버에서 5120×2880 화면을 보내고 2560×1440 캔버스에서 갱신 완료와 우측 하단의 일련번호 색상을 대조합니다. 표시 예정 시각부터 캔버스 갱신까지 재며 실제 모니터 주사 시각은 측정하지 않습니다. 서버가 대기하는 시간은 포함합니다. `fromSocketWrite`는 실제 전송 시작 이후입니다. `beforeIpc`, `ipc`, `draw`는 각각 서버 쓰기부터 앱 메인 프로세스 수신 완료까지, 프리로드 전달, 캔버스 반영 구간입니다. 각 구간의 중앙값 합은 전체 중앙값과 다를 수 있습니다.
4. 표시 횟수에는 실제로 캔버스에 반영한 갱신만 포함합니다. 합쳐진 중간 화면에만 존재한 순간 변화는 보이지 않을 수 있습니다. 마지막 일련번호와 픽셀을 별도로 확인합니다. 전송 바이트는 해당 파이프나 앱 내부 픽셀 수치이며 인터넷 대역폭과 다릅니다.
5. 한 장을 미리 요청하는 옵션은 기본적으로 꺼져 있습니다. Windows에서 순서를 바꾸어 4회씩 비교했을 때 초당 10회는 표시 수와 중앙값이 개선됐지만 15회는 표시 수 증가와 함께 중앙값도 늘었습니다. 30회에서 대기가 길어진 실행이 있었습니다. 비교 중 다른 장시간 시험도 진행됐습니다. 독립 실행 결과는 별도로 기록합니다.

## 재현

작업 디렉터리는 이 폴더의 상위 `live-43`입니다. 앱 소스는 Passport 1.5.8의 고정 커밋 `a99052ece500ffe20831b8b622967d3c623b0115`을 사용했습니다. 소스와 측정 기록만 보관하므로 바이너리와 의존성은 임시 전용 폴더에 준비합니다.

```powershell
node --permission --allow-fs-read=. ./offline-74/verify.mjs
pwsh -NoProfile -File ./check.ps1
pwsh -NoProfile -File ./check.ps1 -Stages
./offline-64/build.ps1 -OutputDirectory $serial -StreamOnly
./offline-64/build.ps1 -OutputDirectory $team -StreamOnly -TileTeam
./offline-64/build.ps1 -OutputDirectory $oracle -CheckOnly -TileTeam
node ./offline-74/dependencies.mjs "$serial/receiver.exe" "$team/receiver.exe"
```

세 출력 경로는 서로 다른 빈 전용 폴더입니다. [64차 의존성 확인 절차](../offline-64/README.md)를 따라 검증한 9개 참조 파일의 루트를 `$DecoderRoot`에 준비하고 PowerShell 7.4 이상의 바이너리 파이프를 사용합니다.

```powershell
$Node = (Get-Command node -CommandType Application | Select-Object -First 1).Source
. ./offline-63/inputs.ps1
$opt += "--allow-fs-read=$PWD/offline-64"
$opt += "--allow-fs-read=$PWD/offline-74"
& $Node @opt ./offline-64/vectors.mjs $src | & "$oracle/check.exe"
& $Node @opt ./offline-64/vectors.mjs $src | & "$oracle/scalar.exe"
& $Node @opt ./offline-74/fixture.mjs $src 1280 > "$temp/1280.bin"
& $Node @opt ./offline-74/fixture.mjs $src 5120 > "$temp/5120.bin"
& $Node @opt ./offline-74/fixture.mjs $src 5120 --motion > "$temp/motion.bin"
& "$team/probe.exe" "$temp/5120.bin" 0 1
& "$team/probe.exe" "$temp/1280.bin" 7200 1
& $Node ./offline-74/test.mjs "$team/receiver.exe" "$temp/5120.bin"
& $Node ./offline-74/test.mjs "$team/receiver.exe" "$temp/motion.bin" --paced
```

기존 공유 메모리 수신기는 [68차 절차](../offline-68/README.md)의 `compare.ps1`에 `-SoakSeconds 7200 -BulkCopy`를 지정합니다. 74차 최초 병렬 후보는 별도 연구 커밋에서 재현합니다. Mac에서는 `clang++ -std=c++20 -O3 -arch arm64 -DMVS_TILE_TEAM`으로 `offline-74/receiver.cpp`와 `offline-74/probe.cpp`를 각각 컴파일합니다. Mac의 짧은 probe에서 메모리와 핸들 값 0은 측정을 지원하지 않는 항목입니다.

## 격리 앱

- [68차 앱 준비](../offline-68/README.md)를 따라 `build/toolchains/tabs68-<소문자 16진수 8자리>`에 임시 소스와 필요한 자산을 배치합니다. `offline-68/app`의 파일은 앱 루트, `offline-74/app`의 파일은 그 안의 `stream`으로 복사합니다. OS별 수신기만 `bin/receiver.exe` 또는 `bin/receiver`에 복사합니다.
- 첫 빌드는 `node build.mjs --install --stream`, 검사는 `tsc --noEmit`과 `node check.mjs --stream`입니다. `--wide`는 5K, `--long`은 75분입니다. Windows에서 `--apple-fixture`를 추가하면 합성 Apple 수신 경로를 검사합니다. `node stream/preview.mjs`는 Windows에서 합성 화면 72개와 자동 종료를 확인합니다. Windows의 전용 복사본은 기존 작업 공간처럼 실험실과 앱 저장소가 나란히 있는 배치를 전제로 합니다.
- 합성 `motion.bin`을 임시 앱 루트로 복사한 후 `node stream/motion.mjs`로 캔버스까지 측정합니다. `--ahead`는 비교용 한 장 선처리입니다. 각 조건은 90회와 1.2초 정지 구간을 포함합니다.
- `node check.mjs --stream --memory`는 6초씩 75회 전환하고 60초 숨김 및 새로고침 전후를 검사합니다. `--rapid`를 추가하면 1.4초씩 전환한 뒤 새로고침 전에도 화면 탭 3개를 모두 닫아 봅니다. 여기에 `--omit-echo`를 추가하면 반복 구간의 터미널 입력만 생략합니다. 처음 6초 시험은 문서 전체의 요소 개수만 기록했고, 이후 두 비교에는 영역별 개수도 기록했습니다. 합성 렌더러에서 가비지 수집을 실행한 뒤 개수와 크기만 읽습니다.
- `node check.mjs --stream --compare-memory`는 같은 주기로 75회 SSH·SFTP 동작을 실행합니다. 두 번째 실행에서 `--screens`를 추가하면 동일 작업 중 화면 탭 네 개를 함께 유지합니다. 양쪽 모두 450초 동안 측정하고, 화면 탭을 닫은 뒤 SSH·파일을 유지한 상태로 60초 더 관찰합니다.
- 실제 로그인 시험은 별도 사용자 참여 단계입니다. Windows에서 기존 지문을 확인하고 로컬 실행 환경에 `PASSPORT_LAB_IP`, `PASSPORT_LAB_PIN`, `PASSPORT_LAB_USER`만 지정한 뒤 사용자와 합의한 시간에만 `node stream/preview.mjs --live --show`를 사용합니다. 비밀번호는 Windows의 로컬 입력 창에만 입력합니다. 자동 시험에는 이 옵션을 사용하지 않습니다.
- 실행 종료 후 수치만 회수합니다. 시험용 앱, 네이티브 수신기, 로컬 서버, 임시 빌드, 생성된 프레임, 전용 프로필, 의존성과 캐시의 소유 경로를 확인해 정리하고 경로와 프로세스를 재조회합니다.

## 78차 메모리 해석

앱 유지 시험의 `memoryKiB`는 5분 간격으로 Electron이 보고한 각 프로세스의 작업 집합 크기를 더한 값입니다. 공유 페이지가 중복 집계될 수 있고, 별도 수신기의 전용 메모리와 단위·범위가 다릅니다. Windows의 세 실행에서 5분과 75분의 차이는 각각 +23.4, +23.3, +23.6MiB였습니다. Mac의 최종 실행은 +10.9MiB였습니다.

별도 가속 검사에서 화면 탭 하나의 요소 수는 7개로 일정했고 전부 닫았을 때 0개였습니다. 터미널 입력 없이 전환하면 15회 이후 문서 전체의 노드 수는 3,002개로 유지됐습니다. 합성 SSH 입력을 보낼 때는 75회 후 3,169개였고, 60초 숨김 중에는 더 늘지 않았습니다.

마지막에 [동일 간격 대조군](app/memory.mjs)을 추가했습니다. Windows에서 화면 탭 없이 450초, 탭 네 개를 열고 450초를 각각 한 번 진행했습니다. 초기 창 정리의 영향을 줄이기 위해 15회와 75회 시점의 차이도 함께 계산했습니다. 각 시점의 측정값은 [수치 파일](stability.json)의 `controls`에 있습니다.

| 조건 | 문서 노드 증가량, 시작~75회 | 작업 집합 증가량, 15~75회 | 전용 메모리 증가량, 15~75회 | 75회 전용 메모리 | 종료 60초 후 전용 메모리 |
| --- | ---: | ---: | ---: | ---: | ---: |
| SSH·파일 | 166개 | 12,780 KiB | 13,464 KiB | 299,584 KiB | 271,108 KiB |
| SSH·파일·화면 4개 | 167개 | 12,968 KiB | 13,840 KiB | 316,272 KiB | 286,948 KiB |

같은 기간의 추가 전용 메모리 증가량 차이는 376KiB였습니다. 화면 탭을 닫은 뒤 두 실행의 절대 사용량은 15,840KiB 차이가 남았습니다. 화면의 픽셀 저장소가 계속 쌓인다는 증거는 발견하지 못했습니다. 짧은 대조로 75분 작업 집합 증가의 원인을 확정하거나 수 시간 사용 시의 누수를 배제할 수 없습니다.
