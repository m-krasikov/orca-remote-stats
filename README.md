# Remote Stats for Orca

Show the selected remote Linux workspace's server name, CPU utilization, RAM usage, and disk usage on `/` in Orca's status bar. The items are hidden in local workspaces and when no workspace is selected.

## Set up

1. In Orca Desktop 1.4.259 or newer, open **Settings → Plugins → Development folders…** and add this repository. Review and enable **Remote Stats**.
2. Select a workspace on an SSH host or a paired Remote Orca Server running Linux. Remote Stats finds the host using Orca's bundled CLI and runs a read-only check with system OpenSSH. The detected hostname or alias must already work with non-interactive SSH and a trusted host key. OpenSSH uses your existing configuration for the username, port, key, and jump host.
3. Optionally set **Short server name** and **Check delay (seconds)** in plugin settings. The delay defaults to 15 seconds.

Checks run without an Orca tab or a long-running sampler on the server. If a check fails, hover over the server name for the error.

Each monochrome reading pairs an icon with its percentage. The activity, layers, and disk icons identify CPU, RAM, and disk usage. CPU is measured over one second. RAM usage is total memory minus available memory, so reclaimable cache counts as available. Disk usage is the root filesystem's used percentage as reported by `df`. Hover over a reading for details.
