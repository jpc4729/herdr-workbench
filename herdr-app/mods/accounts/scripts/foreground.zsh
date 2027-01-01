#!/bin/zsh -dfim
# Start session.py with the Python in $1. Desktop replaces its login shell after the command, which loses the job
# table. Keep the foreground job here until it exits, including across ^Z.
trap 'exit 129' HUP
trap ':' INT QUIT
python=$1
shift
WORKBENCH_FOREGROUND=$$ "$python" -ISB "${0:h}/session.py" "$@"
code=$?
while [[ -n $(jobs -s) ]]; do
  print -u2 'The session is suspended. Exit this shell to continue.'
  (unset OSC7577_TOKEN; exec /bin/zsh -i)
  fg
  code=$?
done
exit $code
