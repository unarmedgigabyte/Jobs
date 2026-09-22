#!/usr/bin/env bash
# .claude/statusline.sh — token budget display for Claude Code status line
# Uses node for JSON parsing (jq-free, works on Windows Git Bash).

input=$(cat)

read tokens_used tokens_left total < <(node -e "
  const d = JSON.parse(process.argv[1] || '{}');
  const cw = d.context_window || {};
  console.log(
    (cw.tokens_used      || 0) + ' ' +
    (cw.tokens_remaining || 0) + ' ' +
    (cw.context_window   || 0)
  );
" "$input" 2>/dev/null || echo "0 0 0")

# Percentage consumed
if [ "$total" -gt 0 ]; then
  pct=$(( tokens_used * 100 / total ))
else
  pct=0
fi

# 10-char progress bar
filled=$(( pct / 10 ))
empty=$(( 10 - filled ))
bar=""
for ((i=0; i<filled; i++)); do bar+="█"; done
for ((i=0; i<empty;  i++)); do bar+="░"; done

# Human-readable (k)
fmt() { echo $(( $1 / 1000 ))k; }
used_fmt=$(fmt $tokens_used)
left_fmt=$(fmt $tokens_left)
total_fmt=$(fmt $total)

# Colour: green < 50%, yellow < 80%, red >= 80%
if   [[ $pct -ge 80 ]]; then c=$'\033[31m'
elif [[ $pct -ge 50 ]]; then c=$'\033[33m'
else                         c=$'\033[32m'
fi
r=$'\033[0m'

printf "%s[%s] %d%%  %s/%s used · %s left%s\n" \
  "$c" "$bar" "$pct" "$used_fmt" "$total_fmt" "$left_fmt" "$r"
