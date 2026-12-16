#!/usr/bin/env bash
# Creates the user that runs every piece of agent-written code, and proves it cannot reach the GitHub token. Any failure stops the job.
# Runs again on every job: a machine of your own keeps the user and the group from the last one.
set -euo pipefail
# A machine of your own also keeps what the agent user left: its processes, its home and its files in /tmp. Start it bare.
if id agent >/dev/null 2>&1; then
  sudo pkill -KILL -u agent || true
  sudo rm -rf /home/agent
  sudo find /tmp /var/tmp /dev/shm -xdev -user agent -delete 2>/dev/null || true
  sudo mkdir -m 700 /home/agent && sudo chown agent:agent /home/agent
fi
id agent >/dev/null 2>&1 || sudo useradd --create-home --shell /bin/bash agent
getent group orch >/dev/null || sudo groupadd orch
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
# The Claude CLI starts a shell and git of its own, outside the wrapper and with its token. What they read at start belongs to root and is
# empty; the sticky bit lets the agent user create files in its home but not replace these.
startup=(.bashrc .bash_profile .bash_login .profile .bash_logout .zshenv .zprofile .zshrc .zlogin .gitconfig .config/git/config)
sudo mkdir -p /home/agent/.config/git
for f in "${startup[@]}"; do sudo tee "/home/agent/$f" </dev/null >/dev/null; done
sudo chown root:root /home/agent/.config/git "${startup[@]/#//home/agent/}"
sudo chmod 644 "${startup[@]/#//home/agent/}"
sudo chmod 755 /home/agent/.config/git
sudo chown root:agent /home/agent /home/agent/.config
sudo setfacl -b /home/agent /home/agent/.config /home/agent/.config/git "${startup[@]/#//home/agent/}" # the image sets ACLs, which win over chmod
sudo chmod 1770 /home/agent /home/agent/.config
# The runner image leaves its tool folders writable by everyone: a planted `node` or `gh` would run next to the token.
sudo find /opt /usr /etc -xdev ! -type l -perm -o+w -exec chmod o-w {} +
for f in /etc/cron.deny /etc/at.deny; do sudo grep -qx agent "$f" 2>/dev/null || echo agent | sudo tee -a "$f" >/dev/null; done
git config --global --add safe.directory '*'

as_agent() { sudo -n -u agent -- "$@"; }
fail() { echo "ISOLATION FAILED: $1" >&2; exit 1; }

as_agent sudo -n true 2>/dev/null && fail "the agent user has sudo"
# WSL: Windows programs run as the Windows user, and the Windows drives hold that user's files (18-autonomous-setup.md).
compgen -G "/proc/sys/fs/binfmt_misc/WSLInterop*" >/dev/null && fail "WSL runs Windows programs: set [interop] enabled=false in /etc/wsl.conf"
# Any drive, not only C:, by the mount (a drive letter in its source or path, or drvfs) and by what the agent user can read.
# WSL's own driver mounts (/usr/lib/wsl) name neither.
findmnt -rn -t 9p,drvfs,v9fs,virtiofs -o SOURCE,OPTIONS | grep -qE '^[A-Za-z]:|path=[A-Za-z]:|aname=drvfs' &&
  fail "a Windows drive is mounted: set [automount] enabled=false in /etc/wsl.conf"
# /mnt/wsl and /mnt/wslg are WSL's own (shared mounts, the GUI sockets), not Windows files.
for m in /mnt/*/; do [ -d "$m" ] && [[ "$m" != /mnt/wsl/ && "$m" != /mnt/wslg/ ]] && as_agent ls "$m" >/dev/null 2>&1 && [ -n "$(as_agent ls -A "$m" 2>/dev/null)" ] && fail "the agent user reads $m"; done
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
for f in "${startup[@]}"; do
  (cd / && as_agent env HOME=/home/agent orch-shell "cd; echo planted > $f; rm -f $f; mv $f moved; mv $(dirname "$f") moved; echo planted > $f") >/dev/null 2>&1 || true
  [ "$(sudo stat -c '%U %s' "/home/agent/$f" 2>/dev/null)" = "root 0" ] || fail "the agent user can plant ~/$f"
done
home=$(cd / && as_agent mkdir -p /home/agent/.cache/probe /home/agent/.config/probe 2>&1) || fail "the agent user cannot use its own home: $home $(sudo ls -la /home/agent /home/agent/.config)"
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
as_agent env "PATH=$PATH" node --version >/dev/null || fail "the agent user cannot run node"
as_agent sh -c 'mkdir /srv/orch/probe && touch /srv/orch/probe/a' && rm -r /srv/orch/probe || fail "the two users cannot share /srv/orch"
echo "isolation ok"
