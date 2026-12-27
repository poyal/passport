# 84-1~84-4 사전 조사 · 부분 갱신과 표시 지연

2026-12-27 · 로컬 실험용 · Windows Home의 격리된 수신기만 사용

## 실기에서 출발할 수 있는 근거

[84차 실기](live-84.html)에서 수정본은 551회 출력했습니다. 전체 2회, 부분 472회, 픽셀 변화가 없는 출력 77회였습니다. 픽셀이 있는 출력의 99.6%가 부분 갱신이었습니다. 전체 2회분을 뺀 부분 출력 본문은 평균 2,229,797바이트입니다. 2560×1440 RGBA 전체의 15.1%입니다. MVS 사각형 본문은 2,558개에 평균 50,726바이트였습니다. 두 평균은 압축 해제와 표시 병합 전후를 각각 집계한 것이므로 일대일로 대응하지 않습니다.

이동 12건의 중앙값은 444.5ms였습니다. 표시된 묶음의 첫 갱신 처리를 시작하기까지 321.5ms, 해독 작업 합계 49ms, 네이티브 출력 준비 후 탭 표시까지 17.1ms였습니다. 구간별 중앙값은 더할 수 없습니다. 같은 입력과 처리 순서에서 마지막 표시 단계의 복사만 줄이면 개선할 수 있는 시간에 한계가 있습니다. 앞쪽 대기까지 줄어드는지는 별도로 측정해야 합니다.

84차 원자료에는 화면이나 압축 본문, 각 사각형의 좌표, 커널 수신 시각, Mac 송신 시각이 없습니다. 321.5ms에는 Mac의 처리와 전송, Windows의 이전 작업 대기가 섞입니다. 선읽기 큐의 첫 바이트 대기 하한도 같은 출력에 포함된 마지막 갱신 기준입니다. 0은 대기가 없었다는 증거가 아닙니다. 오프라인 입력은 화면 크기, 출력 면적, 압축 유형, 묶음당 갱신 수를 맞춰 가는 대조군으로 사용합니다.

## 공개 자료와 설계 판단

