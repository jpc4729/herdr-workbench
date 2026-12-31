# The sessions: live and saved ones, their rows in the picker and --list, and the
# copy of a Claude session to another account.

# Parse each sessions/<pid>.json independently. A half-written record must not
# hide other running sessions. Managed session IDs are local to their owner.
_workbench_running() {
  local prefix=$1 r
  local -a bodies
  shift
  for r; do bodies+=("$(<$r)"); done 2>/dev/null
  (( $#bodies )) || return 0
  for r in ${(f)"$(print -rN -- $bodies | jq -Rsr 'split("\u0000")[] | (fromjson | "\(.pid) \(.sessionId)")?' 2>/dev/null)"}; do
    [[ ${r%% *} == <1-> ]] && kill -0 ${r%% *} 2>/dev/null && running+=("$prefix${r#* }")
  done
}

# Records for workbench, after the folder, layout and extra branch data: kind,
# target, empty display text, folder, account, then the fields that _workbench_trow
# lists, which _workbench_view makes into the table. Kind c is a
# checkout with its changed files and commits ahead and behind, the one with
# the latest session first; s is a session open in herdr, the ones that
# wait for you first; r, x and a are recent Claude, Codex and agy
# sessions, in a muted color, so that they do not compete with them;
# p, only in the tree layout, is a repo folder. The target is the checkout, the
# herdr pane, the transcript, the Codex thread ID, the agy ID or the repo folder.
# _workbench_tree gives the tree order. The layout here, for workbench --here, takes any
# folder as src and itself as the one checkout, and lists only the r, x and a
# rows of sessions in that folder.
# workbench --list sessions: the saved sessions that workbench --here lists for the current
# folder, newest first, one line each with tab-separated fields: kind (r, x or
# a), target, tool (claude, codex or agy), the profile that owns it as workbench --list
# profiles names it, age, folder and title.
# Transcripts are an internal format: read only the folder, entrypoint, titles
# and prompts, so a format change hides a row or a title but breaks no resume.
_workbench_rows() {
  emulate -L zsh
  # Control characters in a path could split a snapshot field or an open row ID.
  set -- "$1" "$2" "$3" "${(@)${@[4,-1]}:#*[[:cntrl:]]*}"
  (( $# > 3 )) || return 0
  local -i fd gitfd=0
  local -a readers homes
  local kind id
  {
    # The bounded queries overlap the independent Claude and Git scans.
    # The readers of here keep only the sessions of the folder itself, which
    # need not be a Git checkout, before their limit of 30.
    local -a exact
    [[ $2 == (here|sessions) ]] && exact=(--exact)
    for id in ${(f)WORKBENCH_ACCOUNTS}; do
      case $id in
        claude-*) homes+=("$_workbench_config[$id]"); continue ;;
        codex-*) kind=x ;;
        agy-*) kind=a ;;
        *) continue ;;
      esac
      exec {fd}< <(command "$WORKBENCH_BIN" --account-helper "$id" sessions $exact "${@[4,-1]}")
      readers+=($kind $fd "$id")
    done
    if [[ $2 == (tree|flat) ]]; then
      exec {gitfd}< <(_workbench_git "$3" "${@[4,-1]}")
    fi
    _workbench_snapshot "$@"
  } always {
    (( gitfd )) && exec {gitfd}<&-
    for kind fd id in "${readers[@]}"; do exec {fd}<&-; done
  }
}

