param([switch]$Lan,[int]$Port=8765,[string]$Model=$env:INTERVIEW_MODEL,[switch]$Rehearsal)
$env:PYTHONIOENCODING = "utf-8"
$env:INTERVIEW_MODEL = $Model
$listen = if ($Lan) { "0.0.0.0" } else { "127.0.0.1" }
if ($Lan) { Write-Host "同網段試跑：把入口中的 127.0.0.1 換成本機區網 IP 再開啟，產生的邀請會沿用該位址。" }
$serverArgs = @("--bind", $listen, "--port", $Port)
if ($Rehearsal) { $serverArgs += "--rehearsal" }
py -3.15 -B -u (Join-Path $PSScriptRoot "server.py") @serverArgs
