#!/bin/sh
# The locked proof for the startup wish. Prints one line; exits non-zero on any failure.
exec node "$(dirname "$0")/proof.ts" "$@"
