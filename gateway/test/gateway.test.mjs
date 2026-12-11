import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { normalizeMessageContent } from '@whiskeysockets/baileys'
import { TransportStore } from '../store.mjs'
import { drain, gatewayServer, receiveBatch } from '../service.mjs'

const pn = '551100000000@s.whatsapp.net'
const lid = '12345@lid'
const other = '54321@lid'

function envelope(id, remoteJid, conversation, fields = {}) {
    return { key: { id, remoteJid, ...fields }, message: { conversation } }
}

async function serve(t, store, transport) {
    const server = gatewayServer({ token: 'test', store, transport })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(() => new Promise(resolve => server.close(resolve)))
    return 'http://127.0.0.1:' + server.address().port
}

test('keeps accepted incoming IDs across restart and retries by contact in order', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'sintonia-wa-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'transport.sqlite')
    let store = new TransportStore(path)
    const batch = [
        envelope('skip1', 'status@broadcast', 'status'), envelope('skip2', '9876@g.us', 'grupo'),
        envelope('skip3', pn, 'enviado', { fromMe: true }), envelope('skip4', pn, '   '),
        envelope('b', pn, 'segunda'),
        { key: { id: 'c', remoteJid: other }, message: { ephemeralMessage: { message: { extendedTextMessage: { text: 'outra' } } } } },
        envelope('a', pn, 'primeira duplicada')
    ]
    receiveBatch(store, { type: 'append', messages: [envelope('a', lid, 'primeira', { remoteJidAlt: pn })] }, normalizeMessageContent)
    receiveBatch(store, { type: 'notify', messages: batch }, normalizeMessageContent)
    const forwarded = []
    await drain(store, async msg => {
        forwarded.push(msg.externalId)
        if (msg.externalId === 'a') throw new Error('backend unavailable')
    }, () => 100)
    assert.deepEqual(forwarded, ['a', 'c'])
    store.close()
    store = new TransportStore(path)
    t.after(() => store.close())
    const retried = []
    await drain(store, msg => retried.push(msg), () => 1100)
    assert.deepEqual(retried, [
        { externalId: 'a', contactId: pn, text: 'primeira' }, { externalId: 'b', contactId: pn, text: 'segunda' }
    ])
    receiveBatch(store, { type: 'notify', messages: batch }, normalizeMessageContent)
    assert.equal(store.next(999999), undefined)
})

test('links a new phone alias to an existing LID conversation', t => {
    const store = new TransportStore(':memory:')
    t.after(() => store.close())
    receiveBatch(store, { type: 'notify', messages: [
        envelope('1', '12345:4@lid', 'oi'), envelope('2', pn, 'voltei', { remoteJidAlt: lid }), envelope('3', pn, 'de novo')
    ] }, normalizeMessageContent)
    for (const id of ['1', '2', '3']) {
        const row = store.next(0)
        assert.equal(row.externalId, id)
        assert.equal(row.contactId, lid)
        store.accepted(row.seq)
    }
})

const send = (url, message, token = 'test') => fetch(url + '/internal/v1/send', {
    method: 'POST', headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    body: JSON.stringify(message)
})

test('requires credentials, reports offline, and returns the same receipt across a restart', async t => {
    const dir = mkdtempSync(join(tmpdir(), 'sintonia-wa-out-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    const path = join(dir, 'transport.sqlite')
    let ready = false
    let fail = true
    const calls = []
    const transport = {
        ready: () => ready,
        async send(jid, text, id) {
            calls.push({ jid, text, id })
            await new Promise(resolve => setTimeout(resolve, 10))
            if (fail) throw new Error('lost connection after relay')
            return id
        }
    }
    const msg = { operationId: 'op-1', contactId: pn, text: 'mensagem' }
    const store = new TransportStore(path)
    const url = await serve(t, store, transport)
    assert.equal((await fetch(url + '/healthz')).status, 200)
    assert.equal((await fetch(url + '/readyz')).status, 503)
    assert.equal((await send(url, msg, 'invalid')).status, 401)
    assert.equal((await send(url, { ...msg, contactId: '123@g.us' })).status, 400)
    assert.equal((await send(url, msg)).status, 503)
    ready = true
    assert.equal((await fetch(url + '/readyz')).status, 200)
    assert.equal((await send(url, msg)).status, 503)
    fail = false
    const replies = await Promise.all([send(url, msg), send(url, msg)])
    for (const reply of replies) {
        assert.equal(reply.status, 200)
        assert.deepEqual(await reply.json(), { externalId: calls[0].id })
    }
    assert.equal(calls.length, 2)
    assert.equal(calls[0].id, calls[1].id)
    assert.equal((await send(url, { ...msg, text: 'diferente' })).status, 409)
    store.close()
    const reopened = new TransportStore(path)
    t.after(() => reopened.close())
    ready = false
    const afterRestart = await serve(t, reopened, transport)
    const duplicate = await send(afterRestart, msg)
    assert.equal(duplicate.status, 200)
    assert.deepEqual(await duplicate.json(), { externalId: calls[0].id })
    assert.equal(calls.length, 2)
})

test('isolates a permanently invalid message and delivers the next text from the same contact', async t => {
    const store = new TransportStore(':memory:')
    t.after(() => store.close())
    const tooLong = 'a'.repeat(5000)
    receiveBatch(store, { type: 'notify', messages: [
        envelope('large', pn, tooLong), envelope('valid', pn, 'nova solicitação')
    ] }, normalizeMessageContent)
    const forwarded = []
    await drain(store, msg => {
        if (msg.externalId === 'large') throw Object.assign(new Error('invalid'), { status: 400 })
        forwarded.push(msg.externalId)
    })
    assert.deepEqual(forwarded, ['valid'])
    assert.equal(store.db.prepare('SELECT body FROM rejected_inbox').get().body, tooLong)
})
