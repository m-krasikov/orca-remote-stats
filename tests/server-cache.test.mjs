import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import test from 'node:test'
import activate, { deactivate } from '../src/worker.mjs'

const checking = 'Checking remote stats…'
const refreshing = 'Showing last sample · Checking remote stats…'
const percent = (value) => '\u2006\u2009\u2006'.repeat(3 - String(value).length) +
    String(value).replace(/[0-9]/g, (digit) => String.fromCodePoint(0x1d7e2 + Number(digit))) + '%'

const projects = {
    api: { id: 'api', hostId: 'ssh:box', name: 'API' },
    web: { id: 'web', hostId: 'ssh:box', name: 'Web' },
    other: { id: 'other', hostId: 'ssh:other', name: 'Other' },
    local: { id: 'local', hostId: 'local', name: 'Local' },
    group: { id: 'group', hostId: null, name: 'Group folder' }
}
const targets = {
    'ssh:box': { name: 'API', host: 'box.internal' },
    'ssh:other': { name: 'Other', host: 'other.internal' }
}

function stats(hostname, cpu) {
    return {
        hostname, cpu, memoryUsed: 1048576, memoryTotal: 4194304,
        diskFree: 1048576, diskTotal: 2097152, diskUsedPercent: 50, uptimeSeconds: 7200
    }
}

async function until(predicate) {
    for (let attempts = 0; attempts < 200; attempts++) {
        if (predicate()) return
        await sleep(5)
    }
    assert.fail('Timed out waiting for the worker')
}

function start() {
    const settings = { refreshSeconds: 15, useServerShortName: true }
    const bar = new Map()
    const lookups = []
    const samples = []
    const logs = []
    let workspaceChanged

    activate({
        host: {
            async call(method, params) {
                switch (method) {
                case 'workspace.list':
                    return { workspaces: Object.values(projects), truncated: false }
                case 'settings.get':
                    return { settings: { ...settings } }
                case 'statusBar.update':
                    bar.set(params.id, { ...bar.get(params.id), ...params })
                    return { ok: true }
                default:
                    assert.fail('Unexpected Orca call ' + method)
                }
            }
        },
        log: (message) => logs.push(message),
        settings: { onDidChange: () => ({ dispose() {} }) },
        events: {
            on(event, listener) {
                assert.equal(event, 'workspace.changed')
                workspaceChanged = listener
                return { dispose() {} }
            }
        }
    }, {
        async findHost(id, workspace) {
            lookups.push(id)
            return targets[workspace?.hostId]
        },
        readStats(host, signal) {
            return new Promise((resolve, reject) => samples.push({
                host, signal, finish: (value) => resolve(value), fail: (message) => reject(new Error(message))
            }))
        }
    })

    return {
        settings, bar, lookups, samples, logs,
        select: (id) => workspaceChanged({ context: id ? { workspaceId: id } : null }),
        item: (id) => bar.get(id),
        hidden: () => bar.size === 5 && [...bar.values()].every((item) => !item.visible)
    }
}

async function stop(worker) {
    // Mock samples ignore abort signals, so settle them before deactivate waits for the running check.
    for (const sample of worker.samples) sample.finish(stats('late.internal', 1))
    await deactivate()
}

async function showSample(worker, id, sample) {
    const index = worker.samples.length
    worker.select(id)
    await until(() => worker.samples[index])
    worker.samples[index].finish(sample)
    await until(() => worker.item('cpu')?.text === percent(sample.cpu))
    return worker.samples[index]
}

test('projects on one server share the host lookup and last sample', async () => {
    const worker = start()
    try {
        await showSample(worker, 'api', stats('box01.internal', 12))
        worker.select('web')
        await until(() => worker.samples[1])
        assert.equal(worker.samples[1].host, 'box.internal')
        assert.deepEqual(worker.lookups, ['api'])
        assert.equal(worker.item('cpu').text, percent(12))
        assert.equal(worker.item('server').text, 'box01')
        assert.equal(worker.item('server').tooltip, `box01.internal · ${refreshing}`)
    } finally {
        await stop(worker)
    }
})

