#requires -Version 7.4
# Double-click Mac-mini.cmd to select viewing or control. With no switch
# this builds an isolated copy and tests it against a hidden local fixture.
[CmdletBinding(DefaultParameterSetName='Check')]
param([Parameter(ParameterSetName='Live')][switch]$Connect,
      [Parameter(ParameterSetName='Prompt')][switch]$CheckPrompt,
      [Parameter(ParameterSetName='Control')][switch]$CheckControl,
      [Parameter(Mandatory,ParameterSetName='Shell')][switch]$CheckShell,
      [Parameter(ParameterSetName='Shell')][Parameter(ParameterSetName='ShellLoop')][switch]$ReplaceWindowsClipboard,
      [Parameter(Mandatory,ParameterSetName='ShellLoop')][switch]$CheckShellLoop,
      [Parameter(ParameterSetName='Transfer')][switch]$CheckTransfer,
      [Parameter(ParameterSetName='Endurance')][switch]$CheckEndurance,
      [Parameter(ParameterSetName='TabMemory')][switch]$CheckTabMemory,
      [Parameter(ParameterSetName='Canvas')][switch]$CheckCanvas,
      [Parameter(ParameterSetName='Network')][switch]$CheckNetwork,
      [Parameter(ParameterSetName='Lifetime')][switch]$CheckLifetime,
      [Parameter(Mandatory,ParameterSetName='OfflineFiles')][switch]$CheckOfflineFiles,
      [Parameter(ParameterSetName='OfflineFiles')][switch]$IncludeLarge,
      [Parameter(Mandatory,ParameterSetName='TransferSoak')][switch]$CheckTransferSoak,
      [Parameter(ParameterSetName='OfflineFiles')][Parameter(ParameterSetName='TransferSoak')][string]$OfflinePython,
      [Parameter(ParameterSetName='Tabs')][switch]$CheckTabs)
