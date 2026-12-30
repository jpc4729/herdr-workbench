# The accounts: their login state, the --list profiles and --list accounts output,
# and the account that the picker selects.

# Non-Claude profiles use a separate usage reader.
_workbench_agent() {
  [[ $1 == (codex|agy|grok)-* ]]
}

# workbench --list profiles: the rows of the limits block of workbench --here, from the saved
# limits, with no refresh, one line each with tab-separated fields: id, name,
# tool (claude, codex, agy or grok), 5h used, week used and resets as the block shows
# them, - for none, then 1 on the row that workbench --here selects, else 0,
# and 1 on an account of the project of this folder that can start, else 0.
# The second agy pool has no ID because it shares the first pool's launch.
_workbench_list_profiles() {
  emulate -L zsh
  local tmp pick line shown tool picked project REPLY
  local -a limits f chosen=(${(f)WORKBENCH_PROJECT_ACCOUNTS})
  tmp=$(mktemp -d "$WORKBENCH_ROOT/tmp/workbench.XXXXXX") || return 1
  {
    _workbench_limits $tmp || return 1
    _workbench_project $tmp
    _workbench_pick $tmp
    _workbench_chosen $tmp
    pick=$REPLY
    _workbench_limit_rows $tmp all
    for line in $limits; do
      _workbench_limit_cells "$line"
      picked=0
      [[ -n $f[1] && $f[1] == "$pick" ]] && picked=1
      project=$(( ${chosen[(Ie)$f[1]]} > 0 ))
      print -r -- "$f[1]"$'\t'"$shown"$'\t'"${(L)tool:-agy}"$'\t'"${${f[2]:+$f[2]%}:--}"$'\t'"${${f[4]:+$f[4]%}:--}"$'\t'"$REPLY"$'\t'$picked$'\t'$project
    done
  } always {
    command rm -rf -- "$tmp"
  }
}

# workbench --list accounts: tool, managed ID, pool, config home, login
# state, account, plan, 5-hour usage and reset, weekly usage and reset,
# saved time, attempt time and the ID of a Claude home sharing the limits.
# Keep old readings and passed reset times so the dialog can show their age.
_workbench_list_accounts() {
  emulate -L zsh
  local line
  local -a accounts a f
  _workbench_accounts
  if [[ $1 == --refresh ]]; then
    _workbench_refresh_accounts
    _workbench_accounts
  fi
  for line in $accounts; do
    a=("${(@ps:\t:)line}")
    _workbench_fields "$a[2]"$'\t'"$a[8]"$'\t'"$a[9]"$'\t'"$a[10]"$'\t'"$a[11]"
    a[8]=$f[2] a[10]=$f[4]
    print -r -- "${(pj:\t:)a}"
  done
}

