# The project folders: the checkouts, their Git state, the list of repos and the pins.

# Keep the picker and Spaces on the same tree even with no accounts.
_workbench_projects() {
  src=${WORKBENCH_PROJECTS:-$WORKBENCH_ROOT/projects}
  [[ ! -L $src ]] || return 0
  local owner repo key
  if [[ $1 == pins ]]; then
    # Spaces refreshes often. Visit only the validated owner/repo keys.
    shift
    for key; do
      [[ $key != .* && $key != */.* && ! -L $src/${key:h} && ! -L $src/$key ]] || continue
      dirs+=("$src/$key"/*(N/n))
    done
    return 0
  fi
  for owner in "$src"/*(N/); do
    for repo in "$owner"/*(N/); do
      dirs+=("$repo"/*(N/n))
      [[ $1 == 1 && $#dirs -gt 0 ]] && return 0
    done
  done
}

# Bound each Git pass to 16 checkouts. Read status in blocks, since a dirty
# checkout can fill its pipe. Only its summary has to wait for the other scans.
_workbench_git_scan() {
  local query=$1 d
  shift
  local -a fds args st ab note
  local -i i fd n=0
  for (( i = 1; i <= $#; i++ )); do
    while (( n < $# && n < i + 15 )); do
      d=${@[++n]}
      case $query in
        status) args=(status --porcelain=v2 --branch) ;;
        base) args=(symbolic-ref -q --short refs/remotes/origin/HEAD) ;;
        compare) args=(rev-list --left-right --count "$base[${d:h}]...HEAD") ;;
      esac
      # A status refresh must not take index.lock from a concurrent commit.
      exec {fd}< <(git --no-optional-locks -C "$d" "${args[@]}" 2>/dev/null)
      fds[n]=$fd
    done
    d=${@[i]}
    fd=$fds[i]
    case $query in
      status)
        st=(${(f)"$(</dev/fd/$fd)"})
        ab=(${=${${(M)st:#\# branch.ab *}#\# branch.ab }})
        note=(${${st:#\#*}:+±${#${st:#\#*}}})
        (( ${ab[1]#+} )) && note+=("↑${ab[1]#+}")
        (( ${ab[2]#-} )) && note+=("↓${ab[2]#-}")
        notes[$d]="$note"
        heads[$d]=${${(M)st:#\# branch.head *}#\# branch.head }
        if (( details )) && [[ -n $heads[$d] ]]; then
          : ${repos[${d:h}]:=$d}
          upstream[$d]=${${(M)st:#\# branch.upstream *}#\# branch.upstream }
          (( $#ab )) && tracked[$d]=1
        fi ;;
      base) base[${d:h}]=$(</dev/fd/$fd) ;;
      compare) counts[$d]=$(</dev/fd/$fd) ;;
    esac
    exec {fd}<&-
  done
}

# This process owns all checkout pipes. Only its one output pipe reaches workbench.
_workbench_git() {
  local -a info=(${=1}) branches lr note
  shift
  local -i details=$(( ${info[(Ie)base]} + ${info[(Ie)merged]} ))
  local -A heads notes repos base upstream tracked counts
  local d k s up
  _workbench_git_scan status "$@"
  if (( details )); then
    # All worktrees of a repo share origin/HEAD. Query one live checkout.
    _workbench_git_scan base "${(@v)repos}"
    for d; do
      k=${d:h}
      [[ -n $heads[$d] && -n $base[$k] && $heads[$d] != ${base[$k]#*/} ]] && branches+=("$d")
    done
    _workbench_git_scan compare "${branches[@]}"
    for d in $branches; do
      k=${d:h}
      # lr: the commits behind, then ahead of, the default branch.
      lr=(${=counts[$d]})
      note=()
      if (( ${info[(Ie)base]} )); then
        s=
        (( lr[2] )) && s+=" +$lr[2]"
        (( lr[1] )) && s+=" -$lr[1]"
        [[ -n $s ]] && note+=("${base[$k]#*/}$s")
      fi
      # A new branch may track the default branch without ever being pushed.
      up=$upstream[$d]
      if (( ${info[(Ie)merged]} )) && [[ -n $up && $up != $base[$k] ]]; then
        if (( $#lr == 2 && ! lr[2] && lr[1] )); then note+=(merged)
        elif [[ -z $tracked[$d] ]]; then note+=(gone)
        fi
      fi
      (( $#note )) && notes[$d]+="${notes[$d]:+ }$note"
    done
  fi
  for d; printf '%s\t%s\n' "$heads[$d]" "$notes[$d]"
}

# workbench --list repos: each repo of the active project tree,
# the pinned ones first in the order of _workbench_pins, one line each with
# tab-separated fields: <owner>/<repo>, its name, the folder to open, which is
# its primary clone or else its first checkout, and 1 when it is pinned, else 0.
_workbench_list_repos() {
  emulate -L zsh
  local src k d REPLY
  local -a dirs reply
  local -A paths pinned
  _workbench_pins || { print -u2 "workbench: cannot read $REPLY"; return 1; }
  _workbench_projects "$1" "${reply[@]}"
  # The popup needs only one path per repo. Prefer its primary clone,
  # otherwise keep the first checkout in natural order.
  for d in $dirs; do
    [[ $d != *[[:cntrl:]]* ]] || continue
    k=${${d#$src/}:h}
    [[ -z $paths[$k] || -d $d/.git ]] && paths[$k]=$d
  done
  for k in $reply; do
    [[ -n $paths[$k] ]] || continue
    pinned[$k]=1
    print -r -- "$k"$'\t'"${k:t}"$'\t'"$paths[$k]"$'\t'1
  done
  for k in ${(onk)paths}; do
    [[ -z $pinned[$k] ]] && print -r -- "$k"$'\t'"${k:t}"$'\t'"$paths[$k]"$'\t'0
  done
  return 0
}

# Read the pinned repos into reply, in display order. For a change, lock a
# sibling file before reading. The pins file itself is replaced on each write.
_workbench_pins() {
  reply=()
  REPLY=$WORKBENCH_ROOT/pins
  [[ ! -L $WORKBENCH_ROOT ]] && _workbench_private_file "$REPLY" && _workbench_private_file "$REPLY.lock" || return 1
  if [[ $1 == lock ]]; then
    mkdir -p -- ${REPLY:h} && : >> $REPLY.lock || return 1
    zmodload zsh/system && zsystem flock -t 2 -i .01 $REPLY.lock || return 1
  fi
  [[ -e $REPLY || -L $REPLY ]] || return 0
  [[ -f $REPLY && -r $REPLY ]] || return 1
  local key
  for key in ${(uf)"$(<$REPLY)"}; do
    _workbench_pin_key "$key" && reply+=("$key")
  done
  return 0
}

_workbench_pin_key() {
  [[ $1 =~ '^[^/[:space:][:cntrl:]]+/[^/[:space:][:cntrl:]]+$' &&
     $1 != (.|..)/* && $1 != */(.|..) ]]
}

# Herdr sets an explicit state. Ctrl-S toggles the current state.
_workbench_change_pin() {
  local REPLY tmp
  [[ $# == 2 ]] && _workbench_pin_key "$2" || { print -u2 'workbench: expected owner/repo'; return 1; }
  _workbench_pins lock || return 1
  local -i at=${reply[(Ie)$2]}
  if (( at )); then
    [[ $1 == pin ]] && return 0
    reply[at]=()
  else
    [[ $1 == unpin ]] && return 0
    reply+=("$2")
  fi
  tmp=$(mktemp "$REPLY.XXXXXX") || return 1
  print -rC1 -- $reply > $tmp && command mv -f -- $tmp $REPLY || {
    command rm -f -- $tmp
    return 1
  }
}
