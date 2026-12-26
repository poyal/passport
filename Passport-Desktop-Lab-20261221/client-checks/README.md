# 13차 직결과 연결 종료 검사

[측정 보고서](../cross.html) · [원자료](../cross.json)

Passport와 분리한 진단 코드입니다. 개인 화면, 실제 계정 정보, 서버 공개키, 주소, 실행 파일은 포함하지 않습니다. 임시 VM과 빌드 도구는 검증 후 정리합니다.

## Windows에서 화면 공유 경계 확인

PowerShell 7에서 `./Fixture.ps1`을 실행합니다. [고정된 시험 입력](Fixture.ps1)으로 [화면 공유 진단 코드](DisplayProbe.cs)의 입력 창과 로그인 전송 부분을 메모리 안에서 교체합니다. 실제 네트워크에 접속하지 않습니다. 짧은 읽기, 입력 한도, 한글과 특수문자, 세션 암호화 절차, 화면을 요청하기 전 연결 종료를 검사합니다.

`DisplayProbe.cs`의 대화형 경로는 계정을 저장하지 않는 Windows 자격 증명 창을 사용합니다. 사용자가 확인한 별도 경로로 확보한 서버 지문을 입력 전과 전송 전에 대조합니다. [noVNC-ARD의 프로토콜 처리](https://github.com/peetinc/noVNC-ARD/blob/main/ard/ard-patch.js)를 참고해 .NET 표준 라이브러리로 구현했습니다. 실제 Mac에서는 계정 인증이 거절됐습니다. 이후 강화한 제어 응답 확인 절차는 가상 데이터로만 검증했습니다. 메타데이터가 먼저 오지 않는 서버에서는 화면을 표시하지 않습니다. 암호화된 메시지 형식의 왕복 검사는 해당 프로토콜의 보안성 평가나 실제 macOS 지원 판정을 대신하지 않습니다.

## Windows와 Mac에서 별도 프로세스 확인

다른 파일이 없는 일회용 폴더에 [lifecycle.cjs](lifecycle.cjs)를 복사하고 그 안에서 `node lifecycle.cjs`를 실행합니다. Node.js 24·26에서 기본 모듈만 사용했습니다. 이 검사에서 직접 띄운 프로세스 목록은 실행 폴더의 `pids`에 기록합니다. 실행이 끝나면 출력의 `spawned`와 `exited`가 같고 `sockets`, `slots`가 0인지 확인합니다.

서로 다른 창 소유자, 준비 전 입력, 포커스 해제, 표시 중 닫기, 프로세스 하나의 예기치 않은 종료와 다른 연결의 응답, 같은 탭의 교체, 중간 단절, 취소, 시간 초과, 예상하지 못한 메시지, 열기와 닫기 10회가 포함됩니다. 로컬 루프백을 통해 가상 이벤트만 전달합니다. 운영체제에 키를 보내지 않습니다.

## xrdp 종료 결과 해석

FreeRDP 3.35.0의 [기존 종료 함수](https://github.com/FreeRDP/FreeRDP/blob/3.35.0/libfreerdp/core/freerdp.c)는 취소 상태일 때 사용자 종료 요청을 보내고 바로 연결을 정리합니다. 13차 비교에서는 일회용 라이브러리의 같은 파일에 아래 함수를 추가했습니다. 수정된 바이너리는 배포하지 않습니다.

```c
FREERDP_API BOOL passport_lab_send_close(freerdp* instance);
FREERDP_API BOOL passport_lab_send_close(freerdp* instance)
{
    if(!instance || !instance->context || !instance->context->rdp || !instance->context->rdp->mcs)
        return FALSE;
    return mcs_send_disconnect_provider_ultimatum(instance->context->rdp->mcs,
                                                  Disconnect_Ultimatum_user_requested);
}
```

시험용 클라이언트에서는 종료 요청을 한 번 전송한 후 15ms 단위로 이벤트를 처리했습니다. 서버가 보낸 종료 사유가 확인되거나 연결이 끊기거나 850ms가 지나면 대기를 끝내고 `freerdp_disconnect`를 호출했습니다. 서버 응답 사유가 3인지, 서버에 동일한 사용자 종료 요청이 도착했는지, 응답 전송 실패와 잔류 연결이 있는지를 확인했습니다. 응답이 없는 연결을 성공으로 집계하지 않았습니다. 이 시간 설정은 실험값입니다.

xrdp 0.10.6의 [MCS 처리](https://github.com/neutrinolabs/xrdp/blob/v0.10.6/libxrdp/xrdp_mcs.c)에서 정상적인 사용자 종료 요청도 상위 계층에 0이 아닌 값을 반환합니다. 이어서 [보안 계층](https://github.com/neutrinolabs/xrdp/blob/v0.10.6/libxrdp/xrdp_sec.c)과 [RDP 계층](https://github.com/neutrinolabs/xrdp/blob/v0.10.6/libxrdp/xrdp_rdp.c)이 수신 오류를 기록합니다. 같은 연결에서 요청과 응답이 모두 대조된 경우에만 이 순서로 분류합니다.
