param([string]$SessionId)

if ($global:__PassportEditSession -eq $SessionId) { return }
if (Get-Module -ListAvailable PSReadLine) {
    Import-Module PSReadLine -ErrorAction SilentlyContinue
    if (Get-Command PSConsoleHostReadLine -ErrorAction SilentlyContinue) {
        $boundKeys = (Get-PSReadLineKeyHandler -Bound).Key
        $leader = @(12,11,10,9 | Where-Object {
            $keyName = "Ctrl+Shift+F$_"
            -not ($boundKeys -like "$keyName,*" -or $boundKeys -contains $keyName)
        }) | Select-Object -First 1
        if (-not $leader) { return }
        $global:__PassportEditLeader = @{12=24;11=23;10=21;9=20}[[int]$leader]
        Set-PSReadLineKeyHandler -Chord "Ctrl+Shift+F$leader,Ctrl+Shift+F9" -Function BackwardChar
        Set-PSReadLineKeyHandler -Chord "Ctrl+Shift+F$leader,Ctrl+Shift+F10" -ScriptBlock {
            $line = $null
            $point = 0
            [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$point)
            if ($point -lt $line.Length) { [Microsoft.PowerShell.PSConsoleReadLine]::ForwardChar() }
        }
        Set-PSReadLineKeyHandler -Chord "Ctrl+Shift+F$leader,Ctrl+Shift+F11" -ScriptBlock {
            $line = $null
            $point = 0
            [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$point)
            $start = $line.Substring(0, $point).LastIndexOf([char]10) + 1
            if ($point -gt $start) { [Microsoft.PowerShell.PSConsoleReadLine]::Delete($start, $point - $start) }
        }
        Set-PSReadLineKeyHandler -Chord "Ctrl+Shift+F$leader,Ctrl+Shift+F12" -ScriptBlock {
            $line = $null
            $point = 0
            [Microsoft.PowerShell.PSConsoleReadLine]::GetBufferState([ref]$line, [ref]$point)
            if ($line.Length) { [Microsoft.PowerShell.PSConsoleReadLine]::Delete(0, $line.Length) }
        }
        $global:__PassportReadLine = $function:PSConsoleHostReadLine
        $global:__PassportEditSession = $SessionId
        function global:PSConsoleHostReadLine {
            $continuation = [uri]::EscapeDataString([string](Get-PSReadLineOption).ContinuationPrompt)
            [Console]::Write(("{0}]133;B;passport={1};editor=powershell;{2};{3}{4}" -f [char]27, $global:__PassportEditSession, $continuation, $global:__PassportEditLeader, [char]7))
            try { & $global:__PassportReadLine }
            finally { [Console]::Write(("{0}]133;C;passport={1}{2}" -f [char]27, $global:__PassportEditSession, [char]7)) }
        }
    }
}
