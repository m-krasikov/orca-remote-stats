# Remote Stats for Orca

Show the selected remote Linux workspace's server label, CPU utilization, RAM usage, disk usage on `/`, and uptime in Orca's status bar. The items are hidden in local workspaces and when no workspace is selected.

![Orca status bar showing CPU, RAM, and disk usage percentages and uptime in hours](docs/images/status-bar.png)

> **Store version and this source differ.** Orca's plugin store has **v0.3.0**. This repository's
> source also caches stats per server (see [Caching](#caching)), which no release has yet.
> Everything else described here applies to both.

## Requirements

- Orca Desktop 1.4.259 or newer.
- The system OpenSSH client (`ssh`) on the computer running Orca Desktop.
- A remote Linux server, reached through an Orca SSH workspace or a paired Remote Orca Server.

## Install

Install **one** copy. The store copy and a development folder have different plugin keys, so Orca
runs both if both are enabled, and each draws its own set of status bar items.

Remote Stats runs a worker: Node.js code with your user account's access to the computer running
Orca. Orca asks you to approve it, listing what it gets: its own settings (`settings:own`) and
read access to your projects and workspaces (`workspace:read`). Nothing runs until you approve
and enable it.

### From Orca's plugin store

Plugin key: `m-krasikov.remote-stats`.

1. Open **Settings → Plugins**. If plugins are off, select **Turn on plugins**.
2. Search for **Remote Stats**, open the card published by **m-krasikov** and select **Install**.
3. Review the access prompt and approve it, then check that the plugin's switch under
   **Installed** is on.

From a terminal, run `orca plugin install m-krasikov.remote-stats`. It stops with
`approval_required`, lists the access, and prints the command to run again with
`--approve <fingerprint>` once you have reviewed it.

The listing is also on the [Orca plugin directory](https://orca.dev/plugins/m-krasikov/orca-remote-stats).
Store updates install automatically while **Update plugins automatically** is on, unless an update
asks for new access.

### From a local development folder

Plugin key: `local.remote-stats`.

1. Clone this repository.
2. Open **Settings → Plugins**, turn on plugins if needed, and choose **⋯ → Development folders…**.
3. Add the repository root, the folder that contains `orca-plugin.json`.
4. Review the access prompt, then approve and enable **Remote Stats**.

From a terminal, run `orca plugin dev load /path/to/orca-remote-stats`. Like the store install,
it prints an `--approve <fingerprint>` command to run after you review the access.
`orca plugin dev unload /path/to/orca-remote-stats` removes the folder again.

Orca reloads a development folder when its files change. Code edits run without a new approval.
A change that asks for new access needs approving again.

### Keep only one copy enabled

Before you load a development folder, turn off the store copy's switch under **Installed**, or run
`orca plugin disable m-krasikov.remote-stats`. To go back to the store copy, unload the folder
and turn the store copy on again (`orca plugin enable m-krasikov.remote-stats`). `orca plugin list`
shows each copy's status; development folders are marked `dev`.

## Set up SSH

Remote Stats uses the system OpenSSH client on the computer running Orca Desktop, with your
existing configuration: `~/.ssh/config`, keys, `known_hosts` and any SSH agent. Set the username,
port, identity file and jump host there for the hostname or alias Orca uses.

Every check runs `ssh` non-interactively, so it cannot answer prompts:

- **Host key:** it must already be trusted (`StrictHostKeyChecking=yes`). Connect once in a
  terminal and verify the host key first.
- **Authentication:** it must work without a password or passphrase prompt (`BatchMode=yes`),
  for example with a key loaded in your SSH agent or a key without a passphrase.

Test it in a terminal, replacing `HOST` with the hostname or alias:

```sh
ssh -o BatchMode=yes -o StrictHostKeyChecking=yes HOST true
```

The check also sets a five-second connect timeout and turns off agent and port forwarding.

## How Remote Stats finds the server

Remote Stats asks Orca's bundled CLI which server the selected workspace belongs to:

- **SSH workspaces:** it uses the name of the workspace's Orca SSH target, which is the hostname
  or alias passed to `ssh`.
- **Paired Remote Orca Servers:** if Orca deployed the server over one of its SSH targets, it uses
  that target. Otherwise it uses the hostname of the pairing address. Loopback addresses such as a
  local tunnel are skipped, because they are not the server's SSH address. When the workspace is
  not in Orca's workspace list, Remote Stats looks for it on each paired server and uses the server
  only if exactly one has it.

If no paired server has the workspace, or Orca's CLI fails, the items stay hidden and Remote Stats
tries again every 15 seconds. If Orca knows the server but not an SSH hostname or alias for it, the
server tooltip says `Orca did not provide an SSH hostname or alias for this workspace.`

## Remote server requirements

The server must run Linux. Each check sends a short POSIX shell script over SSH; nothing is
installed or left running on the server. The script needs:

- a login shell that can run `exec sh -c '…'`, and `sh`
- `printf`, `base64` and `timeout` (from coreutils) to unpack and run the script within ten seconds
- `awk`, `sleep`, `df` and `uname`
- `/proc/stat`, `/proc/meminfo` with `MemAvailable` (Linux 3.14 or newer) and `/proc/uptime`

## What it shows

| Item | Meaning |
| --- | --- |
| Server label | The server's short hostname (`uname -n` up to the first dot, at most 16 characters), or `SSH` when **Use server short name** is off. Before the first sample it shows the selected workspace's name. Hover for the full hostname and any status or error. |
| CPU (activity icon) | Utilization averaged over five seconds per check. |
| RAM (layers icon) | Total memory minus available memory, as a percentage, so reclaimable cache counts as available. Hover for GiB used and total. |
| Disk (database icon) | The root filesystem's used percentage as reported by `df -P /`. Hover for GiB available and total. |
| Uptime (◷) | Completed hours under a day, then completed days, such as `◷ 23h` or `◷ 1098d`. Hover for days, hours and minutes since boot. |

Local workspaces, folders with no host, and no selection hide every item.

Because CPU is averaged over five seconds, a server with no cached sample shows `…` placeholders
for about five seconds plus the SSH connection time.

## Settings

![Use server short name turned on in Remote Stats settings](docs/images/settings.png)

| Setting | Default | Allowed values |
| --- | --- | --- |
| **Use server short name** | On | On or off. Off shows `SSH` instead of the hostname. |
| **Check delay (seconds)** | 15 | Whole seconds from 5 to 3600. The time from the start of one check to the start of the next. |

Changing a setting starts a new check at once.

## Caching

**Unreleased, in this repository's source only.** Remote Stats remembers, per server:

- which SSH hostname or alias it resolved for that server's workspaces, and
- the last successful sample from that hostname or alias.

When you switch to another project on the same server, the last sample appears at once, however
old it is, while a fresh check runs. The server tooltip then reads
`Showing last sample · Checking remote stats…`. A server with no sample shows `…` placeholders.
A failed check forgets that server's lookup and sample, shows the error, and looks the server up
again on the next check. Both caches are kept in memory only and are cleared when Orca restarts
the plugin's worker.

**Store v0.3.0** caches per workspace instead: each project looks up its server separately, and
reuses its own last sample only when it is newer than the check delay.

## Troubleshooting

- **Hover over the server label.** Its tooltip shows the full hostname and either the check in
  progress or the last error, such as `Host key verification failed.`,
  `Permission denied (publickey).`, `The SSH check timed out.`, `OpenSSH was not found.` or
  `Orca did not provide an SSH hostname or alias for this workspace.` SSH errors show the last
  line `ssh` printed.
- **Read the plugin's logs** with `orca plugin logs m-krasikov.remote-stats` (store copy) or
  `orca plugin logs local.remote-stats` (development folder). A failed check is logged as
  `Remote Stats check: …`, once until the error changes or you switch workspaces; problems finding
  the server or reaching Orca are logged as `Remote Stats: …`.
- **No items on a remote workspace:** Orca could not tell which server it belongs to. Check that
  the workspace's SSH target or paired server is connected in Orca, and read the logs.
- **Items on the wrong copy:** run `orca plugin list` and keep only one Remote Stats enabled.

## Development

Run the tests with Node.js (tested with Node.js 24) and check the plugin with Orca's CLI:

```sh
node --test tests/*.test.mjs
orca plugin validate .
orca plugin check .
```

## License

[MIT](LICENSE)