# Only the launcher selects accounts and runs helpers in their private homes.
_workbench_accounts() {
  emulate -L zsh
  zmodload zsh/datetime
  zmodload -F zsh/stat b:zstat
  local id tool h r state other REPLY
  local -a homes lines f mtime
  local -A claude first shares
  accounts=()
  for id in ${(f)WORKBENCH_ACCOUNTS}; do
    [[ $id == claude-* && ! -e $WORKBENCH_ROOT/accounts/$id/.pending ]] && homes+=("$_workbench_config[$id]")
  done
  _workbench_claude_accounts $homes
  # Show the first other home that uses the same account.
  for h in $homes; do
    id=$_workbench_owner[$h]
    f=("${(@ps:\t:)claude[$id]}")
    [[ $f[1] == ok && -n $f[2] ]] || continue
    other=$first[$f[2]]
    if [[ -z $other ]]; then first[$f[2]]=$id
    else
      shares[$id]=$other
      [[ -n $shares[$other] ]] || shares[$other]=$id
    fi
  done
  for id in ${(f)WORKBENCH_ACCOUNTS}; do
    tool=${id%%-*}
    h=$_workbench_config[$id]
    if [[ $tool == claude ]]; then
      state=$claude[$id]
      [[ -z $state ]] && (( ${+commands[jq]} )) && state=out
      f=("${(@ps:\t:)state}")
      (( $#f < 9 )) && f[9]=
      mtime=()
      _workbench_stamp "$id" && zstat -A mtime +mtime -- $REPLY 2>/dev/null && (( mtime[1] > EPOCHSECONDS )) && mtime=()
      accounts+=("claude"$'\t'"$id"$'\t\t'"$h"$'\t'"$f[1]"$'\t'"${(pj:\t:)${(@)f[3,9]}}"$'\t'"$mtime[1]"$'\t'"$shares[$id]")
      continue
    fi
    lines=()
    if [[ -d $WORKBENCH_ROOT/accounts/$id/.cache/workbench-limits ]]; then
      lines=(${(f)"$(command "$WORKBENCH_BIN" --account-helper "$id" accounts 2>/dev/null)"})
    fi
    # A new account has no cache. Keep its login action and both agy pools.
    if (( ! $#lines )); then
      if [[ $tool == agy ]]; then lines=($'agy\tGemini' $'agy\tClaude/GPT')
      else lines=($tool); fi
    fi
    for r in $lines; do
      f=("${(@ps:\t:)r}")
      (( $#f < 11 )) && f[11]=
      [[ -e $WORKBENCH_ROOT/accounts/$id/.pending || ( $tool == (codex|grok) && ! -f $h/auth.json ) ]] && f[3]=out
      accounts+=("$tool"$'\t'"$id"$'\t'"$f[2]"$'\t'"$h"$'\t'"${(pj:\t:)${(@)f[3,11]}}"$'\t')
    done
  done
}

# Read all Claude homes in one jq. Keep the UUID for matching shared limits.
_workbench_claude_accounts() {
  emulate -L zsh
  local h j name r prog
  local -a names bodies f
  (( ${+commands[jq]} )) || return 0
  for h; do
    name=$_workbench_owner[$h]
    j=$h/.claude.json
    # Claude Code keeps the state of its default folder beside it.
    [[ $h == */.claude && $h != $WORKBENCH_ROOT/* ]] && j=${h:h}/.claude.json
    if [[ -L $h ]] || ! _workbench_private_file "$j"; then
      claude[$name]=unreadable
      continue
    fi
    [[ -e $j ]] || continue
    if [[ -f $j && -r $j ]] && r=$(<$j) 2>/dev/null && [[ -n $r && $r != *$'\0'* ]]; then
      names+=("$name") bodies+=("$r")
    else claude[$name]=unreadable; fi
  done
  (( $#bodies )) || return 0
  # usage($id) gives the percent and reset of the session, then of the week, then
  # the time the value was saved, in seconds. What is missing or has another shape
  # is empty, and so is a value saved for an account other than $id: the key is
  # internal to Claude Code, so no shape of it may stop workbench.
  prog='
    def win: if type == "object" and (.utilization | type) == "number"
      then [(.utilization | [., 0] | max | [., 100] | min | floor),
        (try (.resets_at | sub("\\.[0-9]+"; "") | sub("\\+00:00$"; "Z") | fromdateiso8601) catch "")]
      else ["", ""] end;
    def usage($id): (.cachedUsageUtilization | try .accountUuid catch null) as $saved
      | (if $saved == null or $saved == $id then .cachedUsageUtilization else null end) as $c
      | [($c | try .utilization.five_hour catch null | win),
         ($c | try .utilization.seven_day catch null | win),
         ($c | try (.fetchedAtMs | if type == "number" and . >= 0 and . <= now * 1000 then . / 1000 | floor else "" end) catch "")];
    def str: if type == "string" then gsub("[[:cntrl:]]"; " ") else "" end;
    split("\u0000") | to_entries[] | (.key + 1) as $n | .value | (fromjson? // null)
    | if type != "object" then [$n, "unreadable"]
      else (.oauthAccount | if type == "object" then . else {} end) as $a
      | ($a.accountUuid | str) as $id
      | if $id == "" then [$n, "out"]
        else [$n, "ok", $id,
          ([$a.emailAddress, $a.displayName, $a.organizationName] | map(str | select(. != "")) | first // ""),
          ($a.planDisplayName | str), usage($id)]
        end
      end | flatten | join("\t")'
  for r in ${(f)"$(builtin print -rN -- "$bodies[@]" | jq -Rrs $prog 2>/dev/null)"}; do
    f=("${(@ps:\t:)r}")
    name=$names[f[1]]
    [[ -n $name && $claude[$name] != ok$'\t'* ]] || continue
    [[ $f[2] != out ]] && claude[$name]=${r#*$'\t'}
  done
  return 0
}

# Write the file project of the picker in the folder $1, because each key runs later in
# another process. A line has a folder and the accounts of its project that can start. A line
# with no folder is for the whole picker, from the launcher. With the folders of a tree as
# more arguments, ask the launcher for theirs, which starts Git only if there is a setting.
_workbench_project() {
  emulate -L zsh
  local file=$WORKBENCH_ROOT/project-accounts.json
  if (( $# == 1 )); then
    print -r -- $'\t'"${(pj:\t:)${(f)WORKBENCH_PROJECT_ACCOUNTS}}" > $1/project
  elif [[ -e $file || -L $file ]]; then
    command "$WORKBENCH_BIN" --folder-accounts "${@[2,-1]}" > $1/project
  else : > $1/project; fi
}

# The ID in REPLY of the row of $rows with the lowest usage, of all rows or of the IDs in the
# arguments. Break ties in the launcher's order and prefer known usage.
_workbench_lowest() {
  emulate -L zsh
  local line id best
  local -i low=-1
  for line in $rows; do
    id=${line%%$'\t'*}
    [[ -n $id ]] && (( ! $# || ${@[(Ie)$id]} )) || continue
    : ${best:=$id}
    _workbench_used "$line"
    [[ -n $REPLY ]] && (( low < 0 || REPLY < low )) || continue
    low=$REPLY best=$id
  done
  REPLY=$best
}

# Preselect the account of the project, else the one with the lowest usage, also if the
# project has several. The first line of the file pick is for all folders without a line of
# their own. Replace the file atomically because previews read it too.
_workbench_pick() {
  emulate -L zsh
  local line REPLY best
  local -a rows=(${(f)"$(<$1/limits)"}) f own
  _workbench_lowest
  best=$REPLY
  for line in ${(f)"$(<$1/project)"}; do
    f=("${(@ps:\t:)line}")
    f=("$f[1]" ${f[2,-1]})
    (( $#f > 1 )) || continue
    _workbench_lowest "${f[@]:1}"
    [[ -n $REPLY ]] || continue
    if [[ -n $f[1] ]]; then own+=("$f[1]"$'\t'"$REPLY"); else best=$REPLY; fi
  done
  print -rl -- "$best" $own > $1/pick.$$ && command mv -f -- $1/pick.$$ $1/pick
}

# The account that Enter uses, in REPLY, for the picker in the folder $1 and its row: the kind
# $2, session owner $3 and folder $4. Tab overrides the suggested account, including after a
# late refresh. picker.rs makes the same choice, so change both.
_workbench_chosen() {
  emulate -L zsh
  if [[ -e $1/fixed ]]; then
    REPLY=$(<$1/fixed)
    [[ $2 == r ]] && _workbench_agent "$REPLY" && REPLY=$3
  elif [[ $2 == r ]]; then
    REPLY=$3
  else
    local -a picks=("${(@f)$(<$1/pick)}")
    local own folder=$4
    REPLY=$picks[1]
    # A session can run in a folder below its checkout.
    while [[ $folder == /?* && -z $own ]]; do
      own=${${(M)picks:#"$folder"$'\t'*}#*$'\t'}
      folder=${folder:h}
    done
    REPLY=${own:-$REPLY}
  fi
  return 0
}
