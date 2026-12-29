# For ~/.zshrc: the workbench function, which can change the folder of the shell,
# the picker in a new herdr pane, and the recovery of a lost session.

typeset -g _workbench_dir="${${(%):-%N}:a:h}"

# Only the parent shell can change its folder. Keep the selected path
# separate from anything the provider prints.
workbench() {
  emulate -L zsh
  # The desktop can outlive this shell and start other picker sessions.
  if [[ ${1-} == (--desktop|--login-plist) ]]; then
    command env -u WORKBENCH_CD_FILE "$_workbench_dir/workbench" "$@"
    return $?
  fi
  local tmp folder ret
  tmp=$(command mktemp -d "${_workbench_dir:h}/.workbench-cd.XXXXXXXX") || return 1
  {
    local -x WORKBENCH_CD_FILE=$tmp/folder
    COLUMNS=${COLUMNS:-80} LINES=${LINES:-24} "$_workbench_dir/workbench" "$@"
    ret=$?
    if [[ -s $WORKBENCH_CD_FILE && ! -L $WORKBENCH_CD_FILE ]]; then
      folder=$(<$WORKBENCH_CD_FILE)
      [[ $folder == /* ]] && builtin cd -- "$folder" || return 1
    fi
    return $ret
  } always {
    command rm -f -- "$tmp/folder"
    command rmdir -- "$tmp"
  }
}

# The helper becomes the agent. Only its parent shell sees the exit status.
_workbench_recover() {
  emulate -L zsh
  local helper=$_workbench_dir/workbench-recovery.py ret
  command python3 -I "$helper" "$1"
  ret=$?
  if (( ret )); then
    command python3 -I "$helper" failed
    print -u2 -- "Workbench recovery exited with status $ret. Run workbench-recover here to retry."
    return $ret
  fi
  command python3 -I "$helper" clear
}

_workbench_recovery_prompt() {
  emulate -L zsh
  local action=$_workbench_recovery_action
  _workbench_recovery_action=clear
  [[ -f ${_workbench_dir:h}/state/workbench/recovery/$HC_TERMINAL_ID.json ]] || return 0
  local -a reply
  zmodload zsh/zselect || return 0
  zselect -t 0 -r 0 && action=retire
  if [[ $action == restore ]]; then
    _workbench_recover restore
  else
    command python3 -I "$_workbench_dir/workbench-recovery.py" "$action"
  fi
  return 0
}

# A new herdr pane, tab or workspace that has the focus opens workbench at its first
# prompt; Esc gives the prompt. A pane opened with --no-focus, as scripts and
# agents do before `herdr pane run` or `herdr agent start`, gets a plain prompt.
# The hook runs before the prompt's own, so the prompt shows the folder workbench left.
# WORKBENCH_AUTO_PANE keeps a later shell in the pane, such as `exec zsh`, from opening
# workbench again. It holds the pane ID, so a pane started with a copy of it still opens workbench.
_workbench_register_first_prompt() {
  [[ -o interactive && -t 0 && -t 1 && -t 2 &&
     -z ${TMUX-}${SSH_TTY-}${SSH_CLIENT-}${SSH_CONNECTION-} ]] || return 0
  if [[ -n ${HERDR_PANE_ID-} && ${WORKBENCH_AUTO_PANE-} != "$HERDR_PANE_ID" ]] && (( ${+functions[workbench]} )); then
    export WORKBENCH_AUTO_PANE=$HERDR_PANE_ID
    _workbench_first_prompt() {
      autoload -Uz add-zsh-hook
      add-zsh-hook -d precmd _workbench_first_prompt
      # A restored pane can already have its resume command waiting on stdin.
      local -a reply
      zmodload zsh/zselect && zselect -t 0 -r 0 && return 0
      herdr pane get "$HERDR_PANE_ID" 2> /dev/null | jq -e .result.pane.focused > /dev/null && workbench
    }
    precmd_functions=(_workbench_first_prompt $precmd_functions)
  # herdr sets HERDR_ENV and HERDR_PANE_ID. Herdr Core sets HC_SCOPE and HC_TERMINAL_ID.
  elif [[ -n ${HC_SCOPE-} && ${HC_TERMINAL_ID-} =~ '^t[a-z0-9]+$' &&
          -z ${HERDR_ENV-}${HERDR_PANE_ID-} ]]; then
    local terminal="$HC_SCOPE:$HC_TERMINAL_ID"
    # Herdr can run its own resume with zsh -lic and then exec a shell in
    # the same terminal. Retire the old record even if the native command
    # finished before Spaces could save a new one.
    typeset -g _workbench_recovery_action=restore
    if [[ ${WORKBENCH_RECOVERY_SHELL-} == "$terminal:"* ]]; then
      [[ $WORKBENCH_RECOVERY_SHELL == "$terminal:$$" ]] || return 0
      _workbench_recovery_action=retire
    fi
    export WORKBENCH_RECOVERY_SHELL="$terminal:$$"
    [[ -z ${ZSH_EXECUTION_STRING-} ]] || return 0
    workbench-recover() { _workbench_recover retry }
    precmd_functions=(_workbench_recovery_prompt ${precmd_functions:#_workbench_recovery_prompt})
  fi
}

_workbench_register_first_prompt
