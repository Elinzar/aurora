#!/bin/sh
# Levanta el servidor de desarrollo de Aurora Veil **desprendido**.
#
# Por qué este script y no `npm run dev` en background: Open Design mata el
# proceso de Pi cuando termina el turno, y arrastra consigo a todo su grupo
# de procesos. `bg_run` vive exactamente ahí, así que el servidor muere con
# él. `setsid` crea una sesión nueva: el servidor queda con PPID 1, hijo
# directo de init, y sobrevive.
#
#   sh scripts/serve-detached.sh          # puerto 4321 (por defecto)
#   sh scripts/serve-detached.sh 4322     # otro puerto
#   sh scripts/serve-detached.sh stop     # cortar el anterior
#
# PID en .devserver.pid, salida en .devserver.log (ambos fuera del repo,
# en .gitignore).

set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)
PIDFILE="$ROOT/.devserver.pid"
LOGFILE="$ROOT/.devserver.log"
PORT=${1:-4321}

stop() {
  if [ -f "$PIDFILE" ]; then
    old=$(cat "$PIDFILE")
    if kill -0 "$old" 2>/dev/null; then
      kill "$old" 2>/dev/null || true
      # espere hasta 2 s que suelte el puerto
      i=0
      while kill -0 "$old" 2>/dev/null && [ "$i" -lt 20 ]; do
        sleep 0.1
        i=$((i + 1))
      done
    fi
    rm -f "$PIDFILE"
  fi
}

if [ "${1:-}" = "stop" ]; then
  stop
  echo "detenido"
  exit 0
fi

stop

cd "$ROOT"
: > "$LOGFILE"

if command -v setsid >/dev/null 2>&1; then
  setsid node scripts/static-server.mjs "$PORT" >>"$LOGFILE" 2>&1 &
else
  nohup node scripts/static-server.mjs "$PORT" >>"$LOGFILE" 2>&1 &
fi

child=$!
echo "$child" > "$PIDFILE"

# espere a que responda antes de informar nada
i=0
while [ "$i" -lt 50 ]; do
  if command -v curl >/dev/null 2>&1; then
    if curl -fsS -o /dev/null "http://localhost:$PORT/index.html" 2>/dev/null; then
      break
    fi
  else
    break
  fi
  sleep 0.1
  i=$((i + 1))
done

ppid=$(ps -o ppid= -p "$child" 2>/dev/null | tr -d ' ')
echo "http://localhost:$PORT/"
echo "pid $child (ppid ${ppid:-?}) · log $LOGFILE · stop: sh scripts/serve-detached.sh stop"