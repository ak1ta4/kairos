# Instalador/actualizador local de Kairos Tintero Agent para Windows 11 (puerto 8086)
# 100% silencioso en segundo plano (via wscript.exe, CERO ventanas CMD/PowerShell)
# Distribucion empaquetada local: copia tintero-agent.mjs desde el repo, sin descargas de red.
# La configuracion vive fuera del repo en un archivo env con ACL privada del usuario.

param(
  [string]$PackageDir = $PSScriptRoot
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($PackageDir)) {
  $PackageDir = $PSScriptRoot
}
$SourceAgent = Join-Path $PackageDir "tintero-agent.mjs"
if (-not (Test-Path -LiteralPath $SourceAgent -PathType Leaf)) {
  throw "No se encontro el paquete local tintero-agent.mjs en '$PackageDir'. Ejecuta este instalador desde infra/tintero-agent del repo o indica -PackageDir con la carpeta del paquete."
}
if ((Get-Item -LiteralPath $SourceAgent).Length -eq 0) {
  throw "El paquete local tintero-agent.mjs esta vacio: '$SourceAgent'."
}

function Set-PrivateUserAcl {
  param([Parameter(Mandatory = $true)][string]$Path)

  $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
  $acl = Get-Acl -LiteralPath $Path
  $acl.SetAccessRuleProtection($true, $false)
  foreach ($rule in @($acl.Access)) {
    [void]$acl.RemoveAccessRule($rule)
  }
  $privateRule = New-Object System.Security.AccessControl.FileSystemAccessRule -ArgumentList @(
    $identity,
    [System.Security.AccessControl.FileSystemRights]::FullControl,
    [System.Security.AccessControl.AccessControlType]::Allow
  )
  $acl.AddAccessRule($privateRule)
  Set-Acl -LiteralPath $Path -AclObject $acl
}

function Read-TokenFromEnvFile {
  param([Parameter(Mandatory = $true)][string]$Path)

  $line = Get-Content -LiteralPath $Path | Where-Object { $_ -match '^TINTERO_AGENT_TOKEN=' } | Select-Object -First 1
  if (-not $line) {
    throw "El archivo env '$Path' no contiene TINTERO_AGENT_TOKEN."
  }
  $raw = $line.Substring('TINTERO_AGENT_TOKEN='.Length)
  if ($raw.Length -ge 2 -and $raw.StartsWith('"') -and $raw.EndsWith('"')) {
    $raw = $raw.Substring(1, $raw.Length - 2).Replace('\"', '"').Replace('\\', '\')
  } elseif ($raw.Length -ge 2 -and $raw.StartsWith("'") -and $raw.EndsWith("'")) {
    $raw = $raw.Substring(1, $raw.Length - 2)
  }
  if ([string]::IsNullOrWhiteSpace($raw)) {
    throw "TINTERO_AGENT_TOKEN esta vacio en '$Path'."
  }
  return $raw
}

$InstallDir = "$env:USERPROFILE\bin\tintero-agent"
$AgentFile = "$InstallDir\tintero-agent.mjs"
$CmdLauncher = "$InstallDir\run-agent.cmd"
$VbsLauncher = "$InstallDir\run-agent.vbs"
$ConfigDir = Join-Path $env:APPDATA "tintero-agent"
$EnvFile = Join-Path $ConfigDir "agent.env"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
New-Item -ItemType Directory -Force -Path $ConfigDir | Out-Null
Set-PrivateUserAcl -Path $ConfigDir

if (Test-Path -LiteralPath $EnvFile -PathType Leaf) {
  # Actualizacion: reutiliza la configuracion existente sin volver a pedir el token.
  Set-PrivateUserAcl -Path $EnvFile
} else {
  $secureToken = Read-Host -Prompt "Token de Tintero Agent (no se mostrara)" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
  try {
    $plainToken = [System.Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
  } finally {
    [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }
  $plainToken = $plainToken.Trim()
  if ([string]::IsNullOrWhiteSpace($plainToken) -or $plainToken -match '[\s\r\n"''\\#]') {
    throw "El token no puede estar vacio ni contener espacios, comillas, barras invertidas, # ni saltos de linea."
  }
  $envContent = "HOST=0.0.0.0`r`nPORT=8086`r`nTINTERO_AGENT_TOKEN=$plainToken`r`n"
  $utf8NoBom = New-Object System.Text.UTF8Encoding($false)
  # Crear vacio, aplicar ACL privada y solo despues escribir el token.
  [System.IO.File]::WriteAllText($EnvFile, "", $utf8NoBom)
  Set-PrivateUserAcl -Path $EnvFile
  [System.IO.File]::WriteAllText($EnvFile, $envContent, $utf8NoBom)
  $plainToken = $null
}

$agentToken = Read-TokenFromEnvFile -Path $EnvFile

# Instalar/actualizar desde el paquete local verificado del repo (sin descargas remotas)
Copy-Item -LiteralPath $SourceAgent -Destination $AgentFile -Force

# Crear script CMD interno sin secretos (Node carga la configuracion con --env-file) + wrapper VBS
$CmdEnvFile = $EnvFile.Replace('%', '%%')
$CmdAgentFile = $AgentFile.Replace('%', '%%')
@"
@echo off
node --env-file="$CmdEnvFile" "$CmdAgentFile"
"@ | Set-Content -Encoding ASCII $CmdLauncher

@"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run """$CmdLauncher""", 0, False
"@ | Set-Content -Encoding ASCII $VbsLauncher

# Parar solo las instancias previas de Node que ejecutan el agente de esta ruta
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object {
  $_.CommandLine -and $_.CommandLine.IndexOf($AgentFile, [System.StringComparison]::OrdinalIgnoreCase) -ge 0
} | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

# Regla de Firewall solo para LAN (192.168.1.0/24) y Tailscale (100.64.0.0/10)
netsh advfirewall firewall delete rule name="Kairos Tintero Agent (8086)" 2>$null | Out-Null
netsh advfirewall firewall add rule name="Kairos Tintero Agent (8086)" dir=in action=allow protocol=TCP localport=8086 remoteip=192.168.1.0/24,100.64.0.0/10 | Out-Null

# Registrar tarea invisible al iniciar sesion (usa wscript.exe = 0 ventanas)
$Action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "`"$VbsLauncher`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
Register-ScheduledTask -TaskName "KairosTinteroAgent" -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null

# Arrancar ahora mismo via wscript.exe (100% invisible, sin ventana CMD)
Start-Process -FilePath "wscript.exe" -ArgumentList "`"$VbsLauncher`""
Start-Sleep -Seconds 2
Invoke-RestMethod -Uri "http://127.0.0.1:8086/status" -Headers @{ Authorization = "Bearer $agentToken" } | ConvertTo-Json -Depth 4
$agentToken = $null
Write-Host "`nListo! Kairos Tintero Agent actualizado desde el paquete local y activo 100% invisible (sin ventana CMD) en :8086." -ForegroundColor Green
