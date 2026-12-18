# Remote Stats for Orca

Show the selected remote Linux workspace's server label, CPU utilization, RAM usage, disk usage on `/`, and uptime in Orca's status bar. The items are hidden in local workspaces and when no workspace is selected.

![Orca status bar showing CPU, RAM, and disk usage percentages and uptime in hours](docs/images/status-bar.png)

## Set up

1. In Orca Desktop 1.4.259 or newer, open **Settings → Plugins → Development folders…** and add this repository. Review and enable **Remote Stats**.
2. Select a workspace on an SSH host or a paired Remote Orca Server running Linux. Remote Stats finds the host using Orca's bundled CLI and runs a read-only check with system OpenSSH. The detected hostname or alias must already work with non-interactive SSH and a trusted host key. OpenSSH uses your existing configuration for the username, port, key, and jump host.
3. **Use server short name** is on by default. Turn it off to show `SSH` in the status bar. **Check delay (seconds)** defaults to 15 seconds.

![Use server short name turned on in Remote Stats settings](docs/images/settings.png)

Checks run without an Orca tab or a long-running sampler on the server. If a check fails, hover over the server label for the error.

The activity, layers, and disk icons show CPU, RAM, and disk usage as percentages. CPU utilization is averaged over five seconds per check. RAM usage is total memory minus available memory, so reclaimable cache counts as available. Disk usage is the root filesystem's used percentage as reported by `df`. The clock icon shows uptime in completed hours, or in completed days once the server has been up for a day. Hover over it to see the days, hours and minutes since boot.
