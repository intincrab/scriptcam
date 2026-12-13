#!/bin/sh
# Locked proof for the walkthrough-size wish. Prints one line and exits non-zero on any failure.
#   sh bench/walkthrough-size/run.sh          size + equivalence + test/walkthrough.test.ts
#   sh bench/walkthrough-size/run.sh --full   ... and the whole npm test
cd "$(dirname "$0")/../.." || exit 1
line=$(node bench/walkthrough-size/proof.ts) ; proof=$?
if node --test test/walkthrough.test.ts >/tmp/wish-walkthrough-size-test.log 2>&1; then tests=PASS; else tests=FAIL; fi
if [ "$1" = "--full" ]; then
  if npm test >/tmp/wish-walkthrough-size-npm.log 2>&1; then tests="$tests npm=PASS"; else tests="$tests npm=FAIL"; fi
fi
echo "$line tests=$tests"
[ $proof -eq 0 ] && case "$tests" in *FAIL*) exit 1 ;; esac && exit 0
exit 1
