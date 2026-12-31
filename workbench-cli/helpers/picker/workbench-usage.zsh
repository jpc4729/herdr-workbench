# The usage limits: read the saved values, and refresh the old ones with one probe
# for each account.

# Keep the launcher's order, including accounts without cached limits.
# The second agy pool shares the first pool's tab stop.
_workbench_limits() {
  emulate -L zsh
  local h r other empty=$'\t\t\t\t'
  local -a rows homes f
  local -A cached claude
  for h in ${(f)WORKBENCH_ACCOUNTS}; do
    [[ $h == claude-* ]] && homes+=("$_workbench_config[$h]")
  done
  _workbench_claude_accounts $homes
  for h in ${(k)claude}; do
    f=("${(@ps:\t:)claude[$h]}")
    # The quotes keep the empty fields of a window with no value.
    [[ $f[1] == ok ]] && cached[$h]="${(pj:\t:)${(@)f[5,9]}}"
  done
  for h in ${(f)WORKBENCH_ACCOUNTS}; do
    other=
    if _workbench_agent "$h" && [[ -d $WORKBENCH_ROOT/accounts/$h/.cache/workbench-limits ]]; then
      for r in ${(f)"$(command "$WORKBENCH_BIN" --account-helper "$h" read 2>/dev/null)"}; do
        r=${r//$'\t'-/$'\t'}
        case ${r%%$'\t'*} in
          "${h%%-*}") cached[$h]=${r#*$'\t'} ;;
          agy-3p) [[ $h == agy-* ]] && other=$'\t'${r#*$'\t'} ;;
        esac
      done
    fi
    rows+=("$h"$'\t'${cached[$h]:-$empty}"$other")
  done
  print -rl -- $rows > $1/limits.$$ && command mv -f -- $1/limits.$$ $1/limits
}

# The line $1 of the limits file into the array f of the caller. Preserve
# Claude's 0% after a reset. Other agents need a fresh reading for that window.
_workbench_fields() {
  zmodload zsh/datetime
  local expired=0
  f=("${(@ps:\t:)1}")
  if [[ -z $f[1] ]] || _workbench_agent "$f[1]"; then expired=; fi
  [[ -n $f[3] ]] && (( f[3] <= EPOCHSECONDS )) && f[2]=$expired f[3]=
  [[ -n $f[5] ]] && (( f[5] <= EPOCHSECONDS )) && f[4]=$expired f[5]=
  return 0
}

# The higher percent of the two windows of the limits line $1, in REPLY: empty
# when neither window has a value.
_workbench_used() {
  emulate -L zsh
  local -a f
  _workbench_fields "$1"
  REPLY=
  [[ -n $f[2]$f[4] ]] && REPLY=$(( ${f[2]:-0} > ${f[4]:-0} ? ${f[2]:-0} : ${f[4]:-0} ))
  return 0
}

# Picker and Accounts share one five-minute throttle per profile. Claude's
# stamp lives under the managed home, beside the provider's other caches.
_workbench_stamp() {
  local home=$WORKBENCH_ROOT/accounts/$1
  REPLY=$home/.cache/workbench/$1
  [[ ! -L $home && ! -L $home/.cache && ! -L $home/.cache/workbench ]] &&
    _workbench_private_file "$REPLY" && _workbench_private_file "$REPLY.lock"
}

# Start a due probe for the profile $1, saved at $2. Only the launcher
# starts managed providers, with the credentials of the requested account.
_workbench_probe() {
  emulate -L zsh
  local name=$1 stamp lock REPLY
  local -a mtime
  local -i claimed
  [[ -n $2 ]] && (( EPOCHSECONDS - $2 < 300 )) && return 0
  if _workbench_agent "$name"; then
    [[ $name == (codex|grok)-* && ! -f $_workbench_config[$name]/auth.json ]] && return 0
  else
    _workbench_stamp "$name" || return 0
    stamp=$REPLY
    mkdir -p -- ${stamp:h} || return 0
    # Only the pane that claims this stamp starts the probe.
    zmodload zsh/system 2>/dev/null && : >> $stamp.lock &&
      zsystem flock -t 0 -f lock -- $stamp.lock 2>/dev/null || return 0
    zstat -A mtime +mtime -- $stamp 2>/dev/null && (( mtime[1] <= EPOCHSECONDS && EPOCHSECONDS - mtime[1] < 300 )) ||
      { touch -- $stamp && claimed=1 }
    zsystem flock -u $lock
    (( claimed )) || return 0
  fi
  command "$WORKBENCH_BIN" --account-helper "$name" refresh < /dev/null > /dev/null 2>&1 &
  pids+=($!)
}

# Waits for the probes in pids of the caller until they end or the 20 second
# limit stops them, with a KILL 2 seconds later for one that ignores the TERM.
# The stop flag of the caller, which its trap sets, stops them at once. With
# the folder $1 of a picker, runs that end update its limits, and through its
# socket fzf moves the preselection and redraws only the preview and the
# prompt, so its cursor, query and list stay. The preselection moves only with
# the prompt that shows it, so with no redraw Enter still starts the profile
# shown. With no curl the new value shows at the next open.
_workbench_await() {
  emulate -L zsh
  local dir=$1 pid sig previous
  local -a live
  local -i redraw deadline=$(( EPOCHSECONDS + 20 ))
  while (( ($#pids || redraw) && ! stop )); do
    if (( $#pids && EPOCHSECONDS >= deadline )); then
      kill -${sig:-TERM} $pids 2>/dev/null
      sig=KILL
      (( deadline += 2 ))
    fi
    zselect -t 20
    live=()
    for pid in $pids; kill -0 $pid 2>/dev/null && live+=($pid)
    # Publish completed probes without waiting for the slowest. A fast one
    # can finish before fzf starts listening, so retry while polling the rest.
    if [[ -n $dir ]] && (( $#live < $#pids && ! stop && ${+commands[curl]} )); then
      previous=$(<$dir/limits)
      _workbench_limits $dir
      # refresh-preview returns the user to the top even if nothing changed.
      [[ $(<$dir/limits) != "$previous" ]] && redraw=25
    fi
    pids=($live)
    if (( redraw && ! stop )); then
      (( redraw-- ))
      curl -fs --max-time 2 --unix-socket $dir/fzf.sock -d "transform:zsh -f ${(q)dir}/ctl refreshed {1} {5} {4}" http://localhost && redraw=0
    fi
  done
  if (( stop && $#pids )); then
    kill $pids 2>/dev/null
    [[ -n $dir ]] && : > $dir/ended
    zselect -t 200
    kill -KILL $pids 2>/dev/null
  fi
}

# Gets live limits for each listed home of the folder $1 of workbench whose saved value
# is older than 5 minutes or missing, one probe for each home at once, as
# _workbench_probe starts them and _workbench_await publishes them. A failed run leaves the
# saved value. Workbench stops this job with a TERM; the trap only sets a flag, so
# that each probe already started is in pids and is stopped too.
_workbench_refresh() {
  emulate -L zsh
  zmodload zsh/datetime zsh/zselect 2>/dev/null || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local dir=$1 line
  local -a f pids
  local -i stop
  trap 'stop=1' TERM HUP INT
  for line in ${(f)"$(<$dir/limits)"}; do
    (( stop )) && break
    f=("${(@ps:\t:)line}")
    # A logged-out Claude placeholder has no saved-time field.
    [[ $f[1] == claude-* && $#f -lt 6 ]] && continue
    _workbench_probe "$f[1]" "${f[6]:-$f[11]}"
  done
  (( $#pids )) || return 0
  _workbench_await $dir
}

_workbench_refresh_accounts() {
  emulate -L zsh
  zmodload zsh/datetime zsh/zselect 2>/dev/null || return 0
  zmodload -F zsh/stat b:zstat 2>/dev/null || return 0
  local line
  local -a f pids
  local -i stop
  trap 'stop=1' TERM HUP INT
  for line in $accounts; do
    (( stop )) && break
    f=("${(@ps:\t:)line}")
    [[ $f[3] == Claude/GPT ]] && continue
    [[ $f[1] == claude && $f[5] != ok ]] && continue
    [[ -n $f[13] ]] && (( EPOCHSECONDS - f[13] < 300 )) && continue
    _workbench_probe "$f[2]" "$f[12]"
  done
  _workbench_await
}
