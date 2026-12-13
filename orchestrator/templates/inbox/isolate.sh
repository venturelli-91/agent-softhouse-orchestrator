#!/usr/bin/env bash
# Creates the user that runs every piece of agent-written code, and proves it cannot reach the GitHub token. Any failure stops the job.
set -euo pipefail
sudo useradd --create-home --shell /bin/bash agent
sudo groupadd orch
sudo usermod -aG orch agent
sudo usermod -aG orch "$USER"
sudo apt-get install -y -qq acl bubblewrap >/dev/null
sudo sysctl -q -w kernel.apparmor_restrict_unprivileged_userns=0 2>/dev/null || true
sudo mkdir -p /srv/orch
sudo chown "$USER":orch /srv/orch
sudo chmod 2770 /srv/orch
sudo setfacl -R -m g:orch:rwX,u:"$USER":rwX -d -m g:orch:rwX,u:"$USER":rwX /srv/orch
chmod 700 "$HOME"
# Wraps each command the Claude CLI runs: same files, but without the CLI's token and unable to see the CLI's process, which holds it.
sudo tee /usr/local/bin/orch-shell >/dev/null <<'SH'
#!/bin/bash
unset CLAUDE_CODE_OAUTH_TOKEN # before bwrap starts: it stays visible as process 1 of the new namespace
exec bwrap --dev-bind / / --unshare-pid --proc /proc --die-with-parent -- bash -c "$1"
SH
sudo chmod 755 /usr/local/bin/orch-shell
# The runner image leaves its tool folders writable by everyone: a planted `node` or `gh` would run next to the token.
sudo find /opt /usr /etc -xdev ! -type l -perm -o+w -exec chmod o-w {} +
echo agent | sudo tee -a /etc/cron.deny /etc/at.deny >/dev/null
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
# From /: the agent user cannot enter the folder this script runs in. [p]: sudo puts this command line in the environment too.
seen=$(cd / && CLAUDE_CODE_OAUTH_TOKEN=probe sudo -n -u agent --preserve-env=CLAUDE_CODE_OAUTH_TOKEN -- \
  bash -c 'orch-shell "cat /proc/[0-9]*/environ | tr \"\\0\" \"\\n\" | grep -c OAUTH_TOKEN=[p]robe; echo works"' 2>&1 || true)
[ "$seen" = $'0\nworks' ] || fail "the commands of the dev see the Claude token, or do not run: $seen"
IFS=: read -ra folders <<< "$PATH"
for p in "${folders[@]}" /usr/share/git-core; do
  writable=$(as_agent find -L "$p" -maxdepth 1 -writable ! -type l -print -quit 2>/dev/null || true)
  [ -z "$writable" ] || fail "the agent user can change $writable"
  while [ "$p" != / ] && [ "$p" != . ]; do
    as_agent test -w "$p" && fail "the agent user can change $p"
    p=$(dirname "$p")
  done
done
writable=$(as_agent find "$(dirname "$(dirname "$(command -v node)")")" /usr/share/git-core -writable ! -type l -print -quit 2>/dev/null || true)
[ -z "$writable" ] || fail "the agent user can change $writable"
as_agent node --version >/dev/null || fail "the agent user cannot run node"
as_agent sh -c 'mkdir /srv/orch/probe && touch /srv/orch/probe/a' && rm -r /srv/orch/probe || fail "the two users cannot share /srv/orch"
echo "isolation ok"
