# A bounded retry policy independent of the actual clipboard. Script blocks
# are supplied by the helper (or by the private test), never by the renderer.
function Invoke-LabBoardWrite {
    param([Parameter(Mandatory)][uint32]$Expected,
          [Parameter(Mandatory)][scriptblock]$Revision,
          [Parameter(Mandatory)][scriptblock]$Publish,
          [scriptblock]$Delay={param($ms) Start-Sleep -Milliseconds $ms})
    $waits=@(40,80,160,320)
    for($attempt=0;;$attempt++){
        $current=& $Revision
        if(!$current -or !$Expected){return 'unavailable'}
        if($current -ne $Expected){return 'changed'}
        try {
            $null=& $Publish
            return 'saved'
        }catch{
            # PowerShell may wrap the ExternalException in MethodInvocationException.
            $errorCode=$_.Exception.GetBaseException().HResult
            if($errorCode -ne 0x800401D0){return 'failed'} # CLIPBRD_E_CANT_OPEN
            if($attempt -ge $waits.Count){return 'busy'}
            $null=& $Delay $waits[$attempt]
        }
    }
}
