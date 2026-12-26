# 58차 로컬 시험

[결과 보고서](index.html) · [측정값](results.json) · [실기 기준 자료](../matched.html)

Windows Home의 PowerShell 7.7과 .NET 11, Node 26.13에서 실행했습니다. 작업 위치는 `live-43`입니다. 측정 파일에는 합성 프레임별 원문, 호스트 주소, 로그인 정보가 없습니다. 별도의 원격 연결과 서비스 설치가 필요하지 않습니다.

## 재검산과 로컬 실행

```powershell
pwsh -NoProfile -File ./offline-58/verify.ps1
pwsh -NoProfile -File ./check.ps1
pwsh -NoProfile -File ./offline-58/run.ps1 -Mode Check
pwsh -NoProfile -File ./offline-58/run.ps1 -Mode Repair
pwsh -NoProfile -File ./offline-58/run.ps1 -Mode Soak -Seconds 300
node --permission --allow-fs-read=./matched.json --allow-fs-read=./mvs.json --no-addons --disable-proto=throw --disallow-code-generation-from-strings ./offline-58/simulate.mjs
```

- [수신 버퍼](ReadAhead.cs)는 바이트를 읽는 전용 스레드와 하나의 순차 소비자를 사용합니다. 128KiB를 채우면 읽기를 멈추고, 종료 시 원본 스트림과 대기 중인 스레드를 정리한 뒤 내용을 지웁니다. 각 네트워크 레코드의 순서와 검증은 기존 처리 경로에서 유지됩니다.
- [합성 데이터 시험](Pipeline.cs)과 [과부하 및 종료 시험](PipeTests.cs)은 256×144 합성 데이터를 독립 Zlib 블록으로 압축하고 최대 4,093바이트 조각으로 전달합니다. 화면 표시는 메모리에서 완성 상태와 예상 픽셀을 비교합니다. 표시 전용 작업은 비교 대상 모두 동일합니다. 32~512KiB 시험 순서는 매회 회전합니다. 로컬 실행 시간은 시스템 부하에 따라 변합니다.
- [부분 복원](StripRefresh.cs)과 [실측 누락 재현](RepairTests.cs)은 두 실기 자료의 Zlib 구간 96개씩을 읽습니다. 기한 내 실패는 모두 기본 갱신을 생략한 것으로 재현합니다. 8개의 시작 위치, 정상·지연·잡음·무응답·지연 적응 조건으로 시험했습니다. 별도 요청 처리와 직접 응답을 모의했으며 실제 Apple 서버 동작과 차이가 있을 수 있습니다. 재요청은 최소 80ms 간격입니다. 100ms 초과 응답이 두 번 이어지면 최대 두 띠로 넓힙니다. 단일 사각형으로 요청 영역 전체를 덮어야 완료로 인정합니다. 미응답 시 중복 요청은 보내지 않습니다. 초당 384KiB와 최대 적립 128KiB의 추정 예산을 사용합니다. 실제 응답이 클 경우 예산을 초과할 수 있어 이후 요청을 지연합니다.
- [전환 및 회선 모형](simulate.mjs)은 번호마다 850ms의 관측값을 사용합니다. 직전의 처리량과 응답 수만 사용하며 최소 두 구간 유지 후 전환합니다. 회선 350Mbps 이상, 직전 구간 600KiB 이상, 응답 12개 이상이면 Zlib을 선택하고 300Mbps 미만 또는 구간당 4MiB 미만 또는 응답 8개 미만이면 MVS로 돌아갑니다. 선택 후의 표시 지연은 대응하는 기록에 가정한 전환 비용을 더합니다. 회선 모형에서는 별도로 전송량, 왕복 시간, 변동, 재전송, 정지를 계산합니다. 두 결과를 합쳐 실측 지연으로 환산하지 않습니다. 8시간은 33,883구간의 가상 시간입니다.

## MVS 시험

[상위 안내](../README.md)의 고정한 noVNC-ARD 디코더 6개와 최소 모듈 설정을 임시 폴더에 준비합니다. `$work`는 해당 폴더 절대 경로, `$node`는 Node 실행 파일입니다. 임시 의존성은 결과에 포함하지 않습니다.

```powershell
& $node --permission "--allow-fs-read=$work" "--allow-fs-read=$((Resolve-Path ./offline-58).Path)" --disable-proto=throw --disallow-code-generation-from-strings ./offline-58/codec.mjs "$work/ard/decoders/mvs.js"
$testArgs=@('-Scope','Live','-Repeat','4','-MvsCompare','-MvsPaced','-ReadAhead','-FastMvs','-MeasureQueue','-FastPixels','-DecoderRoot',$work,'-DecoderNode',$node,'-DecoderCheck')
pwsh -NoProfile -File ./mac-frame.ps1 @testArgs
pwsh -NoProfile -File ./mac-frame.ps1 @testArgs -SoakSeconds 600
```

`-DecoderCheck`에서 로컬 검사만 실행하고 로그인 전에 반환합니다. [디코더 확장](mvs-fast.mjs)은 동기적으로 픽셀을 소비하는 시험 프로세스 전용입니다. 내부 메서드에 의존하므로 고정한 버전만 사용합니다. [비교 시험](codec.mjs)은 합성 입력을 같은 순서로 적용하고 출력, 화면 버퍼, 타일 참조 및 캐시 상태를 대조합니다. [연속 시험](MvsSoak.cs)은 5K 메모리 화면을 동기화한 후 16×8 사각형에 기본 갱신과 색 변화, 복원을 연속 적용합니다.

## 시험 클라이언트의 선택 사항

`-FastMvs`와 `-ReadAhead`는 각각 디코더 확장과 수신 분리를 켭니다. `-MeasureQueue`의 `bufferedAt=3`은 새 수신 버퍼를 뜻합니다. `-RepairBands`는 `-MatchedPush`에서 Zlib 구간에만 부분 재요청을 추가합니다. 원래 비교와 구분하려면 `stripRequests`, `stripCovers`, `stripTimeouts`를 함께 확인해야 합니다. 이 옵션들은 기본적으로 꺼져 있습니다. 압축 자동 전환은 모형에만 적용했습니다.
