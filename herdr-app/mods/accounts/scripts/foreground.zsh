#!/bin/zsh -dfim
# Desktop replaces its login shell after the command, which loses the job
# table. Keep the foreground job here until it exits, including across ^Z.
trap 'exit 129' HUP
trap ':' INT QUIT
python=$1
script=${0:h}/session.py
shift
WORKBENCH_FOREGROUND=$$ "$python" -ISB "$script" "$@"
code=$?
while [[ -n $(jobs -s) ]]; do
  print -u2 'Claude is suspended. Exit this shell to continue.'
  (unset OSC7577_TOKEN; exec /bin/zsh -i)
  fg
  code=$?
done
exec "$python" -ISB "$script" retire "$code" "$@"
