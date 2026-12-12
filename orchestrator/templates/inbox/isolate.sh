#!/usr/bin/env bash
# Creates the user that runs every piece of agent-written code, and proves it cannot reach the GitHub token. Any failure stops the job.
set -euo pipefail
sudo useradd --create-home --shell /bin/bash agent
sudo groupadd orch
sudo usermod -aG orch agent
sudo usermod -aG orch "$USER"
sudo apt-get install -y -qq acl >/dev/null
sudo mkdir -p /srv/orch
sudo chown "$USER":orch /srv/orch
sudo chmod 2770 /srv/orch
sudo setfacl -R -m g:orch:rwX,u:"$USER":rwX -d -m g:orch:rwX,u:"$USER":rwX /srv/orch
chmod 700 "$HOME"
git config --global --add safe.directory '*'

as_agent() { sudo -n -u agent -- "$@"; }
fail() { echo "ISOLATION FAILED: $1" >&2; exit 1; }

as_agent sudo -n true 2>/dev/null && fail "the agent user has sudo"
as_agent docker ps >/dev/null 2>&1 && fail "the agent user reaches docker"
export ORCH_PROBE_SECRET="probe-$RANDOM$RANDOM"
sleep 60 &
victim=$!
seen=no # the variable shows up only once the child has started
for _ in $(seq 50); do
  tr '\0' '\n' < "/proc/$victim/environ" | grep -q ORCH_PROBE_SECRET && { seen=yes; break; }
  sleep 0.1
done
[ "$seen" = yes ] || fail "the probe is broken: the owner cannot see its own variable"
as_agent cat "/proc/$victim/environ" >/dev/null 2>&1 && fail "the agent user reads another process's environment"
as_agent ls "$HOME" >/dev/null 2>&1 && fail "the agent user reads the runner's home"
as_agent env | grep -q ORCH_PROBE_SECRET && fail "the environment leaks through sudo"
[ -n "${GITHUB_ENV:-}" ] && as_agent test -w "$GITHUB_ENV" && fail "the agent user writes to later steps"
kill "$victim"
as_agent node --version >/dev/null || fail "the agent user cannot run node"
as_agent sh -c 'mkdir /srv/orch/probe && touch /srv/orch/probe/a' && rm -r /srv/orch/probe || fail "the two users cannot share /srv/orch"
echo "isolation ok"
