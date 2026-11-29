#!/usr/bin/env bash
# Render the fixed, self-contained trusted document to stdout.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"
awk '
  /^<!-- PANEL_(CSS|JS) -->$/ {
    file = ($0 == "<!-- PANEL_CSS -->" ? "panel.css" : "panel.js")
    if (++included[file] != 1) exit 1
    while ((result = getline line < file) > 0) print line
    if (result < 0) exit 1
    close(file)
    next
  }
  { print }
  END { if (included["panel.css"] != 1 || included["panel.js"] != 1) exit 1 }
' panel.html
