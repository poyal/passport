# Return revised source in memory. Never compile or run an interactive entry point here.
$ErrorActionPreference='Stop'
function Replace-ProbeSection([string]$src,[string]$from,[string]$until,[string]$replacement){
    $i=$src.IndexOf($from)
    if($i -lt 0 -or $src.LastIndexOf($from) -ne $i){throw "Expected one occurrence of $from"}
    $j=$src.IndexOf($until,$i)
    if($j -le $i){throw "Missing $until"}
    $src.Remove($i,$j-$i).Insert($i,$replacement)
}
$s=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot '../client-checks/DisplayProbe.cs')
$guard=Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'Guard.cs')
$s=Replace-ProbeSection $s '    byte[] Read(int n)' '    byte[] Sized(' ''
$s=Replace-ProbeSection $s '    void ConfirmStream() {' '    void TinyUpdate()' $guard
$s=Replace-ProbeSection $s '            Require(q>0' '        } finally { Array.Clear(secret)' @'
            Require(q>0,"credential_size");
            return Pack(name.AsSpan(0,k),secret.AsSpan(0,q));
'@
$s=Replace-ProbeSection $s '        Require(Encoding.ASCII.GetString(Read(12))' '    static byte[] Credentials(' @'
        Negotiate(pin);
    }
'@
$s=Replace-ProbeSection $s '            var status=Sized(U16(Read(2)))' '            Note("console=shared")' '            WaitForConsole();'
$s=Replace-ProbeSection $s '    void TinyUpdate()' '    public void Dispose()' (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'AppleChannel.cs'))
$s