$ErrorActionPreference='Stop'
if(!$IsWindows -or ![System.Runtime.Intrinsics.X86.Avx2]::IsSupported){
    throw 'AVX2를 지원하는 Windows x64 PC에서 실행해 주세요.'
}
$lab=Get-Item -LiteralPath (Resolve-Path -LiteralPath "$PSScriptRoot/..").Path
$root=$lab.Parent.Parent
$repo=if(Test-Path -LiteralPath "$root/.git"){$root}else{Get-Item -LiteralPath "$root/passport"}
$source='e396316c9e52e73a335ba364c394a2f5890d050b'
$tools=Get-Item -LiteralPath "$repo/build/toolchains"
if($tools.LinkType -or $tools.Parent.LinkType -or $repo.LinkType -or $lab.LinkType -or $lab.Parent.LinkType){
    throw '연결된 폴더에서는 실행할 수 없습니다.'
}
$node=(Get-Command node.exe -CommandType Application -ErrorAction SilentlyContinue|Select-Object -First 1).Source
if(!$node -or [int](& $node -p "process.versions.node.split('.')[0]") -lt 24){
    $node=Join-Path $env:APPDATA 'fnm/node-versions/v26.13.0/installation/node.exe'
}
if(!(Test-Path -LiteralPath $node -PathType Leaf) -or !(Test-Path -LiteralPath "$repo/node_modules/electron/dist/electron.exe")){
    throw '이 개발 PC의 Node.js 24 이상과 Passport 의존성이 필요합니다.'
}
$git=(Get-Command git.exe -CommandType Application|Select-Object -First 1).Source
if($PSCmdlet.ParameterSetName -in 'OfflineFiles','TransferSoak'){
    if(!$CheckOfflineFiles -and !$CheckTransferSoak){throw '격리 파일 검사 옵션을 확인해 주세요.'}
    $python=if($OfflinePython){$OfflinePython}else{
        $candidate=Join-Path $env:APPDATA 'uv/python/cpython-3.13.7-windows-x86_64-none/python.exe'
        if(Test-Path -LiteralPath $candidate -PathType Leaf){$candidate}
        else{(Get-Command python.exe -CommandType Application -ErrorAction SilentlyContinue |
            Where-Object Source -NotMatch '\\WindowsApps\\' | Select-Object -First 1).Source}
    }
    if(!$python -or $python -notmatch '^[a-zA-Z]:\\' -or $python -match '\\WindowsApps\\' -or
        !(Test-Path -LiteralPath $python -PathType Leaf) -or
        [IO.Path]::GetFileName($python) -notmatch '^python(3(\.\d+)?)?\.exe$'){
        throw '로컬 CPython 3.12 이상 python.exe의 절대 경로를 -OfflinePython으로 지정해 주세요.'
    }
    & $python -IB -c 'import sys; assert sys.version_info >= (3,12) and sys.maxsize > 2**32 and sys.implementation.name == "cpython"'
    if($LASTEXITCODE){throw '64비트 CPython 3.12 이상이 필요합니다.'}
    if(!(Test-Path -LiteralPath "$env:SystemRoot/System32/OpenSSH/ssh.exe" -PathType Leaf)){
        throw '격리 전송 검사에는 Windows의 OpenSSH 클라이언트가 필요합니다.'
    }
}
$token=[Guid]::NewGuid().ToString('N')
$name='tabs68-'+$token.Substring(0,8)
$path=Join-Path $tools.FullName $name
# Use a private directory that did not exist even if setup subsequently fails.
$created=New-Item -ItemType Directory -Path $path -ErrorAction Stop
$owner=Join-Path $path '.manual-owner'
[IO.File]::WriteAllText($owner,$token)
$names=@('TMP','TEMP','NODE_DISABLE_COMPILE_CACHE','PASSPORT_LAB_IP','PASSPORT_LAB_USER','PASSPORT_LAB_PIN')
$isolated=$PSCmdlet.ParameterSetName -in 'Check','OfflineFiles','TransferSoak','Lifetime','Network','Tabs','Endurance','TabMemory','Canvas'
if($isolated){
    $names+=@(Get-ChildItem Env: | Where-Object Name -Like 'PASSPORT_LAB_*' | Select-Object -ExpandProperty Name)
}
$previous=@{}
foreach($key in $names){$previous[$key]=[Environment]::GetEnvironmentVariable($key)}
$env:TEMP=$path;$env:TMP=$path;$env:NODE_DISABLE_COMPILE_CACHE='1'
Push-Location -LiteralPath $path
try{
    if($isolated){
        foreach($key in $names){if($key -like 'PASSPORT_LAB_*'){[Environment]::SetEnvironmentVariable($key,$null)}}
    }
    Write-Host "build=$name"
    Write-Host 'Passport Lab을 준비하고 있습니다. 원본 앱과 프로필은 유지됩니다.'
    $bin=New-Item -ItemType Directory -Path "$path/bin"
    # The loopback SSH + file + five-display suite needs the general
    # receiver. Never use the general build for an authenticated trial.
    $general=$CheckTabs -or $CheckEndurance -or $CheckTabMemory -or $CheckCanvas
    & "$lab/offline-64/build.ps1" -OutputDirectory $bin.FullName -StreamOnly -TileTeam -FastLuma -TabReplay:(!$general) -WindowTrial:(!$general)
    & "$PSScriptRoot/build-slot-88-23.ps1" -AppFolder $path
    $archive=Join-Path $path 'source.zip'
    & $git -C $repo.FullName archive --format=zip --output=$archive $source -- assets/app-icon.png docs/assets/notes-compose.png docs/assets/notes-pending.png src tests/fixtures/ssh-server.ts tsconfig.json vite.config.ts package.json
    if($LASTEXITCODE){throw '검증 기준 버전의 소스를 불러오지 못했습니다.'}
    [IO.Compression.ZipFile]::ExtractToDirectory($archive,$path)
    foreach($f in 'build.mjs','check.mjs','DesktopLab.tsx'){
        Copy-Item -LiteralPath "$lab/offline-68/app/$f" -Destination $path
    }
    Copy-Item -LiteralPath "$PSScriptRoot/app" -Destination "$path/stream" -Recurse
    & $node ./build.mjs --install --stream
    if($LASTEXITCODE){throw '격리 앱 빌드에 실패했습니다.'}
    if($Connect -or $CheckPrompt -or $CheckControl -or $CheckTransfer -or $CheckShell -or $CheckShellLoop){
        Write-Host 'Mac mini의 화면 공유와 표시 설정을 확인합니다.'
        . "$PSScriptRoot/mac-target.ps1"
        $target=Get-LabMacMini
        $env:PASSPORT_LAB_IP=$target.Address
        $env:PASSPORT_LAB_USER=$target.Account
        $env:PASSPORT_LAB_PIN=$target.Pin
        if($CheckShell -or $CheckShellLoop){
            if($ReplaceWindowsClipboard){
                Write-Host '실제 Windows 클립보드를 시험 파일로 교체합니다. Mac 클립보드가 비어 있어야 합니다.'
            }else{
                Write-Host '두 기기의 실제 클립보드를 사용합니다. 비어 있을 때만 시작합니다.'
            }
            Write-Host '시험 중에는 복사와 입력을 멈춰 주세요.'
            if($CheckShellLoop){
                if($ReplaceWindowsClipboard){& $node ./stream/shell-loop-91.mjs --replace-windows}
                else{& $node ./stream/shell-loop-91.mjs}
            }else{
                Write-Host 'Mac 암호는 로컬 창에 직접 입력하세요. 이번에 만든 Finder와 탐색기 폴더에서만 시험합니다.'
                $mode=if($ReplaceWindowsClipboard){'--verify-shell-replace-windows'}else{'--verify-shell'}
                & $node ./stream/mac-preview.mjs $mode
            }
        }elseif($CheckTransfer){
            Write-Host 'Mac mini의 시험 폴더와 비공개 클립보드에서 전송과 취소를 검사합니다.'
            & $node ./stream/test-transfer-90.mjs --mac
        }elseif($CheckControl){
            Write-Host 'Mac을 잠금 해제하고 두 기기에서 다른 입력을 멈춰 주세요. 전용 창으로만 자동 시험합니다.'
            & $node ./stream/mac-preview.mjs --verify-control
        }elseif($CheckPrompt){
            Write-Host '보기와 제어 로그인 창을 각각 자동으로 취소하는 검사입니다. 암호를 입력하지 마세요.'
            & $node ./stream/mac-preview.mjs --verify-prompt
        }else{
            Write-Host '왼쪽에서 Mac mini 연결(보기 전용) 또는 Mac mini 제어를 선택한 뒤 Mac 로그인 암호를 입력해 주세요.'
            Write-Host '종료하려면 Passport Lab 창을 닫아 주세요. 이 창은 자동으로 정리됩니다.'
            & $node ./stream/mac-preview.mjs --connect
        }
    }else{
        & $node ../../../node_modules/typescript/bin/tsc --noEmit
        if($LASTEXITCODE){throw '형식 검사에 실패했습니다.'}
        if($CheckTransferSoak){
            Write-Host '30분간 같은 숨김 탭과 로컬 SSH 시험 폴더로 파일과 텍스트를 반복 검증합니다.'
            & $node --expose-gc ./stream/test-recovery-ui-92.mjs $python --integration --soak
        }elseif($CheckOfflineFiles){
            # Check the assembled renderer, preload and main process. The
            # isolated build maps file names differently from the source lab.
            $tsc=Join-Path $repo.FullName 'node_modules/typescript/bin/tsc'
            & $node $tsc --noEmit --incremental false --pretty false --project ./tsconfig.json
            if($LASTEXITCODE){throw '격리 앱의 TypeScript 검사에 실패했습니다.'}
            Write-Host 'strictLab=1'
            & $node ./stream/test-fixture-key-95.mjs
            if($LASTEXITCODE){throw '로컬 SSH 시험 서버 형식 검사가 실패했습니다.'}
            & $python -IB ./stream/test-mac-kit-95.py
            if($LASTEXITCODE){throw '격리된 Mac 텍스트·파일 형식 검사가 실패했습니다.'}
            & $python -IB ./stream/test-mac-board-95.py
            if($LASTEXITCODE){throw '격리된 Mac 텍스트·클립보드 전환 검사가 실패했습니다.'}
            & "$PSHOME/pwsh.exe" -NoLogo -NoProfile -NonInteractive -File "$PSScriptRoot/test-rdp-95.ps1" -Node $node
            if($LASTEXITCODE){throw '로컬 RDP 연결 협상 검사에 실패했습니다.'}
            & "$PSHOME/pwsh.exe" -NoLogo -NoProfile -NonInteractive -File "$lab/check.ps1"
            if($LASTEXITCODE){throw '합성 화면과 키·마우스 패킷 검사에 실패했습니다.'}
            foreach($mode in 'Check','Wait'){
                & "$PSHOME/pwsh.exe" -NoLogo -NoProfile -NonInteractive -File "$PSScriptRoot/apple-feed.ps1" -Fixture -Midstream $mode
                if($LASTEXITCODE){throw '합성 화면 갱신과 응답 대기 검사에 실패했습니다.'}
                Write-Host "syntheticFeed=$mode"
            }
            Write-Host '격리 폴더와 비공개 클립보드에서 왕복·중단·취소·재개를 확인합니다. SSH는 이 PC 안에서만 연결합니다.'
            foreach($script in 'test-input-95','test-pipe-95','test-tree-93','test-rollback-95','test-boundaries-94','test-expiry-93'){
                & $node "./stream/$script.mjs" $python
                if($LASTEXITCODE){throw "격리 파일 검사 실패 ($script)"}
            }
            & $node ./stream/test-ssh-94.mjs $python --silent
            if($LASTEXITCODE){throw '로컬 SSH 장시간 단절과 지연 검사에 실패했습니다.'}
            & $node ./stream/test-recovery-ui-92.mjs $python --integration
            if($LASTEXITCODE){throw '숨김 탭과 로컬 SSH 연동 검사에 실패했습니다.'}
            if($IncludeLarge){
                Write-Host '4 GiB 합성 파일을 양방향으로 전송해 네 번 중단하고 재개합니다. 여유 공간 20 GiB가 필요합니다.'
                & $node ./stream/test-large-93.mjs $python
                if($LASTEXITCODE){throw '대용량 파일의 중단·재개 검사에 실패했습니다.'}
            }
        }elseif($CheckLifetime){
            & $node ./stream/mac-preview.mjs --check-lifetime
        }elseif($CheckNetwork){
            & $node ./stream/test-watch-94.mjs
            if($LASTEXITCODE){throw '화면 복구 상태 검사에 실패했습니다.'}
            & $node ./stream/mac-preview.mjs --check-link
        }elseif($CheckEndurance){
            & $node ./check.mjs --stream --slot --wide --close-race --endurance
        }elseif($CheckCanvas){
            $nativeInputs=& "$PSHOME/pwsh.exe" -NoLogo -NoProfile -NonInteractive -File "$lab/check.ps1" -InputMatrix
            if($LASTEXITCODE -or !$nativeInputs){throw '네이티브 입력 패킷 검사가 실패했습니다.'}
            $tabInputs=& $node ./stream/test-control-95.mjs
            if($LASTEXITCODE -or !$tabInputs -or $nativeInputs -cne $tabInputs){throw '탭과 수신기의 입력 범위가 다릅니다.'}
            Write-Host 'controlMatch=65536,125,256,24,12,11,32'
            & $node ./stream/test-solid-88-21.mjs plain rgb split reuse
        }elseif($CheckTabMemory){
            Write-Host 'SSH에 반복 입력할 때와 생략했을 때의 화면 탭과 터미널 요소 수를 비교합니다.'
            & $node ./check.mjs --stream --slot --wide --close-race --memory --rapid
            if($LASTEXITCODE){throw 'SSH 입력 포함 비교에 실패했습니다.'}
            & $node ./check.mjs --stream --slot --wide --close-race --memory --rapid --omit-echo
        }elseif($CheckTabs){
            & $node ./check.mjs --stream --slot --wide --close-race
        }else{
            & "$PSScriptRoot/app/test-board-92.ps1"
            & $node ./stream/test-slot-88-23.mjs
            if($LASTEXITCODE){throw 'Windows 모듈 검사가 실패했습니다.'}
            & $node ./stream/test-recovery-92.mjs
            if($LASTEXITCODE){throw '저장된 파일 복구 검사가 실패했습니다.'}
            & $node ./stream/test-recovery-ui-92.mjs
            if($LASTEXITCODE){throw '숨김 창 복구 버튼 검사가 실패했습니다.'}
            & $node ./stream/test-transfer-90.mjs --local
            if($LASTEXITCODE){throw '텍스트와 파일 형식 검사에 실패했습니다.'}
            & $node ./stream/test-board-pipe-92.mjs
            if($LASTEXITCODE){throw '격리 클립보드 오류 전달 검사에 실패했습니다.'}
            & $node ./stream/mac-preview.mjs --check
            if($LASTEXITCODE){throw '개별 연결 시험에 실패했습니다.'}
            & $node ./stream/mac-preview.mjs --check-idle
        }
    }
    if($LASTEXITCODE){throw '시험 창의 상태를 확인할 수 없습니다.'}
}finally{
    Pop-Location
    foreach($key in $names){[Environment]::SetEnvironmentVariable($key,$previous[$key])}
    $actual=Get-Item -LiteralPath $path -Force
    if($actual.FullName -cne $created.FullName -or $actual.Parent.FullName -cne $tools.FullName -or
        $actual.Name -cne $name -or $actual.LinkType -or $actual.Parent.LinkType -or $actual.Parent.Parent.LinkType -or
        (Get-Item -LiteralPath $owner -Force).LinkType -or [IO.File]::ReadAllText($owner) -cne $token -or
        @(Get-ChildItem -LiteralPath $path -Recurse -Force -Attributes ReparsePoint).Count){
        throw '격리 경로 확인에 실패하여 정리를 중단했습니다.'
    }
    for($i=0;$i -lt 25;$i++){
        $active=@(Get-CimInstance Win32_Process -Filter "Name='electron.exe' OR Name='receiver.exe' OR Name='node.exe' OR Name='python.exe' OR Name='ssh.exe' OR Name='pwsh.exe'" |
            Where-Object { $_.CommandLine -and $_.CommandLine.Contains($path) })
        if(!$active.Count){break}
        Start-Sleep -Milliseconds 200
    }
    if($active.Count){throw '시험 프로세스가 종료되지 않아 임시 폴더를 보존했습니다.'}
    Remove-Item -LiteralPath $actual.FullName -Recurse -Force
    if(Test-Path -LiteralPath $path){throw '시험 폴더를 정리하지 못했습니다.'}
    Write-Host "cleaned=$name"
}
