# In-memory loopback identity. Only the parent Node process reads this pipe.
$ErrorActionPreference='Stop'
if (![Console]::IsOutputRedirected){throw 'Pipe required'}
$rsa=[Security.Cryptography.RSA]::Create(2048)
try{
  $req=[Security.Cryptography.X509Certificates.CertificateRequest]::new('CN=localhost',$rsa,[Security.Cryptography.HashAlgorithmName]::SHA256,[Security.Cryptography.RSASignaturePadding]::Pkcs1)
  $names=[Security.Cryptography.X509Certificates.SubjectAlternativeNameBuilder]::new()
  $names.AddDnsName('localhost')
  $req.CertificateExtensions.Add($names.Build())
  $now=[DateTimeOffset]::UtcNow
  $cert=$req.CreateSelfSigned($now.AddMinutes(-1),$now.AddHours(2))
  try{ @{cert=$cert.ExportCertificatePem();key=$rsa.ExportPkcs8PrivateKeyPem()}|ConvertTo-Json -Compress }
  finally{$cert.Dispose()}
} finally {$rsa.Dispose()}
