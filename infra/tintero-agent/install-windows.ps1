# Instalador de Kairos Tintero Agent para Windows 11 (puerto 8086)
# 100% silencioso en segundo plano (via wscript.exe, CERO ventanas CMD/PowerShell)

param(
  [Parameter(Mandatory = $true)]
  [string]$Token
)

$ErrorActionPreference = "Stop"
$InstallDir = "$env:USERPROFILE\bin\tintero-agent"
$AgentFile = "$InstallDir\tintero-agent.mjs"
$CmdLauncher = "$InstallDir\run-agent.cmd"
$VbsLauncher = "$InstallDir\run-agent.vbs"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

# Descargar agente actualizado desde Kairos
Invoke-WebRequest -Uri "http://192.168.1.46:3080/tintero-agent.mjs" -OutFile $AgentFile -UseBasicParsing

# Crear script CMD interno + wrapper VBS (wscript.exe nunca abre ventana negra)
@"
@echo off
set HOST=0.0.0.0
set PORT=8086
set TINTERO_AGENT_TOKEN=$Token
node "$AgentFile"
"@ | Set-Content -Encoding ASCII $CmdLauncher

@"
Set WshShell = CreateObject("WScript.Shell")
WshShell.Run """$CmdLauncher""", 0, False
"@ | Set-Content -Encoding ASCII $VbsLauncher

# Parar instancias previas si existian
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*tintero-agent.mjs*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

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
Invoke-RestMethod -Uri "http://127.0.0.1:8086/status" -Headers @{ Authorization = "Bearer $Token" } | ConvertTo-Json -Depth 4
Write-Host "`nListo! Kairos Tintero Agent activo 100% invisible (sin ventana CMD) en :8086." -ForegroundColor Green
