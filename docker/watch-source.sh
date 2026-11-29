#!/bin/bash
# Run a development command again after a host edit, including atomic file replacements on Docker Desktop.
set -eu
command=$1
shift
child=

stop_child() {
    if [[ -n "$child" ]]; then
        kill -TERM -- "-$child" 2>/dev/null || true
        for ((i=0; i<40; i++)); do
            kill -0 -- "-$child" 2>/dev/null || break
            sleep 0.1
        done
        kill -KILL -- "-$child" 2>/dev/null || true
        wait "$child" 2>/dev/null || true
        child=
    fi
}
trap stop_child EXIT
trap 'exit 0' TERM INT

previous=
while true; do
    # Include paths, sizes and nanosecond timestamps, so a rename or a removal triggers a clean build too.
    current=$(find "$@" -type f -printf '%p %s %T@ %C@\0' | LC_ALL=C sort -z | sha256sum)
    if [[ "$current" != "$previous" ]]; then
        stop_child
        previous=$current
        setsid bash -ec "$command" &
        child=$!
    elif ! kill -0 "$child" 2>/dev/null; then
        # Let Compose retry a failed dependency install or a crashed application.
        wait "$child" || exit $?
        exit 0
    fi
    sleep 2 &
    wait $!
done
