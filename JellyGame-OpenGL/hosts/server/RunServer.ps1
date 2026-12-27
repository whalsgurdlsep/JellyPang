# 게임 서버를 실행하고, 비정상 종료되면 5초 뒤 다시 실행합니다. Ctrl+C로 끝냅니다.
param(
    [int]$Port = 5000,
    # 127.0.0.1로 지정하면 이 PC에서만 접속할 수 있습니다.
    [string]$Address = '0.0.0.0',
    [string]$Content = (Join-Path $PSScriptRoot 'content'),
    [string]$Logs = (Join-Path $PSScriptRoot 'logs'),
    [int]$KeepDays = 30,
    # 경기를 판정할 곳입니다. internal은 서버, auto는 앱이 있으면 앱, 전원 웹이면 브라우저입니다.
    [ValidateSet('internal', 'app', 'web', 'auto', 'auto-fallback')]
    [string]$HostPolicy = 'internal'
)
$server = Join-Path $PSScriptRoot 'JellyGameServer.exe'
New-Item -ItemType Directory -Force $Logs | Out-Null
while ($true) {
    Get-ChildItem $Logs -Filter 'server-*.log' |
        Where-Object { $_.LastWriteTime -lt (Get-Date).AddDays(-$KeepDays) } | Remove-Item
    & $server --host $Address --port $Port --content $Content --log $Logs --host-policy $HostPolicy
    # 0은 Ctrl+C, 2는 잘못된 옵션입니다.
    if ($LASTEXITCODE -in 0, 2) {
        exit $LASTEXITCODE
    }
    $line = '{0:yyyy-MM-dd HH:mm:ss} exit code {1}' -f (Get-Date), $LASTEXITCODE
    Add-Content (Join-Path $Logs 'restarts.log') $line -Encoding ASCII
    Write-Host "$line. Restarting in 5 seconds."
    Start-Sleep 5
}
