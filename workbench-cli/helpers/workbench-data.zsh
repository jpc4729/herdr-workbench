# The entry point of the Zsh helpers: the lists and the picker feed of the Rust
# workbench binary. Execute it with a command below, or source it for one probe.
# It sources the others, which use its functions and each other's:
#   workbench-discovery.zsh  the project folders, their Git state and the pins
#   workbench-sessions.zsh   live and saved sessions, and the rows of the picker
#   workbench-accounts.zsh   the accounts and the one to start
#   workbench-usage.zsh      the usage limits and their refresh
#   workbench-render.zsh     the text around the rows: prompt, preview and hints
#   workbench-keys.zsh       the keys and events of fzf
# The picker saves all _workbench_* functions in its file ctl, which each key runs.

# A managed file can be absent, but never a pipe, symlink or shared inode.
_workbench_private_file() {
  [[ -e $1 || -L $1 ]] || return 0
  local -a files=("$1"(N.l1))
  (( $#files == 1 ))
}

# package.sh installs the picker parts beside this entry point.
typeset _workbench_parts="${${(%):-%N}:a:h}"
if [[ $_workbench_parts == */workbench-cli/helpers ]]; then _workbench_parts+=/picker; fi
source "$_workbench_parts/workbench-discovery.zsh" || return 1
if [[ $ZSH_EVAL_CONTEXT == toplevel ]]; then
  [[ $WORKBENCH_ROOT == /* && $WORKBENCH_ROOT != *[[:cntrl:]]* ]] || exit 1
  case $1 in
    repos|pins) _workbench_list_repos "$1"; return ;;
    pin|unpin) _workbench_change_pin "$@" && print -rC1 -- $reply; return ;;
  esac
fi

# The launcher gives each account and its tool folder in the same order. A folder
# can be in the Workbench root or be the user's own, such as ~/.claude.
typeset -gA _workbench_config _workbench_owner
() {
  local -a ids=("${(@f)WORKBENCH_ACCOUNTS}") configs=("${(@f)WORKBENCH_CONFIGS}")
  local -i i
  for (( i = 1; i <= $#ids; i++ )); do
    [[ -n $ids[i] && $configs[i] == /* ]] || continue
    _workbench_config[$ids[i]]=$configs[i]
    _workbench_owner[$configs[i]]=$ids[i]
  done
}

for _workbench_part in sessions accounts usage render keys; do
  source "$_workbench_parts/workbench-$_workbench_part.zsh" || return 1
done
unset _workbench_parts _workbench_part

# Build the feed and callbacks consumed by the Rust picker. The same shell
# probes also serve the Herdr popup, where there is no terminal or fzf.
_workbench_feed() {
  emulate -L zsh
  local tmp=$1 layout=$2 info=$3 async=$4 query=$5 src REPLY
  local -a dirs limits records
  local callback=_workbench_key
  if [[ $layout != here ]]; then
    # The discover callback will collect all checkouts once fzf is ready.
    _workbench_projects "$async"
    (( $#dirs )) || { print -u2 "workbench: no checkout in $src"; return 1; }
  else
    callback=_workbench_here_key
  fi
  : > $tmp/open
  # The discover callback also reads the projects of the checkouts.
  if [[ $async == 1 ]]; then : > $tmp/project; else _workbench_project $tmp $dirs ${(u)dirs:h}; fi
  print -r -- "$layout" > $tmp/layout
  _workbench_renderer $tmp || return 1
  _workbench_prepare $tmp $callback || return 1
  _workbench_limits $tmp &
  local limits_job=$!
  # Parse the callback snapshot once, while the cached limits load.
  zcompile $tmp/ctl
  if [[ $layout == here ]]; then
    : > $tmp/nopane
    records=(${(0)"$(_workbench_rows "$PWD" here "" "$PWD" < /dev/null)"})
    print -rN -- $records > $tmp/rows
    wait $limits_job || return 1
    limits=(${(f)"$(<$tmp/limits)"})
    if (( ! $#limits && ! $#records )); then print -u2 'workbench: no profile to start'; return 1; fi
    _workbench_pick $tmp
    _workbench_here_rows $tmp || { print -u2 "workbench: workbench-render failed to render the list"; return 1; }
    print -r -- $#records > $tmp/records
    _workbench_hint here $tmp $#records
  else
    [[ $layout == tree && -n $query ]] && : > $tmp/all
    if [[ $async == 1 ]]; then
      print -r -- "$info" > $tmp/info
      print -r -- 'Loading folders and sessions…' > $tmp/title
      : > $tmp/loading
    else
      _workbench_rows "$src" "$layout" "$info" "${dirs[@]}" > $tmp/rows
    fi
    wait $limits_job || return 1
    if [[ $async != 1 ]]; then
      _workbench_view $tmp > $tmp/first || { print -u2 "workbench: workbench-render failed to render the list"; return 1; }
    fi
    _workbench_pick $tmp
    print -r -- "$(<$tmp/title)" > $tmp/shown
    _workbench_prompt $tmp
    print -r -- "$REPLY" > $tmp/prompt
    if [[ $async == 1 ]]; then REPLY=hidden
    else _workbench_pane $tmp ${#${(0)"$(<$tmp/first)"}}; fi
    print -r -- "$REPLY" > $tmp/pane
    _workbench_hint "$layout" $tmp
  fi
  print -r -- "$REPLY" > $tmp/footer
  _workbench_watch $tmp || return 0
}

# Each key runs in a new process. Keep its callbacks with the picker so an
# update cannot change them while the picker is open.
_workbench_prepare() {
  typeset -fm '_workbench_*' > $1/ctl
  print -r -- 'if [[ $1 == cleanup ]]; then _workbench_stop "${0:h}"; else '"$2"' "${0:h}" "$@"; fi' >> $1/ctl
}

# Starts _workbench_refresh for the picker in the folder $1, when its fzf can listen
# there, and keeps the pid of the job in the file job. fzf takes a socket only
# with a .sock name, and fails to start on a path past the 103 bytes that
# macOS allows.
_workbench_watch() {
  setopt localoptions nomultibyte
  (( $#1 + 9 < 104 )) || return 1
  { _workbench_refresh $1; [[ ! -d $1 || -e $1/ended ]] || : > $1/ended; } < /dev/null > /dev/null 2>&1 &!
  print -r -- $! > $1/job
}

# Stops the refresh of the picker in the folder $1 before Rust removes the folder. A
# picker can stay open for days, and the pid of an ended job can be another
# process.
_workbench_stop() {
  [[ -f $1/job && ! -e $1/ended ]] || return 0
  local pid=$(<$1/job)
  [[ $pid == <1-> ]] && kill "$pid" 2>/dev/null || return 0
  # Wait for the writer to release its directory before Rust removes it.
  zmodload zsh/zselect || return 0
  repeat 100; do
    [[ ! -e $1/ended ]] && kill -0 "$pid" 2>/dev/null || break
    zselect -t 2
  done
  return 0
}

if [[ $ZSH_EVAL_CONTEXT == toplevel ]]; then
  case $1 in
    profiles) _workbench_list_profiles ;;
    accounts) _workbench_list_accounts "$2" ;;
    sessions)
      shift
      (( $# )) || set -- "$PWD"
      _workbench_rows "$1" sessions "" "${(@u)@}" < /dev/null ;;
    copy) _workbench_copy "$2" "$3" ;;
    prepare) shift; _workbench_feed "$@" ;;
    *) print -u2 "workbench: unknown data request"; exit 1 ;;
  esac
fi
