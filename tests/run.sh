#!/usr/bin/env bash
# Local acceptance run with zero install: a Perl static server plus the system
# Chrome/Chromium/Edge in headless mode. No Node, no Python, no build step.
#
#   bash tests/run.sh                 # three state suites + WebGL2 fallback
#   bash tests/run.sh --no-fallback   # state suites only
set -u

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${PORT:-8123}"
BASE="http://127.0.0.1:${PORT}"
RUN_FALLBACK=1
[ "${1:-}" = "--no-fallback" ] && RUN_FALLBACK=0

find_browser() {
  for c in \
    "${CHROME_BIN:-}" \
    "/c/Program Files/Google/Chrome/Application/chrome.exe" \
    "/c/Program Files (x86)/Google/Chrome/Application/chrome.exe" \
    "/c/Program Files (x86)/Microsoft/Edge/Application/msedge.exe" \
    "/usr/bin/google-chrome" "/usr/bin/chromium" "/usr/bin/chromium-browser"; do
    [ -n "$c" ] && [ -x "$c" ] && { echo "$c"; return 0; }
  done
  command -v chrome.exe chromium chromium-browser google-chrome 2>/dev/null | head -1
}
BROWSER="$(find_browser)"
if [ -z "$BROWSER" ]; then echo "ERROR: no Chrome/Chromium/Edge binary found (set CHROME_BIN)" >&2; exit 2; fi
echo "using browser: $BROWSER"

PROFILE="$(mktemp -d)"
SRV_PID=""
cleanup() { [ -n "$SRV_PID" ] && kill "$SRV_PID" 2>/dev/null; rm -rf "$PROFILE"; }
trap cleanup EXIT

perl "$ROOT/tests/server.pl" "$PORT" >/dev/null 2>&1 &
SRV_PID=$!
for _ in $(seq 1 50); do
  if exec 3<>"/dev/tcp/127.0.0.1/$PORT" 2>/dev/null; then exec 3>&- 3<&-; break; fi
  sleep 0.1
done

# --use-angle=swiftshader: deterministic software GL; in headless VMs the
# implicit GPU process can otherwise take down the renderer.
COMMON=(--headless=new --no-first-run --disable-default-apps --use-angle=swiftshader)

OVERALL=0
TOTAL_PASS=0
TOTAL_CASES=0

for SUITE in resize visibility quality; do
  echo "=== suite: $SUITE ==="
  OUT="$PROFILE/$SUITE.html"
  timeout 115 "$BROWSER" "${COMMON[@]}" \
    --user-data-dir="$PROFILE/$SUITE" --virtual-time-budget=22000 \
    --dump-dom "$BASE/tests/acceptance.html?suite=$SUITE" > "$OUT" 2>/dev/null
  JSON="$(grep -o 'ACCEPTANCE_JSON {.*}' "$OUT" | head -1 | sed 's/^ACCEPTANCE_JSON //')"
  if [ -z "$JSON" ]; then
    echo "  ERROR: suite '$SUITE' did not finish" >&2
    OVERALL=1; continue
  fi
  echo "$JSON" | SUITE="$SUITE" perl -e '
    use strict; use warnings;
    local $/; my $json = <STDIN>;
    my ($pass, $total) = $json =~ /"pass":(\d+),"total":(\d+)/;
    while ($json =~ /"name":"((?:[^"\\]|\\.)*)","ok":(true|false)(?:,"detail":"((?:[^"\\]|\\.)*)")?/g) {
      my ($n, $ok, $d) = ($1, $2, $3 // "");
      s/\\(.)/$1/g for $n, $d;
      printf "  %s  %s%s\n", ($ok eq "true" ? "PASS" : "FAIL"), $n, ($d ? "  [$d]" : "");
    }
    print "  -> $pass/$total passed ($ENV{SUITE})\n";
    exit($pass == $total ? 0 : 1);
  ' || OVERALL=1
  TOTAL_PASS=$((TOTAL_PASS + $(echo "$JSON" | grep -o '"pass":[0-9]*' | head -1 | cut -d: -f2)))
  TOTAL_CASES=$((TOTAL_CASES + $(echo "$JSON" | grep -o '"total":[0-9]*' | head -1 | cut -d: -f2)))
done
echo
echo "state suites total: $TOTAL_PASS/$TOTAL_CASES passed"

echo
echo "=== production build: info() present, driving seams absent ==="
timeout 60 "$BROWSER" "${COMMON[@]}" --enable-unsafe-swiftshader \
  --user-data-dir="$PROFILE/prod" --virtual-time-budget=8000 \
  --dump-dom "$BASE/tests/production.html" > "$PROFILE/prod.out" 2>/dev/null
PRODJSON="$(grep -o 'PROD_JSON {.*}' "$PROFILE/prod.out" | head -1 | sed 's/^PROD_JSON //')"
if echo "$PRODJSON" | grep -q '"hasInfo":true' && echo "$PRODJSON" | grep -q '"seamsAbsent":true'; then
  echo "  PASS  production info() available, seams disabled: $PRODJSON"
else
  echo "  FAIL  production surface wrong: $PRODJSON"; OVERALL=1
fi

if [ "$RUN_FALLBACK" -eq 1 ]; then
  echo
  echo "=== no-WebGL2 degraded mode (--disable-gpu --disable-webgl) ==="
  FB_OK=1
  timeout 60 "$BROWSER" --headless=new --no-first-run --disable-gpu --disable-webgl \
    --user-data-dir="$PROFILE/fallback" --virtual-time-budget=8000 \
    --dump-dom "$BASE/tests/fallback.html" > "$PROFILE/fallback.out" 2>/dev/null
  FBJSON="$(grep -o 'FB_JSON {.*}' "$PROFILE/fallback.out" | head -1 | sed 's/^FB_JSON //')"
  if echo "$FBJSON" | grep -q '"hasInfo":true' \
     && echo "$FBJSON" | grep -q '"webgl2":false' \
     && echo "$FBJSON" | grep -q '"notice":true'; then
    echo "  PASS  fallback notice rendered and __ferro.info() answers: $FBJSON"
  else
    echo "  FAIL  degraded path broken: $FBJSON"; FB_OK=0
  fi
  [ "$FB_OK" -eq 1 ] || OVERALL=1
fi

echo
if [ "$OVERALL" -eq 0 ]; then echo "ALL ACCEPTANCE CHECKS PASSED"; else echo "ACCEPTANCE FAILURES PRESENT"; fi
exit "$OVERALL"
