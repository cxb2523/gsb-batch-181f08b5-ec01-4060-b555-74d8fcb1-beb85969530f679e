# Offline headless-Chrome driver for the Lyric Code audio tests.
# Usage: powershell -ExecutionPolicy Bypass -File run-tests.ps1 [-Page nobeats|beats]
# Talks raw CDP over a ClientWebSocket (built into .NET) — no npm, no downloads.
param(
  [string]$Page = "nobeats",
  [int]$Port = 9222,
  [int]$TimeoutSec = 100
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent $MyInvocation.MyCommand.Path
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $chrome)) { $chrome = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" }
$profile = Join-Path $env:TEMP ("lyriccode-cdp-" + $Page)
if (Test-Path $profile) { Remove-Item -Recurse -Force $profile }

$chromeArgs = @(
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--autoplay-policy=no-user-gesture-required", "--mute-audio",
  "--user-data-dir=$profile",
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=$Port",
  "--disable-features=DialMediaRouteProvider",
  ("file:///" + ($repo -replace '\\', '/') + "/" + $Page + ".html")
)
$proc = Start-Process -FilePath $chrome -ArgumentList $chromeArgs -PassThru

function Send-CDP($ws, $obj) {
  $json = $obj | ConvertTo-Json -Compress -Depth 8
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($json)
  $ws.SendAsync($bytes, [System.Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
}
function Recv-CDP($ws, $ms) {
  $segments = New-Object System.Collections.Generic.List[byte]
  $buf = New-Object byte[] 65536
  $deadline = (Get-Date).AddMilliseconds($ms)
  do {
    $left = [int]($deadline - (Get-Date)).TotalMilliseconds
    if ($left -le 0) { return $null }
    $cts = New-Object Threading.CancellationTokenSource($left)
    $res = $ws.ReceiveAsync($buf, $cts.Token).GetAwaiter().GetResult()
    $chunk = [byte[]]($buf[0..($res.Count - 1)])
    $segments.AddRange($chunk)
  } while (-not $res.EndOfMessage)
  return [System.Text.Encoding]::UTF8.GetString($segments.ToArray()) | ConvertFrom-Json
}

$exit = 1
try {
  $version = $null
  for ($i = 0; $i -lt 60; $i++) {
    try { $version = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2; break } catch { Start-Sleep -Milliseconds 250 }
  }
  if (-not $version) { throw "Chrome DevTools endpoint did not come up" }

  $target = $null
  for ($i = 0; $i -lt 60; $i++) {
    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
    $target = $targets | Where-Object { $_.type -eq "page" -and $_.url -like "*$Page.html*" } | Select-Object -First 1
    if ($target) { break }
    Start-Sleep -Milliseconds 250
  }
  if (-not $target) { throw "test page target never appeared" }

  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ws.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
  Send-CDP $ws (@{ id = 1; method = "Runtime.enable" })
  Send-CDP $ws (@{ id = 2; method = "Log.enable" })

  # poll the page until the harness publishes a summary; drain any interleaved CDP events meanwhile
  $deadline = (Get-Date).AddSeconds($TimeoutSec)
  $id = 10
  $result = $null
  $done = $false
  while (-not $done -and (Get-Date) -lt $deadline) {
    $id++
    Send-CDP $ws (@{ id = $id; method = "Runtime.evaluate"; params = @{ expression = "document.title + '\n@@@\n' + (document.getElementById('result') ? document.getElementById('result').innerText : 'no result node')"; returnByValue = $true } })
    $waitUntil = (Get-Date).AddSeconds(3)
    while ((Get-Date) -lt $waitUntil) {
      $r = Recv-CDP $ws 3000
      if ($null -ne $r -and $r.id -eq $id) { $result = $r.result.result.value; break }
      if ($null -ne $r -and $r.method -eq "Log.entryAdded") {
        $e = $r.params.entry
        if ($e.level -eq "error" -or $e.level -eq "warning") { Write-Host ("[console." + $e.level + "] " + $e.text) }
      }
    }
    if ($result -and $result -match "=== (ALL PASS|FAIL)") { $done = $true; break }
    Start-Sleep -Milliseconds 700
  }

  if (-not $result) { throw "no test output within timeout" }
  Write-Host $result
  if ($result -match "=== ALL PASS") { $exit = 0 } else { $exit = 1 }
  $ws.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, "done", [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
}
finally {
  try { if ($proc -and -not $proc.HasExited) { $proc.Kill() } } catch {}
  try { if (Test-Path $profile) { Remove-Item -Recurse -Force $profile } } catch {}
}
exit $exit
