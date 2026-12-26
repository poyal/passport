param([Parameter(Mandatory)][string]$Scratch)
$ErrorActionPreference='Stop'
foreach($id in 'lab','other'){
  $rsa=[System.Security.Cryptography.RSA]::Create(2048)
  try{
    $req=[System.Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=localhost',$rsa,[System.Security.Cryptography.HashAlgorithmName]::SHA256,[System.Security.Cryptography.RSASignaturePadding]::Pkcs1)
    $san=[System.Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
    $san.AddDnsName('localhost')
    $req.CertificateExtensions.Add($san.Build())
    $now=[DateTimeOffset]::UtcNow
    $cert=$req.CreateSelfSigned($now.AddMinutes(-2),$now.AddHours(4))
    try{
       [IO.File]::WriteAllText("$Scratch/$id.pem",$cert.ExportCertificatePem())
       if($id -eq 'lab'){[IO.File]::WriteAllText("$Scratch/lab-key.pem",$rsa.ExportPkcs8PrivateKeyPem())}
    }finally{$cert.Dispose()}
  }finally{$rsa.Dispose()}
}
