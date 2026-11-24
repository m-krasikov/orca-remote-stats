import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import { findWorkspaceHost } from '../src/workspace-host.mjs'
import activate, { deactivate } from '../src/worker.mjs'

test('samples the selected remote host, hides on local, and discards late results after switching', async () => {
    const workspaces = [
        { id: 'a', hostId: 'ssh:dev', name: 'Dev workspace' },
        { id: 'local', hostId: 'local', name: 'Local workspace' }
    ]
    const settings = { refreshSeconds: 15 }
    const digitPadding = '\u2006\u2009\u2006'
    const onePercent = digitPadding.repeat(2) + '\u{1d7e3}%'
    const ninePercent = digitPadding.repeat(2) + '\u{1d7eb}%'
    const bar = new Map()
    const pending = []
    const resolvedHosts = []
    const logs = []
    let workspaceLists = 0
    let workspaceChanged
    let settingsChanged

    function select(id) {
        workspaceChanged({ context: id ? { workspaceId: id } : null })
    }

    async function call(method, params) {
        switch (method) {
        case 'workspace.list':
            workspaceLists++
            return { workspaces }
        case 'settings.get':
            return { settings }
        case 'statusBar.update':
            bar.set(params.id, { ...bar.get(params.id), ...params })
            return { ok: true }
        default:
            assert.fail('Unexpected Orca call ' + method)
        }
    }

    async function findHost(id, workspace) {
        resolvedHosts.push(id)
        return id === 'a'
            ? { name: workspace.name, host: 'dev.internal' }
            : { name: 'Build workspace', host: 'build.internal' }
    }

    function readStats(host, signal) {
        const build = host === 'build.internal'
        const stats = {
            hostname: build ? 'build01.internal' : 'dev01.internal',
            cpu: build ? 99 : pending.length === 0 ? 1 : 9,
            memoryUsed: 6291456,
            memoryTotal: 16777216,
            diskFree: 20971520,
            diskTotal: 104857600,
            diskUsedPercent: 79,
            uptimeSeconds: 87_678
        }
        return new Promise((resolve) => pending.push({ host, signal, finish: () => resolve(stats) }))
    }

    async function until(predicate) {
        for (let attempts = 0; attempts < 200; attempts++) {
            if (predicate()) return
            await sleep(5)
        }
        assert.fail('Timed out waiting for the worker')
    }

    const hidden = () => bar.size === 5 && [...bar.values()].every((item) => !item.visible)
    activate({
        host: { call },
        log: (message) => logs.push(message),
        settings: { onDidChange: (listener) => {
            settingsChanged = listener
            return { dispose() {} }
        } },
        events: { on: (event, listener) => {
            assert.equal(event, 'workspace.changed')
            workspaceChanged = listener
            return { dispose() {} }
        } }
    }, { findHost, readStats })

    try {
        await until(hidden)
        select('local')
        await until(() => workspaceLists === 1)
        assert.deepEqual(resolvedHosts, [])
        assert.deepEqual(pending, [])

        select('a')
        await until(() => pending[0])
        assert.equal(pending[0].host, 'dev.internal')
        assert.equal(bar.get('server').text, 'Dev workspace')
        assert.match(bar.get('server').tooltip, /Checking remote stats/)
        assert.equal(bar.get('cpu').text, '…')
        pending[0].finish()
        await until(() => bar.get('cpu')?.text === onePercent)
        assert.equal(bar.get('server').text, 'dev01')
        assert.match(bar.get('cpu').tooltip, /CPU 1%/)
        assert.equal(bar.get('memory').text, digitPadding + '\u{1d7e5}\u{1d7ea}%')
        assert.equal(bar.get('disk').text, digitPadding + '\u{1d7e9}\u{1d7eb}%')
        assert.deepEqual(['cpu', 'memory', 'disk'].map((id) => bar.get(id).icon), ['activity', 'layers', 'database'])
        assert.ok(['cpu', 'memory', 'disk', 'uptime'].every((id) => bar.get(id).tone === 'neutral'))
        assert.match(bar.get('disk').tooltip, /20 GiB available of 100 GiB/)
        assert.equal(bar.get('uptime').text, '◷ \u{1d7e4}\u{1d7e6}h')
        assert.equal(bar.get('uptime').tooltip, 'Uptime 24h 21m')

        settings.useServerShortName = false
        settingsChanged()
        await until(() => pending[1])
        assert.equal(pending[1].host, 'dev.internal')
        assert.equal(bar.get('server').text, 'SSH')
        assert.equal(bar.get('cpu').text, onePercent)
        pending[1].finish()
        await until(() => bar.get('cpu')?.text === ninePercent)
        assert.equal(bar.get('server').text, 'SSH')
        assert.equal(bar.get('server').tooltip, 'dev01.internal')
        assert.deepEqual(resolvedHosts, ['a'])

        select('b')
        await until(() => pending[2])
        assert.equal(pending[2].host, 'build.internal')
        select('local')
        await until(hidden)
        assert.ok(pending[2].signal.aborted)

        settings.useServerShortName = true
        select('a')
        await until(() => pending[3])
        assert.equal(bar.get('cpu').text, ninePercent)
        assert.ok(bar.get('cpu').visible)
        pending[2].finish()
        pending[3].finish()
        await until(() => bar.get('server').text === 'dev01' && !bar.get('server').tooltip.includes('Checking'))
        assert.equal(bar.get('cpu').text, ninePercent)
        assert.deepEqual(logs, [])
    } finally {
        for (const sample of pending) sample.finish()
        await deactivate()
    }
})

test('resolves Orca hosts automatically, including paired workspaces behind a local tunnel', async () => {
    const workspaceId = 'repo-id::/srv/repo'
    const { signal } = new AbortController()
    let duplicate = false
    const hosts = [{ id: 'target-id', kind: 'ssh', name: 'dev-ssh' }]
    const environments = [
        { id: 'first', name: 'Spare', endpoints: [{ kind: 'websocket', endpoint: 'wss://spare.internal:6768' }] },
        {
            id: 'second',
            name: 'Paired server',
            orcadDeployment: { sshTargetId: 'target-id' },
            preferredEndpointId: 'loopback',
            endpoints: [{ id: 'loopback', kind: 'websocket', endpoint: 'ws://127.0.0.1:6768' }]
        }
    ]
    async function run(args, environmentId, callSignal) {
        assert.equal(callSignal, signal)
        if (args[0] === 'environment') return { environments }
        if (args[0] === 'host') return { hosts }
        assert.deepEqual(args, ['worktree', 'show', '--worktree', 'id:' + workspaceId])
        if (environmentId === 'first' && !duplicate) throw new Error('selector_not_found')
        return { worktree: { displayName: 'Paired project' } }
    }

    assert.deepEqual(await findWorkspaceHost(workspaceId, undefined, signal, run), {
        name: 'Paired project', host: 'dev-ssh'
    })
    assert.deepEqual(await findWorkspaceHost(workspaceId, { hostId: 'ssh:target-id', name: 'SSH project' }, signal, run), {
        name: 'SSH project', host: 'dev-ssh'
    })
    assert.deepEqual(await findWorkspaceHost(workspaceId, { hostId: 'runtime:first', name: 'Direct project' }, signal, run), {
        name: 'Direct project', host: 'spare.internal'
    })
    hosts.length = 0
    assert.equal((await findWorkspaceHost(workspaceId, undefined, signal, run)).host, undefined)
    duplicate = true
    assert.equal(await findWorkspaceHost(workspaceId, undefined, signal, run), null)
})
