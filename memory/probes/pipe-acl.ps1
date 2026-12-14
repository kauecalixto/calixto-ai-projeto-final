# Probe: who may open the named pipe that Node creates? (threat-model T-03)
# Run (PowerShell):  .\memory\probes\pipe-acl.ps1
# Observed 2026-10-21 on Node 24 / Windows 11:
#   D:(A;;FR;;;WD)(A;;FR;;;AN)(A;;FA;;;SY)(A;;FA;;;BA)(A;;FA;;;<user SID>)
#   i.e. Everyone (WD) and Anonymous (AN) get READ; SYSTEM, Administrators and the owner get full control.
# Consequence: the daemon's only real authentication is the session token. Never send anything before hello.
$ErrorActionPreference = "Stop"
$name = "calixto-acl-probe-$PID"
# The server goes in a temp file: Start-Process does not quote arguments containing spaces, so `node -e "<code>"` breaks.
$serverScript = Join-Path $env:TEMP "$name.cjs"
Set-Content -LiteralPath $serverScript -Encoding ascii -Value @"
require('net').createServer(() => {}).listen('\\\\.\\pipe\\$name', () => {});
setTimeout(() => process.exit(0), 20000);
"@
$server = Start-Process -FilePath node -WindowStyle Hidden -PassThru -ArgumentList @($serverScript)
try {
  Start-Sleep -Seconds 2
  # PowerShell binds the PipeDirection overload by default; pick the PipeAccessRights one by reflection.
  $flags = [Reflection.BindingFlags]"Public,NonPublic,Instance"
  $types = [Type[]]@([string],[string],[System.IO.Pipes.PipeAccessRights],[System.IO.Pipes.PipeOptions],[System.Security.Principal.TokenImpersonationLevel],[System.IO.HandleInheritability])
  $ctor = [System.IO.Pipes.NamedPipeClientStream].GetConstructor($flags, $null, $types, $null)
  if ($null -eq $ctor) { throw "PipeAccessRights constructor not found on this .NET" }
  $rights = [System.IO.Pipes.PipeAccessRights]([int][System.IO.Pipes.PipeAccessRights]::ReadWrite -bor [int][System.IO.Pipes.PipeAccessRights]::ReadPermissions)
  $client = $ctor.Invoke(@(".", $name, $rights, [System.IO.Pipes.PipeOptions]::None, [System.Security.Principal.TokenImpersonationLevel]::Identification, [System.IO.HandleInheritability]::None))
  $client.Connect(3000)
  $sec = $client.GetAccessControl()
  "pipe : $name"
  "SDDL : " + $sec.GetSecurityDescriptorSddlForm([System.Security.AccessControl.AccessControlSections]::Access)
  foreach ($r in $sec.GetAccessRules($true, $true, [System.Security.Principal.NTAccount])) {
    "{0} | {1} | {2}" -f $r.IdentityReference, $r.PipeAccessRights, $r.AccessControlType
  }
  $client.Dispose()
} finally {
  Stop-Process -Id $server.Id -Force -ErrorAction SilentlyContinue
  Remove-Item -LiteralPath $serverScript -Force -ErrorAction SilentlyContinue
}
