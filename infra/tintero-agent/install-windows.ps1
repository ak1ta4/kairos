# Instalador de Kairos Tintero Agent para Windows 11 (puerto 8086)
# Ejecutar en PowerShell como Administrador:
#   .\install-windows.ps1 -Token "<TU_TINTERO_AGENT_TOKEN>"

param(
  [Parameter(Mandatory = $true)]
  [string]$Token
)

$ErrorActionPreference = "Stop"
$InstallDir = "$env:USERPROFILE\bin\tintero-agent"
$AgentFile = "$InstallDir\tintero-agent.mjs"
$RunnerFile = "$InstallDir\run-agent.cmd"

New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null

# Copiar agente desde esta misma carpeta (\\192.168.1.46\subidas\tintero-agent)
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Copy-Item -Force "$ScriptDir\tintero-agent.mjs" $AgentFile

# Crear lanzador con token
@"
@echo off
set HOST=0.0.0.0
set PORT=8086
set TINTERO_AGENT_TOKEN=$Token
node "%USERPROFILE%\bin\tintero-agent\tintero-agent.mjs"
"@ | Set-Content -Encoding ASCII $RunnerFile

# Regla de Firewall solo para LAN (192.168.1.0/24) y Tailscale (100.64.0.0/10)
netsh advfirewall firewall delete rule name="Kairos Tintero Agent (8086)" 2>$null | Out-Null
netsh advfirewall firewall add rule name="Kairos Tintero Agent (8086)" dir=in action=allow protocol=TCP localport=8086 remoteip=192.168.1.0/24,100.64.0.0/10 | Out-Null

# Registrar tarea en segundo plano al iniciar sesion
$Action = New-ScheduledTaskAction -Execute "cmd.exe" -Argument "/c `"$RunnerFile`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
Register-ScheduledTask -TaskName "KairosTinteroAgent" -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null

# Arrancar ahora mismo
Start-ScheduledTask -TaskName "KairosTinteroAgent"
Start-Sleep -Seconds 2
Invoke-RestMethod -Uri "http://127.0.0.1:8086/status" -Headers @{ Authorization = "Bearer $Token" } | ConvertTo-Json -Depth 4
Write-Host "`nListo! Kairos Tintero Agent activo en Windows 11 (:8086)." -ForegroundColor Green
