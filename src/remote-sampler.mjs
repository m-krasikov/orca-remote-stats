import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'

const execute = promisify(execFile)
const encodedScript = Buffer.from(
    readFileSync(new URL('./sample.sh', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
).toString('base64')
export async function readRemoteStats(host, signal) {
    signal.throwIfAborted()
    if (!host) throw new Error('Orca did not provide an SSH hostname or alias for this workspace.')

    const marker = `ORCA_STATS_${randomBytes(6).toString('hex')}`
    const command = `exec sh -c 'printf %s ${encodedScript} | base64 -d | timeout 10 sh -s -- ${marker}'`
    // Windows OpenSSH needs ProgramData, which Orca omits from the plugin worker environment.
    const env = process.platform === 'win32' && !process.env.ProgramData
        ? { ...process.env, ProgramData: join(dirname(process.env.SystemRoot || 'C:\\Windows'), 'ProgramData') }
        : process.env
    let stdout
    try {
        const result = await execute('ssh', [
            '-n', '-T',
            '-o', 'BatchMode=yes',
            '-o', 'StrictHostKeyChecking=yes',
            '-o', 'ConnectTimeout=5',
            '-o', 'ClearAllForwardings=yes',
            '-o', 'ForwardAgent=no',
            '--', host, command
        ], { env, signal, timeout: 15_000, maxBuffer: 65_536, windowsHide: true })
        stdout = result.stdout
    } catch (error) {
        if (signal.aborted) throw error
        if (error.code === 'ENOENT') throw new Error('OpenSSH was not found.')
        if (error.killed) throw new Error('The SSH check timed out.')
        const message = error.stderr?.trim().split(/\r?\n/).at(-1)?.slice(0, 220)
        throw new Error(message || 'The stats command failed on the remote host.')
    }

    const record = stdout.split(/\r?\n/).find((line) => line.startsWith(`${marker}|`))
    if (!record) throw new Error('The remote host returned no stats.')

    const [, hostname, ...fields] = record.trimEnd().split('|')
    const values = fields.map(Number)
    const [cpu, memoryUsed, memoryTotal, diskFree, diskTotal, diskUsedPercent, uptimeSeconds] = values
    if (!/^[a-z0-9_.-]+$/i.test(hostname ?? '') || fields.length !== 7 ||
        !fields.every((field) => /^\d+$/.test(field)) || !values.every(Number.isSafeInteger) ||
        cpu > 100 || memoryTotal === 0 || memoryUsed > memoryTotal ||
        diskTotal === 0 || diskFree > diskTotal) {
        throw new Error('The remote host returned invalid stats.')
    }
    return { hostname, cpu, memoryUsed, memoryTotal, diskFree, diskTotal, diskUsedPercent, uptimeSeconds }
}
