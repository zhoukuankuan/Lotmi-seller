param(
    [switch]$Lan,
    [int]$Port = 8090,
    [string]$TaskName = "LotmiConsole",
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"

if ($Uninstall) {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existing) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "已卸载开机/登录自启任务: $TaskName" -ForegroundColor Yellow
    } else {
        Write-Host "未找到自启任务: $TaskName" -ForegroundColor DarkGray
    }
    exit 0
}

$Root = Split-Path -Parent $PSScriptRoot
$StartScript = Join-Path $PSScriptRoot "start-server.ps1"
if (-not (Test-Path $StartScript)) {
    throw "未找到启动脚本: $StartScript"
}

$ArgParts = @(
    "-NoProfile",
    "-WindowStyle", "Hidden",
    "-ExecutionPolicy", "Bypass",
    "-File", "`"$StartScript`"",
    "-Port", "$Port"
)
if ($Lan) {
    $ArgParts += "-Lan"
}

$Action = New-ScheduledTaskAction `
    -Execute "powershell.exe" `
    -Argument ($ArgParts -join " ") `
    -WorkingDirectory $Root

$CurrentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $CurrentUser
$Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Limited
$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -MultipleInstances IgnoreNew `
    -RestartCount 5 `
    -RestartInterval (New-TimeSpan -Minutes 2) `
    -ExecutionTimeLimit ([TimeSpan]::Zero)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $Action `
    -Trigger $Trigger `
    -Principal $Principal `
    -Settings $Settings `
    -Force | Out-Null

$ModeText = if ($Lan) { "局域网 (0.0.0.0:$Port)" } else { "本机 (127.0.0.1:$Port)" }
Write-Host "已注册开机/登录自启任务 [$TaskName] -> $ModeText" -ForegroundColor Green
