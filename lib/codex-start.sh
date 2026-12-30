#!/bin/sh
# codex-start.sh <file> <command> [argument…]: run the command with the text in the file as its last argument.
# tmux refuses a command of more than about 16 KB (all arguments together), so the text a Codex session is started with goes
# past it in a private file (lib/codexstart.ts). The file is removed once it has been read; without the text nothing is started.
# The "x" keeps the line ends at the end of the text, which $(…) would drop. The text is data all the way: nothing in it is interpreted.
file=$1; shift
text=$(cat "$file" && printf x) || exit 1
rm -f "$file"
exec "$@" "${text%x}"
