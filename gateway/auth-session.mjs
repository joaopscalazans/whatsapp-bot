import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

// Existing installations have Baileys files directly in root. After a confirmed
// logout, use a new directory so late writes from the old socket remain isolated.
export class AuthSession {
    constructor(root) {
        this.root = root
        this.marker = join(root, '.sintonia-session.json')
        this.generation = null
        this.revoked = false
        try {
            const saved = JSON.parse(readFileSync(this.marker, 'utf8'))
            if (typeof saved.revoked !== 'boolean' || !(saved.generation === null ||
                typeof saved.generation === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(saved.generation))) {
                throw new Error('Estado da sessão local inválido.')
            }
            this.generation = saved.generation
            this.revoked = saved.revoked
        } catch (error) {
            if (error.code !== 'ENOENT') throw error
        }
    }

    get path() {
        return this.generation === null ? this.root : join(this.root, this.generation)
    }

    persist(generation, revoked) {
        const tmp = this.marker + '.tmp'
        writeFileSync(tmp, JSON.stringify({ generation, revoked }), { mode: 0o600, flush: true })
        renameSync(tmp, this.marker)
        this.generation = generation
        this.revoked = revoked
    }

    revoke() {
        // Even if the disk is temporarily unavailable, block automatic reuse in
        // this process as soon as the provider has revoked the active keys.
        this.revoked = true
        this.persist(this.generation, true)
    }

    renew() {
        if (!this.revoked) return
        const next = randomUUID()
        mkdirSync(join(this.root, next), { mode: 0o700 })
        this.persist(next, false)
    }
}
