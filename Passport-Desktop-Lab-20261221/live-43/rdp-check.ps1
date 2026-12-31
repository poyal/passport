# Single certificate-bound compatibility check. No credentials or desktop session.
param([Parameter(Mandatory)][ipaddress]$Address,[Parameter(Mandatory)][ValidatePattern('^[0-9A-Fa-f]{64}$')][string]$TrustedCertificateSha256)
$ErrorActionPreference='Stop'
Add-Type -TypeDefinition @'
using System;
using System.Buffers.Binary;
using System.Net;
using System.Net.Sockets;
using System.Net.Security;
using System.Security.Authentication;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using System.Threading;
using System.IO;
public static partial class RdpCompatibility {
    public static string Check(IPAddress address, string reference) {
        return Probe(address, reference, 3389);
    }
    private static string Probe(IPAddress address, string reference, int port) {
        var expected = Convert.FromHexString(reference);
        if (expected.Length != 32 || address.AddressFamily != AddressFamily.InterNetwork)
            throw new InvalidDataException("Reference required");
        using var tcp = new TcpClient(AddressFamily.InterNetwork);
        using var deadline = new CancellationTokenSource(8000);
        tcp.ConnectAsync(address,port,deadline.Token).AsTask().GetAwaiter().GetResult();
        using var stream=tcp.GetStream();
        stream.ReadTimeout=4000;stream.WriteTimeout=4000;
        stream.WriteAsync(Convert.FromHexString("030000130EE000000000000100080003000000"),deadline.Token)
            .AsTask().GetAwaiter().GetResult();
        var reply=new byte[19];
        // A series of small reads must share one deadline with TCP and TLS.
        stream.ReadExactlyAsync(reply,deadline.Token).AsTask().GetAwaiter().GetResult();
        if(reply[0]!=3||reply[1]!=0||BinaryPrimitives.ReadUInt16BigEndian(reply.AsSpan(2))!=19||
           reply[4]!=14||reply[5]!=0xd0||reply[11]!=2||BinaryPrimitives.ReadUInt16LittleEndian(reply.AsSpan(13))!=8||
           BinaryPrimitives.ReadUInt32LittleEndian(reply.AsSpan(15))!=2)throw new InvalidDataException("Expected HYBRID");
        bool matched=false;
        using var tls=new SslStream(stream,false,(sender,cert,chain,errors)=>{
            if(cert==null)return false;
            using var leaf=new X509Certificate2(cert);
            var now=DateTime.UtcNow;
            matched=now>=leaf.NotBefore.ToUniversalTime()&&now<leaf.NotAfter.ToUniversalTime()&&
                CryptographicOperations.FixedTimeEquals(leaf.GetCertHash(HashAlgorithmName.SHA256),expected);
            return matched;
        });
        var opts=new SslClientAuthenticationOptions{
            TargetHost=address.ToString(),EnabledSslProtocols=SslProtocols.Tls12|SslProtocols.Tls13,
            AllowRenegotiation=false
        };
        tls.AuthenticateAsClientAsync(opts,deadline.Token).GetAwaiter().GetResult();
        if(!matched||!tls.IsEncrypted||!tls.IsAuthenticated)throw new InvalidDataException("Peer not verified");
        return tls.SslProtocol.ToString();
    }
}
'@
$protocol=[RdpCompatibility]::Check($Address,$TrustedCertificateSha256)
[pscustomobject]@{selection='HYBRID';tls=$protocol;certificateMatched=$true;credentialSubmissions=0;desktopRequested=$false}
