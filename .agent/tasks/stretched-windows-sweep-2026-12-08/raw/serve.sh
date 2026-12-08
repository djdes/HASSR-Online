#!/bin/bash
# Keeps a Next.js dev server alive under a memory cap: restarts it when the
# process tree grows past <limit_mb> (Turbopack keeps every compiled route in
# memory) or when it dies.   serve.sh <dir> <port> <limit_mb> <log>
dir=$1; port=$2; limit=${3:-5500}; log=$4
stop="/tmp/claude-0/s/504119284113/scratchpad/sweep/stop-$port"
rm -f "$stop"
cd "$dir" || exit 1
tree_mb() { ps -eo rss,args | awk -v p="-p $port" '/next-server|next dev/ && !/awk/ { s += $1 } END { printf "%d", s / 1024 }'; }
while [ ! -f "$stop" ]; do
  setsid npx next dev -p "$port" >> "$log" 2>&1 &
  pid=$!
  echo "$(date +%T) started $pid" >> "$log.sup"
  while kill -0 "$pid" 2>/dev/null; do
    sleep 4
    if [ -f "$stop" ]; then pkill -f "next dev -p $port"; pkill -f next-server; exit 0; fi
    mb=$(tree_mb)
    if [ "$mb" -gt "$limit" ]; then
      echo "$(date +%T) restart at ${mb}MB" >> "$log.sup"
      pkill -f "next dev -p $port"; pkill -f next-server; sleep 2; break
    fi
  done
  sleep 1
done
