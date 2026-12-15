#!/usr/bin/env bash
# Carries the state from one run to the next: state.sh save|restore <ORCH_HOME> <ORCH_WORK> <folder with the archives>
# The checkouts travel without node_modules: the graph rebuilds it from the lockfile before every verification.
set -euo pipefail
mode=$1 home=$2 work=$3 store=$4
mkdir -p "$home" "$store"
case "$mode" in
  save)
    sudo -n pkill -KILL -u agent || true
    tar -czf "$store/home.tgz" -C "$home" .
    if [ -d "$work" ]; then sudo tar -czf - --exclude=node_modules --exclude=.next -C "$work" . > "$store/work.tgz"; fi
    ;;
  restore)
    tar -xzf "$store/home.tgz" -C "$home"
    if [ -f "$store/work.tgz" ]; then
      mkdir -p "$work"
      chmod 2770 "$work"
      # As the agent user: the archive holds files agents wrote, and must not be able to put one anywhere else.
      sudo -n -u agent tar -xzf - --no-overwrite-dir -C "$work" < "$store/work.tgz"
      # Extracting narrows the permissions both users share. Files and folders apart: on a file, `X` in one call made every file
      # executable, which a linter then reports. A file stays executable only when its owner can run it. The mask is set, not
      # recalculated: the group entry a file inherits from its folder is rwx, and a recalculated mask would bring the x back.
      me=$(id -un)
      sudo find "$work" -type d -exec setfacl -m "g:orch:rwx,u:$me:rwx,d:g:orch:rwx,d:u:$me:rwx" {} +
      sudo find "$work" -type f -perm -u+x -exec setfacl -m "g:orch:rwx,u:$me:rwx,m::rwx" {} +
      sudo find "$work" -type f ! -perm -u+x -exec setfacl -m "g:orch:rw,u:$me:rw,m::rw" {} +
    fi
    ;;
  *) echo "usage: state.sh save|restore <home> <work> <store>" >&2; exit 2 ;;
esac
