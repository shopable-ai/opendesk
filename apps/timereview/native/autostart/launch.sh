#!/bin/sh
set -eu

# launchd passes these three absolute paths as separate plist arguments. Each
# login gets its own execution log while using the same App Mode data profile.
umask 077
runtime=$1
package_dir=$2
data_root=$3
run_dir=$(/usr/bin/mktemp -d "$data_root/launch.XXXXXXXX")
export OPENDESK_APP_DATA_DIR="$data_root"
exec "$runtime" -app "$package_dir" -scheduler-db "$data_root/scheduler.db" -log-dir "$run_dir" -console-mode script
