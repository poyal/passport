# Return only local routing and trust information to the parent process.
# Host verification uses the existing SSH alias. Pixels go directly to RFB.
function Get-LabMacMini {
    $client=Join-Path $env:SystemRoot 'System32/OpenSSH/ssh.exe'
    $flags=@('-T','-o','BatchMode=yes','-o','ConnectionAttempts=1','-o','ConnectTimeout=7',
        '-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no','-o','ForwardAgent=no',
        '-o','ClearAllForwardings=yes','mac-mini-m4')
    $config=& $client -G @flags 2>$null
    if($LASTEXITCODE){throw 'Mac mini SSH 별칭을 확인해 주세요.'}
    $hostRow=@($config | Where-Object {$_ -cmatch '^hostname 192\.168\.\d{1,3}\.\d{1,3}$'})
    $userRow=@($config | Where-Object {$_ -cmatch '^user [a-zA-Z0-9_][a-zA-Z0-9_.-]{0,62}$'})
    if($hostRow.Count -ne 1 -or $userRow.Count -ne 1){throw '등록된 Mac mini의 로컬 주소와 계정을 확인해 주세요.'}
    $ip=$hostRow[0].Substring(9)
    if([ipaddress]::Parse($ip).ToString() -cne $ip){throw 'Mac mini 주소 형식이 올바르지 않습니다.'}
    # Use stdin only, with imports isolated and bytecode writes disabled.
    $OutputEncoding=[Text.UTF8Encoding]::new($false)
    $script="import os; print(os.getpid(),flush=True)"+[Environment]::NewLine+
        [IO.File]::ReadAllText("$PSScriptRoot/../display-mode.py")+[Environment]::NewLine+@'
import socket, hashlib, struct
def read(n):
    data = stream.read(n)
    if len(data) != n:
        raise ValueError()
    return data
with socket.create_connection(("127.0.0.1",5900),timeout=4) as sock:
    with sock.makefile("rb") as stream:
        if read(12) != b"RFB 003.889\n":
            raise ValueError()
        sock.sendall(b"RFB 003.008\n")
        if 33 not in read(read(1)[0]):
            raise ValueError()
        sock.sendall(bytes.fromhex("210000000A01005253413100000000"))
        n = struct.unpack(">I", read(4))[0]
        if not 7 <= n <= 16384:
            raise ValueError()
        data = read(n)
        version, reserved, size = struct.unpack(">HHH", data[:6])
        if version not in (1,256) or reserved or not 0 < size <= n-6:
            raise ValueError()
        print(hashlib.sha256(data[6:6+size]).hexdigest())
'@
    $lines=@($script | & $client @flags 'exec /usr/bin/python3 -IB -' 2>$null)
    $status=$LASTEXITCODE
    if(!$lines.Count -or $lines[0] -cnotmatch '^[1-9][0-9]{0,8}$'){
        throw 'Mac mini에 SSH로 접속하지 못했습니다. 전원과 원격 로그인, 저장된 호스트 지문을 확인해 주세요.'
    }
    $probe=[int]$lines[0]
    Write-Host "displayProbe=$probe"
    & $client @flags "if /bin/ps -p $probe -o pid= >/dev/null 2>&1; then exit 1; fi" 2>$null
    if($LASTEXITCODE){throw 'Mac mini 표시 정보 조회 프로세스의 종료를 확인하지 못했습니다.'}
    if($status -or $lines.Count -ne 3 -or $lines[2] -cnotmatch '^[0-9a-f]{64}$'){
        throw 'Mac mini의 화면 공유 상태와 Apple 계정 인증 지원 여부를 확인해 주세요.'
    }
    $mode=$lines[1]|ConvertFrom-Json
    if($mode.state -ne 'measured' -or $mode.logical -join ',' -ne '2560,1440' -or $mode.pixels -join ',' -ne '5120,2880'){
        throw '이 시험판은 2560×1440으로 표시하는 Mac mini 모니터 한 대에서만 동작합니다.'
    }
    [pscustomobject]@{Address=$ip;Account=$userRow[0].Substring(5);Pin=$lines[2]}
}
