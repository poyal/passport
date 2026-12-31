# Local pipe only. Access the real Windows clipboard solely for an explicit
# copy or paste. A developer probe round-trips a private Forms DataObject.
# No user-controlled content on argv, stderr, or the console.
#requires -Version 7.4
$ErrorActionPreference='Stop'
try {
    if(!$IsWindows -or ![Console]::IsInputRedirected -or ![Console]::IsOutputRedirected -or
       [Threading.Thread]::CurrentThread.GetApartmentState() -ne 'STA' -or
       $env:PASSPORT_LAB_SOURCE -cne 'apple-preview' -or $env:PASSPORT_LAB_MANUAL -cne '1' -or
       $env:PASSPORT_LAB_CONTROL_OFFER -cne '1' -or $PWD.Path -notmatch '[\\/]build[\\/]toolchains[\\/]tabs68-[a-f0-9]{8}$'){
        throw 'isolated pipe'
    }
    $enc=[Text.UTF8Encoding]::new($false,$true)
    [Console]::InputEncoding=$enc
    [Console]::OutputEncoding=$enc
    $raw=[Console]::In.ReadToEnd()
    if($raw.Length -gt 6400000){throw 'limit'}
    $options=@{AsHashtable=$true;Depth=5}
    if((Get-Command ConvertFrom-Json).Parameters.ContainsKey('DateKind')){$options.DateKind='String'}
    $request=$raw|ConvertFrom-Json @options
    $trial=$env:PASSPORT_LAB_CONTROL_PROBE
    if(($trial -and $trial -cnotmatch '^[a-f0-9]{32}$') -or
       [bool]$trial -ne $request.private -or $request.op -cnotin @('read','write')){throw 'mode'}
    Add-Type -AssemblyName System.Windows.Forms
    $shell=$env:PASSPORT_LAB_SHELL_PROBE
    if($shell -and ($trial -or $shell -cnotmatch '^[a-f0-9]{32}$')){throw 'probe'}
    $guarded=(!$trial -and ($shell -or $request.op -ceq 'write'))
    if($guarded){
        if(!$request.sequence){throw 'sequence'}
        Add-Type -TypeDefinition @'
using System.Runtime.InteropServices;
public static class PassportSequence {
    [DllImport("user32.dll")] public static extern uint GetClipboardSequenceNumber();
}
'@
        if([PassportSequence]::GetClipboardSequenceNumber() -ne $request.sequence){throw 'changed'}
    }elseif($null -ne $request.sequence){throw 'mode'}
    if($trial -or $request.op -ceq 'write'){
        $item=[Windows.Forms.DataObject]::new()
        $v=$request.data
        if($v.kind -ceq 'files' -and $v.paths.Count -gt 0 -and $v.paths.Count -le 16){
            $names=[Collections.Specialized.StringCollection]::new()
            foreach($path in $v.paths){
                if($path -isnot [string] -or $path -cnotmatch '^[A-Za-z]:\\' -or $path.Length -gt 4096){throw 'path'}
                $null=$names.Add($path)
            }
            $item.SetFileDropList($names)
        }elseif($v.kind -ceq 'text'){
            $value=[Text.Json.JsonDocument]::Parse([string]$raw).RootElement.GetProperty('data').GetProperty('text').GetString()
            if(!$value.Length -or $value.Contains([char]0) -or $enc.GetByteCount($value) -gt 1048576){throw 'text size'}
            $item.SetText($value,[Windows.Forms.TextDataFormat]::UnicodeText)
        }else{throw 'unsupported'}
    }else{
        $item=[Windows.Forms.Clipboard]::GetDataObject()
    }
    if(!$trial -and $request.op -ceq 'write'){
        . "$PSScriptRoot/board-write-92.ps1"
        # Disable opaque retries inside WinForms. Check the user's revision
        # again before every attempt, including after a brief lock.
        $state=Invoke-LabBoardWrite -Expected $request.sequence -Revision {
            [PassportSequence]::GetClipboardSequenceNumber()
        } -Publish {
            [Windows.Forms.Clipboard]::SetDataObject($item,$true,0,0)
        }
        if($state -ceq 'changed'){throw 'changed'}
        if($state -ceq 'busy'){[Console]::Write('{"kind":"busy"}');exit 4}
        if($state -cne 'saved'){throw 'write'}
        $result=@{kind='saved'}
    }elseif($item -and $item.GetDataPresent([Windows.Forms.DataFormats]::FileDrop,$false)){
        [string[]]$paths=$item.GetData([Windows.Forms.DataFormats]::FileDrop,$false)
        if(!$paths.Count -or $paths.Count -gt 16){throw 'file count'}
        $result=@{kind='files';paths=$paths}
    }elseif($item -and $item.GetDataPresent([Windows.Forms.DataFormats]::UnicodeText,$true)){
        $value=$item.GetData([Windows.Forms.DataFormats]::UnicodeText,$true)
        if($value -isnot [string] -or !$value.Length -or $value.Contains([char]0) -or
           $enc.GetByteCount($value) -gt 1048576){throw 'text size'}
        $result=@{kind='text';text=$value}
    }else{$result=@{kind='empty'}}
    if($shell -and $request.op -ceq 'read' -and [PassportSequence]::GetClipboardSequenceNumber() -ne $request.sequence){
        throw 'changed'
    }
    [Console]::Write(($result|ConvertTo-Json -Compress -Depth 4))
} catch {
    if($guarded -and $_.Exception.Message -ceq 'changed'){
        [Console]::Write('{"kind":"changed"}')
        exit 3
    }
    [Console]::Write('{"kind":"failed"}')
    exit 2
}
