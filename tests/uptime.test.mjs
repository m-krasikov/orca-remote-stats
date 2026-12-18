import assert from 'node:assert/strict'
import test from 'node:test'
import { formatUptime } from '../src/worker.mjs'

const digits = (value) => String(value).replace(/[0-9]/g, (digit) => String.fromCodePoint(0x1d7e2 + Number(digit)))

test('shows completed hours below one day', () => {
    assert.deepEqual(formatUptime(23 * 3600 + 59 * 60 + 59), { text: `◷ ${digits(23)}h`, tooltip: 'Uptime 23h 59m' })
})

test('shows completed days from one day', () => {
    assert.deepEqual(formatUptime(24 * 3600), { text: `◷ ${digits(1)}d`, tooltip: 'Uptime 1d 0h 0m' })
})

test('keeps long uptimes short', () => {
    const seconds = 1098 * 86_400 + 6 * 3600 + 15 * 60
    assert.deepEqual(formatUptime(seconds), { text: `◷ ${digits(1098)}d`, tooltip: 'Uptime 1098d 6h 15m' })
})
