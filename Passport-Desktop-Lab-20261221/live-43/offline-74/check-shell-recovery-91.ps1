#requires -Version 7.4
# In-memory failure-path regression. Does not touch the system clipboard,
# display a window, install a tool or place files on the Mac.
$ErrorActionPreference='Stop'
$ssh=Join-Path $env:SystemRoot 'System32/OpenSSH/ssh.exe'
$so=@('-T','-o','BatchMode=yes','-o','ConnectionAttempts=1','-o','ConnectTimeout=6','-o','StrictHostKeyChecking=yes','-o','UpdateHostKeys=no','-o','ForwardAgent=no','-o','ClearAllForwardings=yes','mac-mini-m4')

$OutputEncoding=[Text.UTF8Encoding]::new($false)
$source=[IO.File]::ReadAllText("$PSScriptRoot/app/mac-kit-90.py")+"`n"+
    [IO.File]::ReadAllText("$PSScriptRoot/app/shell-91.py")+"`n"+@'
# Exercise recovery exclusively on a fresh, named pasteboard, not the user's.
trial=os.urandom(16).hex()
private_board=board(trial)
if not private_board: raise RuntimeError("named board")
general=private_board  # Name used by shell_finish. No call to board("user").
root="/passport-test-"+trial
directories={}
case={"seen":[]}
def send(**values):
    if "boardCleared" in values: case["seen"].append(int(values["boardCleared"]))
def names(base):
    return [os.path.join(base,"from-mac",n) for n in ["Mac 한글 (2).txt","Mac zero.bin","Mac 여러 바이트.bin"]]
owned=names(root)
shell_revision=None
try:
    baseline=change(private_board)
    put_files(private_board,owned)
    shell_finish()
    assert not get_files(private_board)
    baseline=change(private_board)
    foreign=names(root+"-different")
    put_files(private_board,foreign)
    shell_finish()
    current=get_files(private_board)
    assert len(current)==3 and canonical(current)==canonical(foreign)
    baseline=change(private_board)
    put_files(private_board,owned)
    shell_revision=change(private_board)
    put_text(private_board,"unrelated trial contents")
    shell_finish()
    assert get_text(private_board)=="unrelated trial contents"
    assert case["seen"]==[1,0,0]
    print("privateRecovery=1,0,0",flush=True)
finally:
    msg(private_board,"releaseGlobally",None)
    msg(pool,"drain",None)
'@
$rows=@($source|& $ssh @so 'exec /usr/bin/python3 -IBu -')
$status=$LASTEXITCODE
if(!$rows.Count -or $rows[0] -cnotmatch '^\{"peer":([0-9]{2,9})\}$'){throw 'No peer ID'}
$processId=[int]$Matches[1]
"peerPid=$processId"
& $ssh @so "if /bin/ps -p $processId -o pid= >/dev/null 2>&1; then exit 1; fi"
if($LASTEXITCODE -or $status -or $rows.Count -ne 2 -or $rows[1] -cne 'privateRecovery=1,0,0'){
    throw 'Private recovery test failed'
}
$rows[1]
