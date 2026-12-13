#!/bin/sh
# install-wish-lock-hooks.sh - install the local lock check in this repo.
#
# Installs a commit-msg hook that runs scripts/wish-lock-check.sh --staged on the
# staged changes. It has to be commit-msg (not pre-commit) because only commit-msg
# can read the commit message and honour a human's "wish-lock: approved".
#
# Safety rules, so it never breaks your setup:
#  - It only ever writes a hook that is missing or already ours.
#  - It never renames, wraps or overwrites someone else's commit-msg hook. If one
#    exists, it prints the one line to add to it yourself.
#  - If core.hooksPath points outside this repo (a shared or global hooks folder),
#    it does nothing and tells you. CI still enforces the check.

set -eu

top=$(git rev-parse --show-toplevel) || { echo "not inside a git repository" >&2; exit 1; }
cd "$top"
[ -f scripts/wish-lock-check.sh ] || { echo "scripts/wish-lock-check.sh not found in $top" >&2; exit 1; }
chmod +x scripts/wish-lock-check.sh 2>/dev/null || true

line='sh "$(git rev-parse --show-toplevel)/scripts/wish-lock-check.sh" --staged --msg-file "$1" || exit 1'

hooks=$(git rev-parse --path-format=absolute --git-path hooks 2>/dev/null || true)
if [ -z "$hooks" ]; then
  hooks=$(git rev-parse --git-path hooks); case "$hooks" in /*) ;; *) hooks="$top/$hooks" ;; esac
fi

# Shared hooks folder outside this repo: leave it alone.
phystop=$(cd "$top" && pwd -P)
mkdir -p "$hooks"
physhooks=$(cd "$hooks" && pwd -P)
case "$physhooks" in
  "$phystop"/*) ;;
  *)
    echo "core.hooksPath points outside this repo ($hooks), so I left it alone."
    echo "To enforce the lock locally, add this line to that folder's commit-msg hook:"
    echo "  $line"
    echo "CI (.github/workflows/wish-lock.yml) still checks every push and PR."
    exit 0 ;;
esac

hook="$hooks/commit-msg"
if [ -e "$hook" ] && ! grep -q '# wish-lock-check' "$hook"; then
  echo "A commit-msg hook already exists at $hook, so I did not touch it."
  echo "Add this line to it (after the shebang):"
  echo "  $line"
  exit 0
fi

cat > "$hook" <<HOOK
#!/bin/sh
# wish-lock-check
$line
HOOK
chmod +x "$hook"
echo "Installed $hook."