test('a completed refresh replaces cached values and clears the refresh tooltip', async () => {
    const worker = start()
    try {
        await showSample(worker, 'api', stats('box01.internal', 12))
        worker.select('web')
        await until(() => worker.samples[1])
        worker.samples[1].finish(stats('box01.internal', 34))
        await until(() => worker.item('cpu').text === percent(34))
        assert.equal(worker.item('server').tooltip, 'box01.internal')

        worker.select('api')
        await until(() => worker.samples[2])
        assert.equal(worker.item('cpu').text, percent(34))
    } finally {
        await stop(worker)
    }
})

test('switching to another server does not show the previous server stats', async () => {
    const worker = start()
    try {
        await showSample(worker, 'api', stats('box01.internal', 12))
        worker.select('other')
        await until(() => worker.samples[1])
        assert.equal(worker.samples[1].host, 'other.internal')
        assert.equal(worker.item('cpu').text, '…')
        assert.equal(worker.item('server').text, 'Other')
        assert.equal(worker.item('server').tooltip, `Other · ${checking}`)
    } finally {
        await stop(worker)
    }
})

test('the selected project names a server that has no sample yet', async () => {
    const worker = start()
    try {
        worker.select('api')
        await until(() => worker.samples[0])
        worker.select('web')
        await until(() => worker.samples[1])
        assert.deepEqual(worker.lookups, ['api'])
        assert.equal(worker.item('cpu').text, '…')
        assert.equal(worker.item('server').text, 'Web')
        assert.equal(worker.item('server').tooltip, `Web · ${checking}`)
    } finally {
        await stop(worker)
    }
})

test('aborted samples cannot overwrite the display or the cache', async () => {
    const worker = start()
    try {
        worker.select('api')
        await until(() => worker.samples[0])
        worker.select('other')
        await until(() => worker.samples[1])
        assert.ok(worker.samples[0].signal.aborted)
        worker.samples[0].finish(stats('box01.internal', 99))
        await sleep(30)
        assert.equal(worker.item('cpu').text, '…')
        assert.equal(worker.item('server').text, 'Other')

        worker.select('web')
        await until(() => worker.samples[2])
        assert.ok(worker.samples[1].signal.aborted)
        assert.equal(worker.item('cpu').text, '…')
        assert.equal(worker.item('server').tooltip, `Web · ${checking}`)
    } finally {
        await stop(worker)
    }
})

test('samples older than the refresh interval appear while refreshing', async () => {
    const worker = start()
    try {
        await showSample(worker, 'api', stats('box01.internal', 12))
        worker.settings.refreshSeconds = 0.001
        await sleep(20)
        worker.select('web')
        await until(() => worker.samples[1])
        assert.equal(worker.item('cpu').text, percent(12))
        assert.equal(worker.item('server').tooltip, `box01.internal · ${refreshing}`)
    } finally {
        await stop(worker)
    }
})

test('a failed check clears the cached sample and shows the error', async () => {
    const worker = start()
    try {
        await showSample(worker, 'api', stats('box01.internal', 12))
        worker.select('web')
        await until(() => worker.samples[1])
        worker.samples[1].fail('Permission denied (publickey).')
        await until(() => worker.item('cpu').text === '—')
        assert.equal(worker.item('server').text, 'Web')
        assert.equal(worker.item('server').tooltip, 'Web · Permission denied (publickey).')
        assert.deepEqual(worker.logs, ['Remote Stats check: Permission denied (publickey).'])

        worker.select('api')
        await until(() => worker.samples[2])
        assert.deepEqual(worker.lookups, ['api', 'api'])
        assert.equal(worker.item('cpu').text, '…')
        assert.equal(worker.item('server').tooltip, `API · ${checking}`)
    } finally {
        await stop(worker)
    }
})

test('local workspaces and no selection hide every item', async () => {
    const worker = start()
    try {
        await showSample(worker, 'api', stats('box01.internal', 12))
        for (const id of ['local', 'api', 'group', 'api', null]) {
            if (id === 'api') {
                worker.select('api')
                await until(() => worker.item('cpu').visible && worker.item('cpu').text === percent(12))
                continue
            }
            worker.select(id)
            await until(worker.hidden)
            await sleep(20)
            assert.ok(worker.hidden(), `items stay hidden for ${id}`)
        }
        assert.deepEqual(worker.lookups, ['api'])
        assert.deepEqual(worker.samples.map(({ host }) => host), ['box.internal', 'box.internal', 'box.internal'])
    } finally {
        await stop(worker)
    }
})
