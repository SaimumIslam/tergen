#!/usr/bin/env bash
# Cold-start benchmark: launches tergen N times with TERGEN_MEASURE_STARTUP=1,
# which makes the app print `startup_ms=<n>` after first render and exit.
# Usage: scripts/measure-startup.sh <path-to-binary-or-.app> [runs] [budget_ms]
set -euo pipefail

target="${1:?path to tergen binary or tergen.app}"
runs="${2:-5}"
budget="${3:-500}"

log="$(mktemp)" # app stderr of the latest run, shown when it reports nothing
trap 'rm -f "$log"' EXIT

launch() {
  local out
  out="$(mktemp)"
  if [[ "$target" == *.app ]]; then
    # LaunchServices gives the app a proper GUI context on macOS.
    open -n -W --env TERGEN_MEASURE_STARTUP=1 --env TERGEN_LOG=info \
      --stdout "$out" --stderr "$log" "$target" &
  else
    TERGEN_MEASURE_STARTUP=1 TERGEN_LOG=info "$target" >"$out" 2>"$log" &
  fi
  local pid=$!
  for _ in $(seq 1 150); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  if kill -0 "$pid" 2>/dev/null; then
    echo "timeout after 15 s" >&2
    kill "$pid" 2>/dev/null || true
    # `open -W` is only a waiter, so stop the app too. Match the exact process
    # name: `pkill -f` would also match this script's own command line.
    if [[ "$target" == *.app ]]; then pkill -x "$(basename "$target" .app)" || true; fi
    sleep 1
    kill -9 "$pid" 2>/dev/null || true
  fi
  wait "$pid" 2>/dev/null || true
  grep -o 'startup_ms=[0-9]*' "$out" | cut -d= -f2 || true
  rm -f "$out"
}

results=()
for i in $(seq 1 "$runs"); do
  ms="$(launch)"
  if [[ -z "$ms" ]]; then
    echo "run $i: no result; last app log lines:"
    tail -n 30 "$log"
    continue
  fi
  echo "run $i: ${ms} ms"
  results+=("$ms")
done

[[ ${#results[@]} -gt 0 ]] || { echo "no successful runs"; exit 1; }
median="$(printf '%s\n' "${results[@]}" | sort -n | awk '{a[NR]=$1} END {print a[int((NR+1)/2)]}')"
echo "median: ${median} ms (budget ${budget} ms)"
[[ "$median" -le "$budget" ]] || { echo "over budget"; exit 1; }
