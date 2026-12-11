import { timingSafeEqual } from 'node:crypto'
import { createServer } from 'node:http'

export function directJid(id) {
    const match = /^(\d+)(?:_\d+)?(?::\d+)?@(s\.whatsapp\.net|c\.us|lid)$/.exec(id ?? '')
    return match ? match[1] + '@' + (match[2] === 'c.us' ? 's.whatsapp.net' : match[2]) : null
}

export function receiveBatch(store, event, normalizeContent) {
    // Offline notifications arrive as append after reconnection. Historical
    // chat sync uses messaging-history.set and is disabled on the socket.
    if (event.type !== 'notify' && event.type !== 'append') return
    for (const message of event.messages) {
        const { id, fromMe, remoteJid, remoteJidAlt } = message.key ?? {}
        const jid = directJid(remoteJid)
        if (fromMe || !jid || !id) continue
        const content = normalizeContent(message.message)
        const text = content?.conversation || content?.extendedTextMessage?.text
        if (typeof text !== 'string' || !text.trim()) continue
        const alt = directJid(remoteJidAlt)
        const alternateJid = alt && jid.endsWith('@lid') !== alt.endsWith('@lid') ? alt : null
        store.enqueue({ jid, alternateJid, externalId: id, text })
    }
}

export async function drain(store, post, now = Date.now, running = () => true, onError = () => {}) {
    while (running()) {
        const row = store.next(now())
        if (!row) return
        try {
            await post({ contactId: row.contactId, externalId: row.externalId, text: row.text })
        } catch (error) {
            if ([400, 413, 422].includes(error?.status)) {
                store.reject(row.seq, error.status)
                onError(error, null)
                continue
            }
            const delay = Math.min(60_000, 1000 * 2 ** Math.min(row.attempts, 6))
            store.retry(row.seq, now() + delay)
            onError(error, delay)
            continue
        }
        store.accepted(row.seq)
    }
}

async function readJSON(request) {
    const chunks = []
    let size = 0
    for await (const chunk of request) {
        size += chunk.length
        if (size > 256 * 1024) throw { status: 413 }
        chunks.push(chunk)
    }
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) } catch { throw { status: 400 } }
}

function phoneJid(phone) {
    if (typeof phone !== 'string' || phone.length > 40) return null
    const raw = phone.trim()
    if (!/^\+?[\d ()-]+$/.test(raw)) return null
    const digits = raw.replace(/[+ ()-]/g, '')
    return /^[1-9]\d{7,14}$/.test(digits) ? digits + '@s.whatsapp.net' : null
}

export function gatewayServer({ token, adminToken, store, transport }) {
    const sendBearer = Buffer.from('Bearer ' + token)
    const adminBearer = adminToken?.trim() && adminToken !== token ? Buffer.from('Bearer ' + adminToken) : null
    const inflight = new Map()
    const respond = (res, code, payload) => {
        res.writeHead(code, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        res.end(JSON.stringify(payload))
    }
    return createServer(async (req, res) => {
        try {
            if (req.method === 'GET' && req.url === '/healthz') return respond(res, 200, { ok: true })
            if (req.method === 'GET' && req.url === '/readyz') {
                const ready = transport.ready()
                return respond(res, ready ? 200 : 503, { ready })
            }
            const status = req.method === 'GET' && req.url === '/internal/v1/admin/status'
            const reconnect = req.method === 'POST' && req.url === '/internal/v1/admin/reconnect'
            const test = req.method === 'POST' && req.url === '/internal/v1/admin/test'
            const send = req.method === 'POST' && req.url === '/internal/v1/send'
            if (!status && !reconnect && !test && !send) return respond(res, 404, { error: 'not_found' })
            const expected = send ? sendBearer : adminBearer
            if (!expected) return respond(res, 404, { error: 'not_found' })
            const actual = Buffer.from(req.headers.authorization ?? '')
            if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) return respond(res, 401, { error: 'unauthorized' })
            if (status) return respond(res, 200, transport.status())
            if (reconnect) return respond(res, 200, transport.reconnect())
            const { operationId, contactId, phone, text } = await readJSON(req) ?? {}
            const jid = test ? phoneJid(phone) : directJid(contactId)
            if (!jid || (!test && jid !== contactId) || typeof operationId !== 'string' || !operationId.trim() ||
                operationId.length > 256 || typeof text !== 'string' || !text.trim() || text.length > (test ? 4000 : 65536)) {
                return respond(res, 400, { error: 'invalid_message' })
            }
            const key = test ? 'admin-test:' + operationId : operationId
            const record = store.reserve(key, jid, text)
            if (record.conflict) return respond(res, 409, { error: 'operation_conflict' })
            if (!record.accepted) {
                if (!inflight.has(key)) {
                    if (!transport.ready()) return respond(res, 503, { error: 'whatsapp_offline' })
                    const sending = (async () => {
                        const id = await transport.send(jid, text, record.externalId)
                        if (id !== record.externalId) throw new Error('relay failed')
                        store.sent(key)
                    })().finally(() => inflight.delete(key))
                    inflight.set(key, sending)
                }
                try { await inflight.get(key) } catch { return respond(res, 503, { error: 'send_unconfirmed' }) }
            }
            return respond(res, 200, { externalId: record.externalId })
        } catch (error) {
            const status = error?.status ?? 500
            return respond(res, status, { error: status < 500 ? 'invalid_body' : 'gateway_error' })
        }
    })
}
