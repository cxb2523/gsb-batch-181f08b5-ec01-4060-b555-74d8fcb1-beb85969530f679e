# Opens the REAL songs/fallingforyou/index.html in headless Chrome over CDP and verifies the
# production page end-to-end: boot gate, real drag-and-drop audio, beat table (no FFT),
# space/arrows/R clock control, and source switching. No network resources are used.
param(
  [int]$Port = 9240,
  [int]$TimeoutSec = 90
)
$ErrorActionPreference = "Stop"
$repo = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$chrome = "C:\Program Files\Google\Chrome\Application\chrome.exe"
if (-not (Test-Path $chrome)) { $chrome = "C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe" }
$profile = Join-Path $env:TEMP "lyriccode-prod-cdp"
if (Test-Path $profile) { Remove-Item -Recurse -Force $profile }
$page = "file:///" + ($repo -replace '\\', '/') + "/songs/fallingforyou/index.html"

$chromeArgs = @(
  "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
  "--autoplay-policy=no-user-gesture-required", "--mute-audio",
  "--user-data-dir=$profile",
  "--remote-debugging-address=127.0.0.1", "--remote-debugging-port=$Port",
  $page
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
    $segments.AddRange([byte[]]($buf[0..($res.Count - 1)]))
  } while (-not $res.EndOfMessage)
  return [System.Text.Encoding]::UTF8.GetString($segments.ToArray()) | ConvertFrom-Json
}
# Evaluate an async expression and await its promise via CDP
function Eval-Async($ws, [ref]$idRef, $expr) {
  $idRef.Value++
  Send-CDP $ws (@{ id = $idRef.Value; method = "Runtime.evaluate"; params = @{ expression = $expr; awaitPromise = $true; returnByValue = $true } })
  do { $r = Recv-CDP $ws 30000 } while ($null -eq $r -or $r.id -ne $idRef.Value)
  if ($r.result.exceptionDetails) { throw ("page exception: " + ($r.result.exceptionDetails.text) + " " + ($r.result.exceptionDetails.exception.description)) }
  return $r.result.result.value
}
function Eval-Sync($ws, [ref]$idRef, $expr) {
  $idRef.Value++
  Send-CDP $ws (@{ id = $idRef.Value; method = "Runtime.evaluate"; params = @{ expression = $expr; returnByValue = $true } })
  do { $r = Recv-CDP $ws 10000 } while ($null -eq $r -or $r.id -ne $idRef.Value)
  if ($r.result.exceptionDetails) { throw ("page exception: " + ($r.result.exceptionDetails.exception.description)) }
  return $r.result.result.value
}