| 근거 | 확인한 내용과 적용 범위 |
| --- | --- |
| [RFC 6143 §3, §7.5.3](https://www.rfc-editor.org/rfc/rfc6143.html#section-7.5.3) | 클라이언트가 이전 화면을 유지해야 부분 갱신이 성립합니다. 느린 경로에서 중간 상태가 생략될 수 있어 표시한 변화의 지연과 보내기로 한 변화 전체의 표시율을 함께 봅니다. |
| [IANA RFB 등록부](https://www.iana.org/assignments/rfb) · [noVNC-ARD의 MVS 설명](https://github.com/peetinc/noVNC-ARD) | 1011은 Apple 등록 번호입니다. 타일 캐시와 세부 갱신 방식은 공개 구현의 설명이며 Apple의 성능 보장이 아닙니다. 같은 영역이라도 새 사각형이 이전 상태를 참조할 수 있어 디코더 앞의 입력은 버리지 않습니다. |
| [RFB 확장 규격 §7.4.7](https://github.com/rfbproto/rfbproto/blob/master/rfbproto.rst#enablecontinuousupdates) · [TigerVNC CConnection](https://github.com/TigerVNC/tigervnc/blob/master/common/rfb/CConnection.cxx) | 지속 갱신 확장은 지원 확인이 선행되며 활성 상태에서 추가 증분 요청을 보내는 방식은 적절하지 않습니다. Apple의 기존 자동 전송 방식과 같은 규격으로 간주하지 않습니다. 68차 요청 방식은 96개 중 51개가 보이지 않아 이번 비교에서 제외합니다. |
| [TigerVNC DecodeManager](https://github.com/TigerVNC/tigervnc/blob/master/common/rfb/DecodeManager.cxx) · [혼잡 제어](https://github.com/TigerVNC/tigervnc/blob/master/common/rfb/Congestion.cxx) | 유한한 버퍼를 쓰고 디코더의 순서 제약을 확인합니다. 서버 측 혼잡 제어는 외부 서버를 변경할 수 없는 이 프로젝트에 그대로 이식할 수 없습니다. 읽기와 연산의 겹침에는 상한을 두고 입력 순서를 보존합니다. |
| [TigerVNC ComparingUpdateTracker](https://github.com/TigerVNC/tigervnc/blob/master/common/rfb/ComparingUpdateTracker.cxx) · [WebRTC DesktopCapturerDifferWrapper](https://webrtc.googlesource.com/src/+/refs/heads/main/modules/desktop_capture/desktop_capturer_differ_wrapper.cc) | 변경 후보와 이전 프레임을 블록 단위로 비교합니다. 이들은 송신 측 선례입니다. 여기서는 해독과 축소를 마친 실제 표시 데이터끼리 비교해 기존의 32×32 셀보다 작은 변화를 구별합니다. |
| [noVNC Display](https://github.com/novnc/noVNC/blob/master/core/display.js) · [MDN putImageData](https://developer.mozilla.org/en-US/docs/Web/API/CanvasRenderingContext2D/putImageData) | 변경 경계만 그릴 수 있습니다. 서로 먼 두 부분을 하나의 큰 직사각형으로 묶으면 빈 영역이 커질 수 있어 기존 다중 사각형을 유지합니다. |
| [Electron MessagePortMain](https://www.electronjs.org/docs/latest/api/message-port-main) · [Node.js 쓰기 흐름 제어](https://nodejs.org/api/stream.html#event-drain) | 주 프로세스 포트의 transfer 인수는 MessagePortMain 배열입니다. 일반 픽셀 배열의 무복사 전송을 가정하지 않습니다. 쓰기 완료를 기다리고 별도로 읽어 둘 양을 제한합니다. |
| [GStreamer Queue](https://gstreamer.freedesktop.org/documentation/coreelements/queue.html) · [USENIX의 원격 표시 측정 연구](https://static.usenix.org/events/usenix01/full_papers/yang/yang_html/index.html) | 버퍼 상한과 생략 정책은 구별해야 합니다. 중간 상태를 생략하면 지연 통계만으로 품질을 판단하기 어렵습니다. 기한 내 표시, 누락, 최종 상태를 분리합니다. |
| [Apple 고성능 화면 공유](https://support.apple.com/en-ca/guide/mac-help/mchl1883115d/27/mac/27) | Apple silicon Mac과 macOS의 별도 요건이 있습니다. Windows의 기존 화면 공유 클라이언트가 해당 모드의 프레임 속도를 얻는다고 전제하지 않습니다. |
| [MDN 성능 시계](https://developer.mozilla.org/en-US/docs/Web/API/Performance/now) · [Microsoft 고해상도 시간 측정](https://learn.microsoft.com/en-us/windows/win32/sysinfo/acquiring-high-resolution-time-stamps) | 프로세스별 시각 원점 차이가 있습니다. 같은 프로세스의 경과 시간을 우선하고, 서로 다른 시계가 만나는 경계는 양쪽을 묶어서 확인합니다. |

## 실험 전 결정

1. Mac 설정과 네트워크 프로토콜은 유지합니다. 해독한 픽셀을 수신기에서 탭으로 보낼 때만 새 형식을 선택할 수 있게 합니다. 압축 실패와 이익이 작은 경우의 일반 전송도 양쪽이 같은 기준을 유지해야 합니다.
2. 기준 화면은 탭마다 하나만 둡니다. 이전 전체 화면만 저장해 두면 여러 번 겹쳐 이동한 창을 잘못 복원할 수 있습니다. 일반 부분 갱신, 차이 전송, 전체 갱신과 새 연결을 교차하고 최종 픽셀을 전부 비교합니다.
3. 런타임에 병합된 여러 사각형을 그대로 다룹니다. 작은 변경에도 새 형식을 강제하지 않습니다. 압축하기 어려운 장면에서도 본문이 원본보다 커지지 않아야 합니다.
4. 실기 평균에 가까운 부분 출력과 동일 영역 반복, 겹치며 이동하는 영역, 급격한 고부하 및 정지 전환을 구분합니다. 각 경우 원래 보내기로 한 변화 수, 표시 수, 150ms 이내 수, P50·P95, 마지막 상태, 해독과 대기 시간, 앱 내부 바이트를 기록합니다.
5. 수신 대기 최적화는 전송 최적화와 분리해 시험합니다. 개선이 일정하지 않은 후보는 기본값으로 바꾸지 않습니다. 장비와 연결하지 않는 결과로 Mac 측 원인과 체감 지연을 확정하지 않습니다.
