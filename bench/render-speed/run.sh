#!/bin/sh
# The render-speed wish's locked proof. Prints one summary line; exits non-zero on any failure.
#   sh bench/render-speed/run.sh                   check the working tree against baseline.json
#   sh bench/render-speed/run.sh --make-baseline   (once, on the unmodified code) write baseline.json
cd "$(dirname "$0")/../.." || exit 2
exec node bench/render-speed/run.ts "$@"
