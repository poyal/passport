$ErrorActionPreference='Stop'
& "$PSScriptRoot/apple.ps1" | ConvertFrom-Json| ForEach-Object {$_ | Select-Object mode,result,selected,logins,controls,pixels}
