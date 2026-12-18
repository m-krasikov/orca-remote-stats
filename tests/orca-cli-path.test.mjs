import assert from 'node:assert/strict'
import test from 'node:test'
import { orcaCliPath } from '../src/workspace-host.mjs'

test('finds the bundled CLI from the macOS plugin helper process', () => {
    assert.equal(
        orcaCliPath('/Applications/Orca.app/Contents/Frameworks/Orca Helper.app/Contents/MacOS/Orca Helper', 'darwin'),
        '/Applications/Orca.app/Contents/Resources/bin/orca'
    )
})

test('finds the bundled CLI from the macOS main process', () => {
    assert.equal(
        orcaCliPath('/Applications/Orca.app/Contents/MacOS/Orca', 'darwin'),
        '/Applications/Orca.app/Contents/Resources/bin/orca'
    )
})