# The desktop window owns the tabs. Only hc knows each terminal's current
# folder. Join by terminal address to exclude remote and detached sessions.
# Herdr Core (hc, the desktop window) sets HC_TERMINAL_ID. The herdr terminal
# program sets HERDR_ENV. With both, herdr runs inside the window and wins.
_workbench_live() {
  local desktop
  if [[ -n ${HC_TERMINAL_ID-} && -z ${HERDR_ENV-} ]]; then
    (( ${+commands[hc]} && ${+commands[herdr-app]} )) || return 0
    desktop=1
  elif (( ! ${+commands[herdr]} )); then return 0; fi
  {
    if [[ -n $desktop ]]; then hc ls --json && herdr-app ls
    else herdr agent list; fi
  } 2>/dev/null | jq -sr --arg src "$1/" --arg self "${HC_TERMINAL_ID-}" '
    def desktop:
      INDEX(.[0].terminals[]? | select(.state == "live"); .address) as $live
      | .[1].spaces[]? | select(.machine == null) | .tabs[]? as $tab
      | $tab.terminals[]? | .terminal as $id | $live[$id] as $t
      | select($t and $id != $self and ($id | test("^t[a-z0-9]+$")))
      | select(.app or .status or $t.status)
      | {pane_id: $id, cwd: $t.cwd, agent_status: (.status // $t.status),
         terminal_title_stripped: (.name // $tab.name // $id), agent: (.app // $t.agent)};
    [(if length == 2 then desktop else .[0].result.agents[]? end)
      | select((.cwd // "") | startswith($src) and (test("[[:cntrl:]]") | not))]
    | sort_by({blocked: 0, done: 1, working: 2, idle: 3}[.agent_status // ""] // 4)
    | .[] | [.pane_id, (.cwd | ltrimstr($src)), .agent_status, .terminal_title_stripped,
        ({claude:"Claude", "claude-code":"Claude", codex:"Codex", agy:"Agy", antigravity:"Agy"}[.agent // ""] // "")]
      | map((. // "") | gsub("[[:cntrl:]]"; " ")) | join("\t")'
}

_workbench_snapshot() {
  # Slice Claude titles by character even in a shell with the C locale.
  local LC_ALL=C.UTF-8
  zmodload -F zsh/stat b:zstat
  zmodload zsh/datetime
  local src=$1 layout=$2 r d t k title field acct age tool kind saved head note
  local output=$layout
  [[ $layout == sessions ]] && layout=here
  local -i i fd
  shift 3
  local -A folder entry custom ai asked worker checkouts used rank heads notes dot brand
  local -a sessions files picked recent running kids f g mtime parts order
  _workbench_dots
  if [[ $layout != here ]] && (( ${+commands[jq]} )); then
    sessions=(${(f)"$(_workbench_live "$src")"})
  fi
  # The 30 latest sessions over all config homes that do not run, as the /resume
  # picker lists them: no claude -p or SDK session, none without a prompt. The
  # title is your last name for it, else its last AI title, else its last prompt.
  # Batch the headers to stay below the argument limit even with long paths.
  # awk keeps only the match of each file and key that the loop uses, as a zsh
  # loop over thousands of matches is slower than the rg. Claude Code names the
  # folder of a project for its path with - for each character outside a-z, A-Z
  # and 0-9, where [:alnum:] would keep a letter such as é.
  local projects=${src//[^a-zA-Z0-9]/-}-'*'
  local -i scopes=1
  local -A pending candidates shown
  if [[ $layout == here ]]; then
    # The project slug can collide. Match each header against the exact paths
    # and count candidates and titles separately for each requested folder.
    for d; do
      checkouts[$d]=${d//[^a-zA-Z0-9]/-}
      (( ++pending[$checkouts[$d]] ))
    done
    projects="(${(kj:|:)pending})"
    scopes=$#checkouts
  fi
  local prefix
  for d in $homes; do
    [[ ! -L $d ]] || continue
    if [[ ! -L $d/sessions ]] && (( ${+commands[jq]} )); then
      _workbench_running "$d/" "$d"/sessions/*.json(N.l1)
    fi
    [[ ! -L $d/projects ]] || continue
    for t in "$d"/projects/${~projects}(N/); do files+=("$t"/*.jsonl(N.l1)); done
  done
  # A glob sorts only its own files, so sort again across multiple homes.
  for t in $files; do
    zstat -A mtime +mtime -- $t 2>/dev/null || continue
    parts+=("$mtime[1] $t")
  done
  files=(${(u)${${(On)parts}#* }})
  (( $#files && ${+commands[rg]} && ${+commands[jq]} )) || files=()
  local -a matches=(-o --with-filename --no-line-number --field-match-separator $'\t') escaped batch
  local json_string='"(\\.|[^"\\])*"'
  local -i candidate_limit=60 session_limit=30 batch_size=128
  [[ $layout == here ]] && batch_size=$candidate_limit
  for (( i = 1; i <= $#files; i += batch_size )); do
    if (( scopes > 1 )); then
      # Skip full projects while looking for a less active folder.
      batch=()
      for t in $files[i,i+batch_size-1]; do
        (( pending[${t:h:t}] )) && batch+=($t)
      done
      (( $#batch )) || continue
    else
      batch=($files[i,i+batch_size-1])
    fi
    escaped=()
    for r in ${(f)"$(rg -m3 $matches '"(cwd|entrypoint)":'$json_string $batch |
      awk -F '\t' '{ k = $1 FS substr($2, 2, 3) } !(k in seen) { seen[k]; print }')"}; do
      t=${r%%$'\t'*}
      r=${r#*$'\t'}
      case $r in
        \"cwd*\\*) escaped+=("$t"$'\t'"${r#*:}") ;;
        \"cwd*) : ${folder[$t]:=${${r#*\":\"}%\"}} ;;
        *) : ${entry[$t]:=${${r#*\":\"}%\"}} ;;
      esac
    done
    # Decode escaped paths before filtering. Control characters would split a row.
    if (( $#escaped )); then
      for r in ${(f)"$(print -rl -- $escaped | jq -Rr '
        split("\t") as [$file, $cwd] | $cwd | fromjson? |
        select(test("[[:cntrl:]]") | not) | "\($file)\t\(.)"')"}; do
        folder[${r%%$'\t'*}]=${r#*$'\t'}
      done
    fi
    for t in $batch; do
      (( $#picked < candidate_limit * scopes )) || break
      prefix=${t:h:h:h}/
      (( ${running[(Ie)$prefix${t:t:r}]} )) && continue
      d=$folder[$t]
      [[ $entry[$t] != sdk* && -n $d ]] || continue
      if [[ $layout == here ]]; then
        [[ $checkouts[$d] == "${t:h:t}" ]] && (( ${candidates[$d]:-0} < candidate_limit )) || continue
      else
        [[ $d == "$src"/* ]] || continue
      fi
      [[ -d $d ]] || continue
      if [[ $layout == here ]]; then
        # Expand the value before arithmetic. A folder may contain a literal ].
        candidates[$d]=$(( ${candidates[$d]:-0} + 1 ))
        (( ${candidates[$d]} == candidate_limit )) && (( --pending[${t:h:t}] ))
      fi
      picked+=($t)
    done
    # Only layouts that rank checkouts need headers past the candidate limit.
    [[ $layout == here ]] && (( $#picked == candidate_limit * scopes )) && break
  done
  if [[ $layout != here ]]; then
    # The transcripts already descend by mtime, so stat only the newest
    # transcript of each repo and checkout, whether or not it can resume.
    for d; checkouts[$d]=1
    for t in $files; do
      [[ $folder[$t] == $src/* ]] || continue
      parts=(${(s:/:)${folder[$t]#$src/}})
      k=$src/${(j:/:)parts[1,2]}
      d=$src/${(j:/:)parts[1,3]}
      [[ -n $checkouts[$d] ]] || d=
      [[ -n $used[$k] && ( -z $d || -n $used[$d] ) ]] && continue
      zstat -A mtime +mtime -- $t 2>/dev/null || continue
      [[ -n $d ]] && : ${used[$d]:=$mtime[1]}
      : ${used[$k]:=$mtime[1]}
    done
  fi
  # Titles can be anywhere in a large transcript. Read the first 30, then
  # small batches only if a file vanished or lacked a title and prompt.
  local -i need
  while (( $#picked && $#recent < session_limit * scopes )); do
    need=$(( session_limit * scopes - $#recent ))
    (( need > session_limit )) && need=$session_limit
    (( need < 8 )) && need=8
    (( need > $#picked )) && need=$#picked
    batch=()
    for t in $picked[1,need]; do
      (( scopes == 1 || ${shown[$folder[$t]]:-0} < session_limit )) && batch+=($t)
    done
    shift $need picked
    (( $#batch )) || continue
    # Decode only the last value of each field. Keep each title in one TSV cell.
    rg $matches '"(customTitle|aiTitle|lastPrompt)":'$json_string $batch |
      awk -F '\t' '{ last[$1 FS substr($2, 2, 3)] = $0 } END { for (k in last) print last[k] }' |
      jq -Rr 'split("\t") as [$file, $pair] | "{\($pair)}" | fromjson? | to_entries[] |
        [$file, .key, (.value[:100] | gsub("[[:cntrl:]]"; " "))] | join("\t")' |
      while IFS=$'\t' read -r t field title; do
        case $field in
          customTitle) custom[$t]=$title ;;
          aiTitle) ai[$t]=$title ;;
          lastPrompt) asked[$t]=$title ;;
        esac
      done
    # A coordinator can quote the task in a later turn. Only match the
    # first user message and require the report and coordinator fields.
    for t in ${(f)"$(rg -m1 $matches '"type":"user"|Brief: .+?\. Report: .+?\. Coordinator: t[a-z0-9]+\. Mode: (quiet|send)\.' $batch |
      awk -F '\t' '$2 ~ /^"/ { user[$1] } $2 ~ /^B/ { task[$1] } END { for (t in task) if (t in user) print t }')"}; do
      worker[$t]=1
    done
    for t in $batch; do
      (( $#recent < session_limit * scopes )) || break
      (( scopes == 1 || ${shown[$folder[$t]]:-0} < session_limit )) || continue
      title=${custom[$t]:-${ai[$t]:-$asked[$t]}}
      [[ -n $title ]] || continue
      [[ -n $worker[$t] ]] && title="worker: $title"
      acct=$_workbench_owner[${t:h:h:h}]
      zstat -A mtime +mtime -- $t 2>/dev/null || continue
      (( scopes > 1 )) && shown[$folder[$t]]=$(( ${shown[$folder[$t]]:-0} + 1 ))
      recent+=("$mtime[1] r"$'\t'"$t"$'\t'"$folder[$t]"$'\t'"$acct"$'\t'"$title")
    done
  done
  if (( gitfd )); then
    for d; do
      IFS=$'\t' read -ru $gitfd head note
      heads[$d]=$head
      notes[$d]=$note
    done
  fi

  for kind fd acct in "${readers[@]}"; do
    # Read the whole pipe without asking zsh's read -d to change the
    # terminal mode from fzf's background discovery process.
    saved=$(</dev/fd/$fd)
    i=0
    for r in ${(f)saved}; do
      f=("${(@ps:\t:)r}")
      if [[ $layout != here ]]; then
        parts=(${(s:/:)${f[2]#$src/}})
        k=$src/${(j:/:)parts[1,2]}
        d=$src/${(j:/:)parts[1,3]}
        [[ $kind == a && -z $heads[$d] ]] && continue
        # Exact readers already limit each folder separately.
        (( ++i <= session_limit )) || break
      fi
      recent+=("$f[3] $kind"$'\t'"$f[1]"$'\t'"$f[2]"$'\t'"$acct"$'\t'"$f[4]")
      [[ $layout == here ]] && continue
      if [[ -n $checkouts[$d] ]] && (( ! ${+used[$d]} || f[3] > used[$d] )); then
        used[$d]=$f[3]
      fi
      (( ! ${+used[$k]} || f[3] > used[$k] )) && used[$k]=$f[3]
    done
  done
  if [[ $layout != here ]]; then
    # Rank distinct timestamps, so the path breaks ties and waiting repos can
    # still take rank 0.
    i=0
    for t in ${(On-u)${(v)used}}; rank[$t]=$(( ++i ))
    for d in ${(k)used}; used[$d]=$rank[$used[$d]]
    for d; order+=("${used[$d]:-999999} $d")
    set -- ${${(on)order}#* }
  fi
  # One row for each session: kind, target, status, path under
  # the project root, title, folder, account, age.
  for r in $sessions; do
    f=("${(@ps:\t:)r}")
    title=$f[4]
    [[ -n $f[5] ]] && title=$dot[$f[5]]$title
    g=(s "$f[1]" "$f[3]" "$f[2]" "$title" "$src/$f[2]" "")
    kids+=("${(pj:\t:)g}")
  done
  for r in ${(On)recent}; do
    f=("${(@ps:\t:)${r#* }}")
    case $f[1] in
      r) tool=Claude ;;
      x) tool=Codex ;;
      a) tool=Agy ;;
    esac
    (( age = EPOCHSECONDS - ${r%% *} ))
    if (( age < 3600 )); then age="$(( age / 60 ))m"
    elif (( age < 86400 )); then age="$(( age / 3600 ))h"
    else age="$(( age / 86400 ))d"; fi
    if [[ $output == sessions ]]; then
      printf '%s\t%s\t%s\t%s\t%s\t%s\t%s\n' "$f[1]" "$f[2]" "${(L)tool}" "$f[4]" "$age" "$f[3]" "$f[5]"
      continue
    fi
    # The path is empty for a session of here, which is in src itself.
    g=("$f[1]" "$f[2]" "resume" "${${f[3]#$src}#/}" "$dot[$tool]$f[5]" "$f[3]" "$f[4]" "$age")
    kids+=("${(pj:\t:)g}")
  done

  [[ $layout == tree ]] && { _workbench_tree "$@"; return; }
  # The flat layout: each checkout, then each session, none with parents. Here
  # has only the sessions.
  if [[ $layout != here ]]; then
    for d; printf '%s\t%s\t\t%s\t\t\t\t\t0\tr\t%s\t%s\t+ new\t\t%s\t\t\t%s\0' c "$d" "$d" \
      "${d:h:t}" "${heads[$d]:-${d:t}}" "$notes[$d]" "${d#$src/}"
  fi
  for r in $kids; _workbench_srow "" 0 "${(@ps:\t:)r}"
}

# The tree layout of the snapshot, after its checkouts. It reads src, kids,
# heads and notes and updates used in its caller. It writes records, and
# _workbench_view makes the table from them. Each repo comes in order: first the repos
# with a session that waits for you (blocked or done), then the one with the
# latest session, then by name; _workbench_view puts the pinned repos above them all.
# Under it, the sessions in its folder, then each checkout, the primary clone
# first, with the sessions in it. A repo with one
# checkout and no session of its own is one row. A checkout shows its branch,
# and ⚠ with the folder when the branch does not match the folder name. A repo
# opens to its checkouts and its own sessions, and a checkout to its sessions.
_workbench_tree() {
  emulate -L zsh
  local d k c r repo
  local -A names branches groups waits
  local -a repos order ds f parts
  # Group checkouts and sessions once, using the same NUL separator as the snapshot.
  for d; do
    k=${${d:h}#$src/}
    names[$d]=${heads[$d]:-${d:t}}
    [[ ${names[$d]//\//-} == ${d:t} ]] || names[$d]+=" ⚠ ${d:t}"
    if [[ -d $d/.git ]]; then branches[$k]=$d$'\0'$branches[$k]
    else branches[$k]+=$d$'\0'; fi
    repos+=($k)
  done
  for r in $kids; do
    f=("${(@ps:\t:)r}")
    parts=(${(s:/:)f[4]})
    repo=${(j:/:)parts[1,2]}
    k=${(j:/:)parts[1,3]}
    [[ -n $names[$src/$k] ]] || k=$repo
    groups[$k]+=$r$'\0'
    repos+=($repo)
    [[ $f[1] == s && $f[3] == (blocked|done) ]] || continue
    used[$src/$repo]=0
    for c in $k $repo; do
      [[ $waits[$c] == blocked ]] || waits[$c]=$f[3]
    done
  done
  for k in ${(u)repos}; order+=("${used[$src/$k]:-999999} $k")
  for k in ${${(on)order}#* }; do
    ds=(${(0)branches[$k]})
    if (( $#ds == 1 )) && [[ -z $groups[$k] ]]; then
      d=$ds[1]
      _workbench_trow c "$d" r "${k:t}" "$names[$d]" "$notes[$d]" "${d#$src/}" "${d#$src/}" 0 ""
      continue
    fi
    _workbench_trow p "$src/$k" r "${k:t}" "" "" "$k" "$k" 0 ""
    for d in $ds; _workbench_trow c "$d" b "$names[$d]" "" "$notes[$d]" "${d#$src/}" "${d#$src/}" 1 "$k"
  done
}

# The record of a repo or checkout row, then of the session rows of its group:
# $1 kind, $2 folder, $3 style (r repo, b branch), $4 name, $5 branch after a
# repo name, $6 note, $7 path, $8 id, which is also the group, $9 depth, $10 the
# ids of its parents, joined by |. It reads groups and waits from
# its callers. After the fields of _workbench_rows, with an empty display field, come
# the id, parents, 1 for a row with rows under it, depth, style, name, branch,
# status, a reserved field, note, age, account and path. The status of a repo or
# checkout is the most urgent session under it, which shows while it is closed.
_workbench_trow() {
  emulate -L zsh
  local r has w=$waits[$8]
  local -a rows=(${(0)groups[$8]})
  [[ $1 == p || $#rows -gt 0 ]] && has=1
  printf '%s\t%s\t\t%s\t\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t%s\t\t%s\t\t\t%s\0' "$1" "$2" "$2" \
    "$8" "${10}" "$has" "$9" "$3" "$4" "$5" "$w" "$6" "$7"
  for r in $rows; _workbench_srow "${10:+${10}|}$8" $(( $9 + 1 )) "${(@ps:\t:)r}"
}

# The record of a session row: $1 the ids of its parents, $2 its depth, then the
# fields of a session row of _workbench_rows.
_workbench_srow() {
  emulate -L zsh
  printf '%s\t%s\t\t%s\t%s\t\t%s\t\t%s\ts\t%s\t\t%s\t\t\t%s\t%s\t%s\0' "$3" "$4" "$8" "$9" \
    "$1" "$2" "$7" "$5" "${10}" "$9" "$6"
}

# Copies the session of the transcript $1 into the config home of the profile
# $2, so that claude --resume finds it there: the transcript to the same place
# under projects, and the folder of its subagents and tool results beside it.
# A transcript only grows. A copy there that is the start of $1 is replaced; one
# that starts with $1 is newer and stays. A copy that differs from $1 has turns
# of its own, so it stays and the resume stops.
_workbench_copy() {
  emulate -L zsh
  zmodload -F zsh/stat b:zstat
  local from=$1 to big small
  local -a a b
  local -i n
  local owner=$_workbench_owner[${from:h:h:h}] file dest=$_workbench_config[$2]
  local -a links running
  [[ $owner == claude-* && $2 == claude-* && -n $dest &&
     $from == "$_workbench_config[$owner]/projects/${from:h:t}/${from:t}" &&
     ${from:h:t} != .* && ${from:t} == [^.]*.jsonl && -f $from ]] || return 1
  # Lock the destination's existing marker across the conflict check and
  # both copies. The transcript itself may not exist yet.
  local marker=$WORKBENCH_ROOT/accounts/$2/.ready
  [[ -f $marker ]] && _workbench_private_file "$marker" || return 1
  zmodload zsh/system && zsystem flock -t 2 -i .01 "$marker" || {
    print -u2 "workbench: cannot lock $2 for the transfer"
    return 1
  }
  # Even an identical transcript would resume the destination's live session.
  [[ ! -L $dest/sessions && -n ${commands[jq]} ]] || return 1
  _workbench_running "" "$dest"/sessions/*.json(N.l1)
  if (( ${running[(Ie)${from:t:r}]} )); then
    print -u2 "workbench: this session is already running in $2"
    return 1
  fi
  to=$dest/projects/${from:h:t}/${from:t}
  for file in "$from" "$to"; do
    [[ ! -L ${file:h:h} && ! -L ${file:h} && ! -L ${file:r} ]] && _workbench_private_file "$file" || return 1
    # cp merges existing subagent folders. Reject nested redirects as well.
    links=("${file:r}"/**/*(ND@Y1) "${file:r}"/**/*(ND.l+1Y1))
    (( ! $#links )) || return 1
  done
  if [[ -e $to ]]; then
    zstat -A a +size -- $from || return 1
    zstat -A b +size -- $to || return 1
    if (( b[1] >= a[1] )); then n=$a[1] big=$to small=$from; else n=$b[1] big=$from small=$to; fi
    # head takes no count of 0, and an empty file is the start of any file.
    (( n == 0 )) || head -c $n -- $big | cmp -s - $small ||
      { print -u2 "workbench: $to differs from $from: resume it with the profile that owns it"; return 1; }
    (( b[1] >= a[1] )) && return 0
  fi
  # The folder goes first, so that a failed copy leaves no transcript that a
  # later run would take as complete.
  if [[ -d ${from:r} ]]; then command mkdir -p -- ${to:r} && command cp -Rp -- ${from:r}/. ${to:r}/ || return 1; fi
  command mkdir -p -- ${to:h} && command cp -p -- $from $to
}
