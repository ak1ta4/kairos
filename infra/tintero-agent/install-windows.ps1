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

# Descargar agente desde Kairos (LAN/Tailscale, sin depender de Samba)
Invoke-WebRequest -Uri "http://192.168.1.46:3080/tintero-agent.mjs" -OutFile $AgentFile -UseBasicParsing

# Crear lanzador invisible (sin ventana negra de CMD)
$PsLauncher = "$InstallDir\run-agent.ps1"
@"
`$env:HOST = "0.0.0.0"
`$env:PORT = "8086"
`$env:TINTERO_AGENT_TOKEN = "$Token"
node "$AgentFile"
"@ | Set-Content -Encoding UTF8 $PsLauncher

# Parar instancia previa si existia
Get-CimInstance Win32_Process -Filter "Name='node.exe'" | Where-Object { $_.CommandLine -like "*tintero-agent.mjs*" } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

# Regla de Firewall solo para LAN (192.168.1.0/24) y Tailscale (100.64.0.0/10)
netsh advfirewall firewall delete rule name="Kairos Tintero Agent (8086)" 2>$null | Out-Null
netsh advfirewall firewall add rule name="Kairos Tintero Agent (8086)" dir=in action=allow protocol=TCP localport=8086 remoteip=192.168.1.0/24,100.64.0.0/10 | Out-Null

# Registrar tarea invisible al iniciar sesion
$Action = New-ScheduledTaskAction -Execute "powershell.exe" -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PsLauncher`""
$Trigger = New-ScheduledTaskTrigger -AtLogOn
$Settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit 0
Register-ScheduledTask -TaskName "KairosTinteroAgent" -Action $Action -Trigger $Trigger -Settings $Settings -Force | Out-Null

# Arrancar en segundo plano sin ventana
Start-Process -FilePath "powershell.exe" -ArgumentList "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$PsLauncher`"" -WindowStyle Hidden
Start-Sleep -Seconds 2
Invoke-RestMethod -Uri "http://127.0.0.1:8086/status" -Headers @{ Authorization = "Bearer $Token" } | ConvertTo-Json -Depth 4
Write-Host "`nListo! Kairos Tintero Agent activo en segundo plano (sin ventana) en :8086." -ForegroundColor Green
