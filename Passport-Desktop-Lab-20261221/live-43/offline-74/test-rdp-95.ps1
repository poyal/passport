#requires -Version 7.4
# One loopback fixture, one in-memory certificate. Do not run the live
# PowerShell entry point, consume a host name, add trust or send credentials.
[CmdletBinding()]
param([Parameter(Mandatory)][string]$Node)
$ErrorActionPreference='Stop'
$here=Get-Item -LiteralPath $PWD.Path
$marker=Get-Item -Force -LiteralPath (Join-Path $here.FullName '.manual-owner')
if(!$IsWindows -or $here.Name -notmatch '^tabs68-[a-f0-9]{8}$' -or $here.Parent.Name -ne 'toolchains' -or
   $marker.LinkType -or $here.LinkType -or $here.Parent.LinkType -or
   [IO.File]::ReadAllText($marker.FullName).Substring(0,8) -cne $here.Name.Substring(7)){throw 'isolation'}
$tokens=$errors=$null
$source=Get-Item -LiteralPath (Join-Path $PSScriptRoot '../rdp-check.ps1')
if($source.LinkType){throw 'unexpected client link'}
$ast=[Management.Automation.Language.Parser]::ParseFile($source.FullName,[ref]$tokens,[ref]$errors)
$blocks=@($ast.FindAll({param($n) $n -is [Management.Automation.Language.StringConstantExpressionAst] -and
    $n.StringConstantType -eq 'SingleQuotedHereString'},$true))
if($errors.Count -or $blocks.Count -ne 1 -or !$blocks[0].Value.Contains('return Probe(address, reference, 3389);')){
    throw 'Unexpected RDP preflight client'
}
if(!(Test-Path -LiteralPath $Node -PathType Leaf) -or [IO.Path]::GetFileName($Node) -ine 'node.exe'){throw 'node.exe'}
$peer=Get-Item -LiteralPath (Join-Path $PSScriptRoot 'test-rdp-peer-95.mjs')
if($peer.LinkType){throw 'unexpected peer link'}
# Compile the exact client source together with a private local test entry.
$fixture=@'
public static partial class RdpCompatibility {
    static X509Certificate2 Leaf(int age) {
        using var key=RSA.Create(2048);
        var request=new CertificateRequest("CN=localhost",key,HashAlgorithmName.SHA256,RSASignaturePadding.Pkcs1);
        var names=new SubjectAlternativeNameBuilder();
        names.AddIpAddress(IPAddress.Loopback);
        request.CertificateExtensions.Add(names.Build());
        var now=DateTimeOffset.UtcNow.AddDays(age);
        return request.CreateSelfSigned(now.AddHours(-1),now.AddHours(1));
    }
    public static void TestLocal(string node, string path, string work){
        using var ok=Leaf(0);
        using var before=Leaf(-1);
        using var later=Leaf(1);
        foreach(var mode in new[]{"valid","split","wrongPin","expired","future","short","refused","noNla","otherLength","slow"}){
            var leaf=mode=="expired"?before:mode=="future"?later:ok;
            var pin=leaf.GetCertHashString(HashAlgorithmName.SHA256);
            if(mode=="wrongPin")pin=new string('0',64);
            // Windows Schannel cannot serve an ephemeral key on this PC.
            // Send a generated fixture key only to a private local pipe.
            var opts=new System.Diagnostics.ProcessStartInfo(node){
                UseShellExecute=false,CreateNoWindow=true,RedirectStandardInput=true,
                RedirectStandardOutput=true,RedirectStandardError=true,
                WorkingDirectory=work,
                StandardInputEncoding=new System.Text.UTF8Encoding(false)
            };
            opts.ArgumentList.Add(path);
            opts.Environment.Remove("NODE_OPTIONS");
            opts.Environment.Remove("NODE_EXTRA_CA_CERTS");
            opts.Environment.Remove("SSLKEYLOGFILE");
            using var server=System.Diagnostics.Process.Start(opts);
            string protocol=null,result;
            Exception issue=null;
            var clock=new System.Diagnostics.Stopwatch();
            try {
                using var key=leaf.GetRSAPrivateKey();
                server.StandardInput.WriteLine(mode);
                server.StandardInput.WriteLine(Convert.ToBase64String(leaf.RawData));
                byte[] data=key.ExportPkcs8PrivateKey();
                try{server.StandardInput.WriteLine(Convert.ToBase64String(data));}
                finally{CryptographicOperations.ZeroMemory(data);}
                server.StandardInput.Close();
                if(!int.TryParse(server.StandardOutput.ReadLine(),out int port)||port<1024||port>65535)
                    throw new InvalidDataException("fixture startup");
                clock.Start();
                try{protocol=Probe(IPAddress.Loopback,pin,port);}
                catch(Exception e){issue=e;}
                clock.Stop();
                if(!server.WaitForExit(4000)||server.ExitCode!=0)
                    throw new InvalidDataException("fixture did not close cleanly "+mode);
                result=server.StandardOutput.ReadLine();
            }finally{
                if(!server.HasExited){server.Kill();server.WaitForExit();}
            }
            bool pass=issue==null&&result=="tls-no-data"&&protocol=="Tls12";
            bool expected=mode switch {
                "valid" or "split"=>pass,
                "wrongPin" or "expired" or "future"=>issue is AuthenticationException,
                "short"=>issue is EndOfStreamException,
                "slow"=>issue is OperationCanceledException&&clock.ElapsedMilliseconds>=7750&&clock.ElapsedMilliseconds<10500,
                _=>issue is InvalidDataException
            };
            if(!expected||(result!="tls-no-data"&&result!="closed-no-data"))
                throw new InvalidDataException("fixture "+mode+" "+(issue?.GetType().Name??"no exception"),issue);
            Console.WriteLine("rdpCase="+mode+" elapsedMs="+clock.ElapsedMilliseconds+" extraBytes=0");
        }
    }
}
'@
Add-Type -TypeDefinition ($blocks[0].Value+[Environment]::NewLine+$fixture)
[RdpCompatibility]::TestLocal($Node,$peer.FullName,$here.FullName)
Write-Host 'rdpLoopback=passed'
