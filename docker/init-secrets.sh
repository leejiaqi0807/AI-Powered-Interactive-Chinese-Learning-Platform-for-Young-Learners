#!/bin/sh
set -eu
umask 077

# Publish complete, read-only files. Consumers mount only their own volume.
# Parameters default to the mounts in compose.yaml.
db_dir=${1:-/db-secrets}
app_dir=${2:-/app-secrets}
new_secret() {
    if [ ! -e "$1" ]; then
        od -An -N32 -tx1 /dev/urandom | tr -d ' \n' > "$1.tmp"
        test "$(wc -c < "$1.tmp")" -eq 64
        chmod 0444 "$1.tmp"
        mv "$1.tmp" "$1"
    fi
    test -s "$1"
}

new_secret "$db_dir/root-password"
db_password="$db_dir/password"
app_password="$app_dir/spring.datasource.password"
if [ ! -e "$db_password" ] && [ -s "$app_password" ]; then
    cp "$app_password" "$db_password.tmp"
    chmod 0444 "$db_password.tmp"
    mv "$db_password.tmp" "$db_password"
fi
new_secret "$db_password"
if [ ! -e "$app_password" ]; then
    cp "$db_password" "$app_password.tmp"
    chmod 0444 "$app_password.tmp"
    mv "$app_password.tmp" "$app_password"
fi
if ! cmp -s "$db_password" "$app_password"; then
    echo "The database and application credential volumes do not match." >&2
    exit 1
fi
new_secret "$app_dir/app.security.jwt.secret"
