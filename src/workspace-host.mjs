import { execFile } from 'node:child_process'
import { isIP } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)

export async function findWorkspaceHost(workspaceId, workspace, signal, run = runOrca) {
    const hostId = workspace?.hostId ?? ''
    if (hostId.startsWith('ssh:')) {
        return { name: workspace.name, host: await registeredSshHost(hostId.slice(4), signal, run) }
    }

    const { environments } = await run(['environment', 'list'], undefined, signal)
    const match = workspace
        ? { environment: environments.find(({ id }) => hostId === `runtime:${id}`), name: workspace.name }
        : await findPairedWorkspace(workspaceId, environments, signal, run)
    if (!match?.environment) return workspace ? { name: workspace.name } : null

    const { environment, name } = match
    const targetId = environment.orcadDeployment?.sshTargetId
    const registeredHost = targetId && await registeredSshHost(targetId, signal, run)
    return {
        name,
        host: registeredHost || pairingHost(environment) || sshHostName(environment.name)
    }
}

async function findPairedWorkspace(workspaceId, environments, signal, run) {
    const selector = /^(identity|folder):/.test(workspaceId) ? workspaceId : `id:${workspaceId}`
    const matches = []

    for (const environment of environments) {
        signal.throwIfAborted()
        const result = await run(['worktree', 'show', '--worktree', selector], environment.id, signal).catch(() => null)
        if (result?.worktree) matches.push({ environment, name: result.worktree.displayName })
    }

    // An exact workspace ID can exist on two paired servers restored from the same data.
    return matches.length === 1 ? matches[0] : null
}

async function registeredSshHost(targetId, signal, run) {
    const { hosts } = await run(['host', 'list'], undefined, signal)
    const target = hosts.find(({ id, kind }) => kind === 'ssh' && id === targetId)
    return sshHostName(target?.name)
}

function pairingHost(environment) {
    const endpoints = environment.endpoints ?? []
    const preferred = endpoints.find(({ id }) => id === environment.preferredEndpointId)
    return websocketHost(preferred) ?? endpoints.map(websocketHost).find(Boolean)
}

function websocketHost(endpoint) {
    if (endpoint?.kind !== 'websocket' || typeof endpoint.endpoint !== 'string') return undefined
    if (!URL.canParse(endpoint.endpoint)) return undefined
    const url = new URL(endpoint.endpoint)
    if (url.protocol === 'ws:' || url.protocol === 'wss:') return sshHostName(url.hostname)
}

function sshHostName(value) {
    if (typeof value !== 'string') return undefined
    const host = value.replace(/^\[(.*)\]$/, '$1')
    // A loopback WebSocket can be a tunnel; it is not the selected server's SSH address.
    if (!host || /^(localhost\.?$|.*\.localhost\.?$|127\.|0\.0\.0\.0$|::1$|::$|::ffff:7f)/i.test(host)) return undefined
    if (isIP(host) || /^[a-z0-9_][a-z0-9_.-]*$/i.test(host)) return host
}

export function orcaCliPath(execPath, platform) {
    if (platform === 'darwin') {
        // Plugin workers run as Orca.app/Contents/Frameworks/Orca Helper.app/...; the CLI lives in the outer bundle.
        const bundle = /^(.*?\.app)\/Contents\//.exec(execPath)?.[1] ?? join(dirname(execPath), '..', '..')
        return join(bundle, 'Contents', 'Resources', 'bin', 'orca')
    }
    return join(dirname(execPath), 'resources', 'bin', platform === 'win32' ? 'orca.exe' : 'orca-ide')
}

async function runOrca(args, environmentId, signal) {
    const binary = orcaCliPath(process.execPath, process.platform)
    const env = { ...process.env }
    // Orca's worker environment omits APPDATA, which its Windows CLI needs for the default profile.
    if (process.platform === 'win32') env.APPDATA ??= join(homedir(), 'AppData', 'Roaming')

    const command = [...args, ...(environmentId ? ['--environment', environmentId] : []), '--json']
    const { stdout } = await execute(binary, command, {
        env, signal, timeout: 12_000, maxBuffer: 1024 * 1024, windowsHide: true
    }).catch((error) => {
        if (signal?.aborted || !error.stdout) throw error
        return error
    })
    const result = JSON.parse(stdout)
    if (!result.ok) throw new Error(result.error?.message ?? 'Orca could not access the paired server.')
    return result.result
}