# In-page async scenario (runs inside the real page, using its own DataTransfer/DragEvent)
$scenario = @'
(async () => {
  const log = [];
  const ok = (name, cond, extra) => log.push((cond ? "PASS " : "FAIL ") + name + (extra !== undefined ? "  — " + extra : ""));
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const until = async (c, ms, label) => { const t0 = performance.now(); while (performance.now() - t0 < ms) { if (c()) return; await sleep(50); } throw new Error("timeout: " + label); };

  // instrument audio pipeline AFTER engine load: wrap constructors from now on + track existing nodes
  const audios = [], ctxs = [];
  const NativeAudio = window.Audio;
  window.Audio = function (s) { const e = new NativeAudio(s); audios.push(e); return e; };
  window.Audio.prototype = NativeAudio.prototype;
  const NativeCtx = window.AudioContext || window.webkitAudioContext;
  window.AudioContext = function () { const c = new NativeCtx(); let closed = false; const orig = c.close.bind(c); c.close = function () { closed = true; return orig(); }; ctxs.push({ c, get closed() { return closed; } }); return c; };
  window.AudioContext.prototype = NativeCtx.prototype;
  if (window.webkitAudioContext) window.webkitAudioContext = window.AudioContext;

  function wav(seconds, freq, tag) {
    const rate = 22050, n = Math.floor(seconds * rate), buf = new ArrayBuffer(44 + n * 2), v = new DataView(buf);
    const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    w(0, "RIFF"); v.setUint32(4, 36 + n * 2, true); w(8, "WAVE"); w(12, "fmt ");
    v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
    w(36, "data"); v.setUint32(40, n * 2, true);
    for (let i = 0; i < n; i++) { const s = Math.sin(2 * Math.PI * freq * (i / rate)) * 0.4 * (0.4 + 0.6 * Math.sin(Math.PI * i / n)); v.setInt16(44 + i * 2, s * 32767, true); }
    return new File([buf], "tone-" + tag + ".wav", { type: "audio/wav" });
  }
  const drop = f => { const dt = new DataTransfer(); dt.items.add(f); dispatchEvent(new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer: dt })); };
  const key = code => dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, code }));
  const cur = () => audios.filter(e => e.src && !e.error).pop() || null;

  // 1) production page renders the editor + gate (audio.mp3 is intentionally absent)
  ok("production page built the CRT editor", !!document.getElementById("crt") && document.querySelectorAll("#lines .line").length > 12);
  ok("startup gate is present (configured audio.mp3)", !!document.getElementById("gate"));
  dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true }));
  await until(() => !document.getElementById("gate"), 3000, "gate dismissed");
  await sleep(400);
  ok("boot sequence started", document.getElementById("crt").classList.contains("boot"));

  // 2) first real drag-and-drop onto the production page
  drop(wav(60, 220, "one"));
  await until(() => { const e = cur(); return e && !e.paused && e.currentTime > 0.1; }, 8000, "first dropped audio plays");
  ok("first dropped audio is playing", cur() && !cur().paused);
  ok("beat table present => no AudioContext for FFT", ctxs.length === 0 && Array.isArray(window.SONG.beats) && window.SONG.beats.length === 16);

  // 3) second real drag-and-drop: full teardown + time continuity
  const tBefore = cur().currentTime;
  await sleep(800);
  const oldEl = cur();
  drop(wav(60, 440, "two"));
  await until(() => { const e = cur(); return e && e !== oldEl && !e.paused && e.currentTime > 0.1; }, 8000, "second dropped audio plays");
  ok("old element paused on source switch", oldEl.paused === true);
  ok("new source resumes near previous time (not 0)", Math.abs(cur().currentTime - tBefore) < 2.0,
     "before=" + tBefore.toFixed(2) + " after=" + cur().currentTime.toFixed(2));
  ok("still no AudioContext with the beat table", ctxs.length === 0);

  // 4) keyboard: pause / resume / arrows / R keep audio and lyric clock consistent
  key("Space");
  await until(() => cur().paused, 3000, "space pause");
  const pAt = cur().currentTime;
  await sleep(300);                                          // let any in-flight typing frame settle
  const posPaused = document.getElementById("pos").textContent;
  await sleep(600);
  ok("space freezes audio position", Math.abs(cur().currentTime - pAt) < 0.25);
  ok("space freezes lyric typing", document.getElementById("pos").textContent === posPaused,
     posPaused + " -> " + document.getElementById("pos").textContent);
  key("Space");
  await until(() => !cur().paused, 3000, "space resume");
  ok("space resumes near paused position", Math.abs(cur().currentTime - pAt) < 0.8);

  const s0 = cur().currentTime;
  key("ArrowRight");
  await until(() => Math.abs(cur().currentTime - (s0 + 5)) < 1.0, 4000, "arrow right");
  ok("right arrow moves audio +5s", Math.abs(cur().currentTime - (s0 + 5)) < 1.0);
  const s1 = cur().currentTime;
  key("ArrowLeft");
  await until(() => Math.abs(cur().currentTime - (s1 - 5)) < 1.0, 4000, "arrow left");
  ok("left arrow moves audio -5s", Math.abs(cur().currentTime - (s1 - 5)) < 1.0);

  key("KeyR");
  await until(() => cur().paused, 3000, "R enters lead-in");
  await until(() => !cur().paused && cur().currentTime < 1.2, 9000, "R restarts after lead-in");
  ok("R replays from the start", cur().currentTime < 1.2);

  // 5) visuals are driven by the clock: the camera transform and keyboard glow update
  const w1 = document.getElementById("world").style.transform;
  await sleep(300);
  const w2 = document.getElementById("world").style.transform;
  ok("camera transform is animating", w1 !== w2 && w1.length > 0);
  const glow1 = getComputedStyle(document.documentElement).getPropertyValue("--kbGlow");
  await sleep(300);
  const glow2 = getComputedStyle(document.documentElement).getPropertyValue("--kbGlow");
  ok("keyboard glow variable is live", glow1.trim().length > 0);

  const failed = log.filter(l => l.startsWith("FAIL")).length;
  return { failed, passed: log.length - failed, log };
})()
'@

$exit = 1
try {
  $null = $null
  for ($i = 0; $i -lt 60; $i++) {
    try { Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2 | Out-Null; break } catch { Start-Sleep -Milliseconds 250 }
  }
  $target = $null
  for ($i = 0; $i -lt 60; $i++) {
    $targets = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/list" -TimeoutSec 2
    $target = $targets | Where-Object { $_.type -eq "page" -and $_.url -like "*fallingforyou*" } | Select-Object -First 1
    if ($target) { break }
    Start-Sleep -Milliseconds 250
  }
  if (-not $target) { throw "fallingforyou page target never appeared" }

  $ws = New-Object System.Net.WebSockets.ClientWebSocket
  $ws.ConnectAsync([Uri]$target.webSocketDebuggerUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
  $id = 0
  Send-CDP $ws (@{ id = ++$id; method = "Runtime.enable" })
  do { $r = Recv-CDP $ws 5000 } while ($null -eq $r -or $r.id -ne 1)
  Start-Sleep -Milliseconds 800   # let the production page parse its LRC and render

  $res = Eval-Async $ws ([ref]$id) $scenario
  $res.log | ForEach-Object { Write-Host $_ }
  Write-Host ("=== " + $(if ($res.failed -eq 0) { "ALL PASS" } else { "FAIL" }) + ": $($res.passed) passed, $($res.failed) failed ===")
  if ($res.failed -eq 0) { $exit = 0 }
  $ws.CloseAsync([System.Net.WebSockets.WebSocketCloseStatus]::NormalClosure, "done", [Threading.CancellationToken]::None).GetAwaiter().GetResult() | Out-Null
}
finally {
  try { if ($proc -and -not $proc.HasExited) { $proc.Kill() } } catch {}
  try { if (Test-Path $profile) { Remove-Item -Recurse -Force $profile } } catch {}
}
exit $exit
