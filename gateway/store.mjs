import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

// Only transport state lives here. Accepted incoming text is discarded after
// the backend has durably registered it, keeping just the deduplication key.
export class TransportStore {
    constructor(path) {
        this.db = new DatabaseSync(path)
        this.db.exec(`
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = FULL;
            CREATE TABLE IF NOT EXISTS aliases (
                jid TEXT PRIMARY KEY, contact_id TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS inbox (
                seq INTEGER PRIMARY KEY, contact_id TEXT NOT NULL,
                external_id TEXT NOT NULL, body TEXT, attempts INTEGER NOT NULL DEFAULT 0,
                next_attempt INTEGER NOT NULL DEFAULT 0,
                UNIQUE(contact_id, external_id)
            );
            CREATE INDEX IF NOT EXISTS pending_contact
                ON inbox(contact_id, seq) WHERE body IS NOT NULL;
            CREATE TABLE IF NOT EXISTS rejected_inbox (
                seq INTEGER PRIMARY KEY, body TEXT NOT NULL, http_status INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS sends (
                operation_id TEXT PRIMARY KEY, payload_hash TEXT NOT NULL,
                external_id TEXT NOT NULL, accepted INTEGER NOT NULL DEFAULT 0
            );
        `)
    }

    enqueue({ jid, alternateJid, externalId, text }) {
        this.db.exec('BEGIN IMMEDIATE')
        try {
            const alias = this.db.prepare('SELECT contact_id FROM aliases WHERE jid = ?')
            const contact = alias.get(jid)?.contact_id ?? (alternateJid && alias.get(alternateJid)?.contact_id)
                ?? ([jid, alternateJid].find(id => id?.endsWith('@s.whatsapp.net')) || jid)
            const add = this.db.prepare('INSERT OR IGNORE INTO aliases(jid, contact_id) VALUES (?, ?)')
            add.run(jid, contact)
            if (alternateJid) add.run(alternateJid, contact)
            this.db.prepare('INSERT OR IGNORE INTO inbox(contact_id, external_id, body) VALUES (?, ?, ?)')
                .run(contact, externalId, text)
            this.db.exec('COMMIT')
        } catch (error) {
            this.db.exec('ROLLBACK')
            throw error
        }
    }

    next(now) {
        return this.db.prepare(`
            SELECT seq, contact_id AS contactId, external_id AS externalId, body AS text, attempts
              FROM inbox i WHERE body IS NOT NULL AND next_attempt <= ?
               AND NOT EXISTS (
                   SELECT 1 FROM inbox older WHERE older.contact_id = i.contact_id
                      AND older.body IS NOT NULL AND older.seq < i.seq
               ) ORDER BY seq LIMIT 1
        `).get(now)
    }

    accepted(seq) {
        this.db.prepare('UPDATE inbox SET body = NULL WHERE seq = ?').run(seq)
    }

    reject(seq, status) {
        // Retain the rejected input for diagnosis and let later messages pass.
        this.db.exec('BEGIN IMMEDIATE')
        try {
            this.db.prepare('INSERT INTO rejected_inbox SELECT seq, body, ? FROM inbox WHERE seq = ?').run(status, seq)
            this.accepted(seq)
            this.db.exec('COMMIT')
        } catch (error) {
            this.db.exec('ROLLBACK')
            throw error
        }
    }

    retry(seq, nextAttempt) {
        this.db.prepare('UPDATE inbox SET attempts = attempts + 1, next_attempt = ? WHERE seq = ?')
            .run(nextAttempt, seq)
    }

    reserve(operationId, contactId, text) {
        const digest = value => createHash('sha256').update(value).digest('hex')
        const hash = digest(JSON.stringify([contactId, text]))
        // Match the format Baileys uses for a WhatsApp message ID. A process
        // crash after relay must reuse this same ID on the next API call.
        const externalId = '3EB0' + digest(operationId).slice(0, 18).toUpperCase()
        this.db.prepare('INSERT OR IGNORE INTO sends(operation_id, payload_hash, external_id) VALUES (?, ?, ?)')
            .run(operationId, hash, externalId)
        const row = this.db.prepare('SELECT payload_hash, external_id, accepted FROM sends WHERE operation_id = ?')
            .get(operationId)
        return { conflict: row.payload_hash !== hash, accepted: !!row.accepted, externalId: row.external_id }
    }

    sent(operationId) {
        this.db.prepare('UPDATE sends SET accepted = 1 WHERE operation_id = ?').run(operationId)
    }

    close() { this.db.close() }
}
