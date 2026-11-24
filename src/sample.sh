set -eu
export LC_ALL=C

cpu_times() {
    awk '$1 == "cpu" {
        printf "%.0f %.0f\n", $2+$3+$4+$5+$6+$7+$8+$9, $5+$6
        exit
    }' /proc/stat
}

before=$(cpu_times)
sleep 5
after=$(cpu_times)
cpu=$(awk -v before="$before" -v after="$after" 'BEGIN {
    if (split(before, start) != 2 || split(after, finish) != 2) exit 1
    total = finish[1] - start[1]
    idle = finish[2] - start[2]
    if (total <= 0) exit 1
    if (idle < 0) idle = 0
    if (idle > total) idle = total
    printf "%.0f", 100 * (total - idle) / total
}')

memory=$(awk '
    $1 == "MemTotal:" { total = $2 }
    $1 == "MemAvailable:" { available = $2 }
    END {
        if (total <= 0 || available == "" || available > total) exit 1
        printf "%.0f|%.0f", total - available, total
    }
' /proc/meminfo)

disk=$(df -Pk /)
disk=$(printf '%s\n' "$disk" | awk 'NR == 2 {
    sub(/%$/, "", $5)
    printf "%.0f|%.0f|%s", ($4 < 0 ? 0 : $4), $2, $5
}')
hostname=$(uname -n)
uptime=$(awk 'NR == 1 {
    if ($1 !~ /^[0-9]+(\.[0-9]+)?$/) exit 1
    printf "%.0f", int($1)
}' /proc/uptime)
printf '\n%s|%s|%s|%s|%s|%s\n' "${1:-ORCA_REMOTE_STATS}" "$hostname" "$cpu" "$memory" "$disk" "$uptime"
