param(
    [switch]$Lan,
    [int]$Port = 8090,
    [string]$TaskName = "LotmiConsole",
    [switch]$OnBoot,
    [switch]$Uninstall
)

$ErrorActionPreference = "Stop"
$FirewallRuleName = "LotmiConsole-TCP-$Port"

if ($Uninstall) {
    $existing = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    if ($existing) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
        Write-Host "已卸载开机/登录自启任务: $TaskName" -ForegroundColor Yellow
    } else {
        Write-Host "未找到自启任务: $TaskName" -ForegroundColor DarkGray
    }
    if (Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue) {
        Remove-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue
        Write-Host "已清理防火墙规则: $FirewallRuleName" -ForegroundColor Yellow
    }
    exit 0
}

$IsAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($OnBoot -and -not $IsAdmin) {
    throw "注册「开机未登录即可自启 (-OnBoot)」及放行防火墙需要管理员权限，请右键以管理员身份运行 PowerShell 后再执行。"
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

if ($OnBoot) {
    $Trigger = New-ScheduledTaskTrigger -AtStartup
    $Trigger.Delay = "PT10S"
    $Principal = New-ScheduledTaskPrincipal -UserId "NT AUTHORITY\SYSTEM" -LogonType ServiceAccount -RunLevel Highest
} else {
    $CurrentUser = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $Trigger = New-ScheduledTaskTrigger -AtLogOn -User $CurrentUser
    $Principal = New-ScheduledTaskPrincipal -UserId $CurrentUser -LogonType Interactive -RunLevel Limited
}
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

if ($Lan -and $IsAdmin) {
    $existingRule = Get-NetFirewallRule -DisplayName $FirewallRuleName -ErrorAction SilentlyContinue
    if (-not $existingRule) {
        New-NetFirewallRule `
            -DisplayName $FirewallRuleName `
            -Direction Inbound `
            -Protocol TCP `
            -LocalPort $Port `
            -Action Allow `
            -Profile Any | Out-Null
        Write-Host "已添加防火墙放行规则: $FirewallRuleName (TCP $Port)" -ForegroundColor Green
    }
}

$ModeText = if ($Lan) { "局域网 (0.0.0.0:$Port)" } else { "本机 (127.0.0.1:$Port)" }
$TriggerText = if ($OnBoot) { "系统开机即启动 (SYSTEM)" } else { "用户登录后启动" }
Write-Host "已注册自启任务 [$TaskName] -> $ModeText [$TriggerText]" -ForegroundColor Green

if ($OnBoot) {
    $listening = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue
    if (-not $listening) {
        Start-ScheduledTask -TaskName $TaskName
        Write-Host "已立即启动服务任务 [$TaskName]。" -ForegroundColor Cyan
    }
}
