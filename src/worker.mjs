import { readRemoteStats } from './remote-sampler.mjs'
import { findWorkspaceHost } from './workspace-host.mjs'

const gib = 1024 ** 2
const metrics = [
    { id: 'cpu', label: 'CPU', icon: 'activity' },
    { id: 'memory', label: 'RAM', icon: 'layers' },
    { id: 'disk', label: 'Space', icon: 'database' },
    { id: 'uptime', label: 'Uptime' }
]
const hiddenItems = ['server', ...metrics.map(({ id }) => id)]
    .map((id) => ({ id, visible: false }))

let stop

export default function activate(orca, { findHost = findWorkspaceHost, readStats = readRemoteStats } = {}) {
    let timer
    let controller
    let running
    // In memory only, so both reset when the worker restarts. Targets are keyed by the workspace's host,
    // samples by the SSH hostname or alias they came from, so projects on one server share them.
    const serverTargets = new Map()
    const serverSamples = new Map()
    let barWrites = Promise.resolve()
    let workspaceId = null
    let displayedWorkspaceId = null
    let lastSampleError

    function writeBar(items, signal) {
        const write = barWrites.then(async () => {
            if (signal?.aborted) return
            const results = await Promise.allSettled(
                items.map((item) => orca.host.call('statusBar.update', item, { signal }))
            )
            const failed = results.find((result) => result.status === 'rejected')
            if (failed) throw failed.reason
        })
        barWrites = write.catch(() => {})
        return write
    }

    async function refresh(id, signal) {
        const started = performance.now()
        const { workspaces } = await orca.host.call('workspace.list', {}, { signal })
        const workspace = workspaces.find((item) => item.id === id)
        if (workspace && !/^(ssh|runtime):/.test(workspace.hostId ?? '')) {
            await writeBar(hiddenItems, signal)
            return null
        }

        const targetKey = workspace ? workspace.hostId : `workspace:${id}`
        let target = serverTargets.get(targetKey)
        if (!target) {
            target = await findHost(id, workspace, signal)
            signal.throwIfAborted()
            if (!target) return 15_000
            serverTargets.set(targetKey, target)
        }
        const name = workspace?.name ?? target.name

        const { settings } = await orca.host.call('settings.get', {}, { signal })
        const refreshMs = settings.refreshSeconds * 1000
        if (displayedWorkspaceId !== id) {
            const cached = target.host ? serverSamples.get(target.host) : undefined
            await writeBar(statusItems(settings, name, cached, { checking: true }), signal)
            signal.throwIfAborted()
            displayedWorkspaceId = id
        }

        signal.throwIfAborted()
        let stats
        let errorMessage
        try {
            stats = await readStats(target.host, signal)
            signal.throwIfAborted()
            serverSamples.set(target.host, stats)
            lastSampleError = undefined
        } catch (error) {
            if (signal.aborted) return null
            errorMessage = error.message
            if (lastSampleError !== errorMessage) orca.log(`Remote Stats check: ${errorMessage}`)
            lastSampleError = errorMessage
            serverTargets.delete(targetKey)
            if (target.host) serverSamples.delete(target.host)
        }
        await writeBar(statusItems(settings, name, stats, { error: errorMessage }), signal)
        return Math.max(0, refreshMs - (performance.now() - started))
    }

    function schedule(delay) {
        clearTimeout(timer)
        timer = setTimeout(() => {
            const id = workspaceId
            if (!id) return
            const next = new AbortController()
            controller = next
            running = (async () => {
                let retryDelay = 15_000
                try {
                    retryDelay = await refresh(id, next.signal)
                } catch (error) {
                    if (!next.signal.aborted) orca.log(`Remote Stats: ${error.message}`)
                }
                if (!next.signal.aborted && retryDelay !== null) schedule(retryDelay)
            })()
        }, delay)
    }

    const settingsSubscription = orca.settings.onDidChange(() => {
        controller?.abort()
        displayedWorkspaceId = null
        if (workspaceId) schedule(0)
    })
    const workspaceSubscription = orca.events.on('workspace.changed', ({ context }) => {
        const id = context?.workspaceId ?? null
        if (id === workspaceId) return
        workspaceId = id
        displayedWorkspaceId = null
        lastSampleError = undefined
        clearTimeout(timer)
        controller?.abort()
        hideBar()
        if (id) schedule(0)
    })

    function hideBar() {
        void writeBar(hiddenItems).catch((error) => orca.log(`Remote Stats: ${error.message}`))
    }
    hideBar()

    stop = async () => {
        settingsSubscription.dispose()
        workspaceSubscription.dispose()
        clearTimeout(timer)
        controller?.abort()
        await running
        await barWrites
    }
}

export async function deactivate() {
    await stop?.()
    stop = undefined
}

function statusItems(settings, workspaceName, stats, { checking = false, error }) {
    const hostname = stats?.hostname ?? workspaceName
    const serverLabel = settings.useServerShortName === false
        ? 'SSH'
        : (stats?.hostname.split('.')[0] || workspaceName).slice(0, 16)
    const detail = checking
        ? stats ? 'Showing last sample · Checking remote stats…' : 'Checking remote stats…'
        : error
    const tooltip = detail ? `${hostname} · ${detail}` : hostname
    const serverTooltip = tooltip.replace(/[\s\p{Cc}\p{Cf}]+/gu, ' ').slice(0, 256)
    const memoryPercent = stats && Math.round(100 * stats.memoryUsed / stats.memoryTotal)
    const values = stats && [
        { text: formatPercent(stats.cpu), tooltip: `CPU ${stats.cpu}% utilized over five seconds` },
        {
            text: formatPercent(memoryPercent),
            tooltip: `RAM ${memoryPercent}% used · ${formatSpace(stats.memoryUsed)} of ${formatSpace(stats.memoryTotal)}`
        },
        {
            text: formatPercent(stats.diskUsedPercent),
            tooltip: `Disk space · ${stats.diskUsedPercent}% used · ${formatSpace(stats.diskFree)} available of ${formatSpace(stats.diskTotal)} on /`
        },
        formatUptime(stats.uptimeSeconds)
    ]

    return [
        {
            id: 'server',
            text: serverLabel || 'Remote',
            tooltip: serverTooltip,
            visible: true
        },
        ...metrics.map(({ id, label, icon }, index) => ({
            id,
            icon,
            text: values?.[index].text ?? (checking ? '…' : '—'),
            tone: 'neutral',
            tooltip: values?.[index].tooltip ?? `${label} · ${serverTooltip}`.slice(0, 256),
            visible: true
        }))
    ]
}

export function formatUptime(seconds) {
    const days = Math.floor(seconds / 86_400)
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor((seconds % 3600) / 60)
    return days > 0
        ? { text: `◷ ${tabularDigits(days)}d`, tooltip: `Uptime ${days}d ${hours % 24}h ${minutes}m` }
        : { text: `◷ ${tabularDigits(hours)}h`, tooltip: `Uptime ${hours}h ${minutes}m` }
}

function formatPercent(value) {
    const digits = String(value)
    // Orca renders plain text. These spaces match one sans-serif digit at status-bar size.
    const padding = '\u2006\u2009\u2006'.repeat(Math.max(0, 3 - digits.length))
    return `${padding}${tabularDigits(digits)}%`
}

function tabularDigits(value) {
    return String(value).replace(/[0-9]/g, (digit) => String.fromCodePoint(0x1d7e2 + Number(digit)))
}

function formatSpace(kibibytes) {
    const gibibytes = kibibytes / gib
    return `${gibibytes >= 10 ? Math.round(gibibytes) : gibibytes.toFixed(1)} GiB`
}
