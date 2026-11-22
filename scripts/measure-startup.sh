#!/usr/bin/env bash
# Cold-start benchmark: launches tergen N times with TERGEN_MEASURE_STARTUP=1,
# which makes the app print `startup_ms=<n>` after first render and exit.
# Usage: scripts/measure-startup.sh <path-to-binary-or-.app> [runs] [budget_ms]
set -euo pipefail

target="${1:?path to tergen binary or tergen.app}"
runs="${2:-5}"
budget="${3:-500}"

launch() {
  local out
  out="$(mktemp)"
  if [[ "$target" == *.app ]]; then
    # LaunchServices gives the app a proper GUI context on macOS.
    open -n -W --env TERGEN_MEASURE_STARTUP=1 --stdout "$out" "$target" &
  else
    TERGEN_MEASURE_STARTUP=1 "$target" >"$out" 2>/dev/null &
  fi
  local pid=$!
  for _ in $(seq 1 150); do kill -0 "$pid" 2>/dev/null || break; sleep 0.1; done
  if kill -0 "$pid" 2>/dev/null; then
    kill "$pid" 2>/dev/null || true
    pkill -f "$(basename "$target")" 2>/dev/null || true
    echo "timeout" >&2
  fi
  grep -o 'startup_ms=[0-9]*' "$out" | cut -d= -f2 || true
  rm -f "$out"
}

results=()
for i in $(seq 1 "$runs"); do
  ms="$(launch)"
  [[ -n "$ms" ]] || { echo "run $i: no result"; continue; }
  echo "run $i: ${ms} ms"
  results+=("$ms")
done

[[ ${#results[@]} -gt 0 ]] || { echo "no successful runs"; exit 1; }
median="$(printf '%s\n' "${results[@]}" | sort -n | awk '{a[NR]=$1} END {print a[int((NR+1)/2)]}')"
echo "median: ${median} ms (budget ${budget} ms)"
[[ "$median" -le "$budget" ]] || { echo "over budget"; exit 1; }
