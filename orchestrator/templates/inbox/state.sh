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
      # Extracting narrows the permissions both users share.
      sudo setfacl -R -m "g:orch:rwX,u:$(id -un):rwX,m::rwX,d:g:orch:rwX,d:u:$(id -un):rwX" "$work"
    fi
    ;;
  *) echo "usage: state.sh save|restore <home> <work> <store>" >&2; exit 2 ;;
esac
