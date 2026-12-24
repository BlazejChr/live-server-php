#!/usr/bin/env bash
# Opens the page in a new Firefox with its own empty profile. GitHub's Linux machines have no
# desktop session, and there a Firefox that is already running refuses another address from
# VS Code ("Firefox is already running, but is not responding").
exec firefox --no-remote --profile "$(mktemp -d)" "$@"
