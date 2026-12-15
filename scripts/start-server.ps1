param(
    [switch]$Lan,
    [int]$Port = 8090
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $PSScriptRoot
$Backend = Join-Path $Root "backend"
$BindHost = if ($Lan) { "0.0.0.0" } else { "127.0.0.1" }

Set-Location $Backend
& .\.venv\Scripts\alembic.exe upgrade head

Write-Host ""
Write-Host "Lotmi 控制台正在启动: http://$BindHost`:$Port" -ForegroundColor Cyan
if ($Lan) {
    Write-Host "局域网模式已开启，同局域网设备可通过本机 IP:$Port 访问。" -ForegroundColor Yellow
}
Write-Host "按 Ctrl+C 停止服务。" -ForegroundColor DarkGray
Write-Host ""

& .\.venv\Scripts\python.exe -m uvicorn app.main:app --host $BindHost --port $Port
