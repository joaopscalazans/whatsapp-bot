import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AuthSession } from '../auth-session.mjs'
import { EventEmitter } from 'node:events'
import { setImmediate as nextTick } from 'node:timers/promises'
import { test } from 'node:test'
import { whatsappConnection } from '../connection.mjs'
import { gatewayServer } from '../service.mjs'
import { TransportStore } from '../store.mjs'

async function setup(t, { adminToken = 'admin-test-secret', authRoot } = {}) {
    if (!authRoot) {
        authRoot = mkdtempSync(join(tmpdir(), 'wa-admin-'))
        t.after(() => rmSync(authRoot, { recursive: true, force: true }))
    }
    const sockets = []
    const deliveries = []
    const store = new TransportStore(':memory:')
    const connection = whatsappConnection({
        loggedOutCode: 401,
        authSession: new AuthSession(authRoot),
        onMessage() {},
        onQr() {},
        openSocket(path) {
            const socket = {
                authDir: path,
                ev: new EventEmitter(),
                user: { id: '5511999991111:9@s.whatsapp.net' },
                async sendMessage(jid, body, options) {
                    deliveries.push({ jid, text: body.text, id: options.messageId })
                    await nextTick()
                    return { key: { id: options.messageId } }
                },
                async end() {}
            }
            sockets.push(socket)
            return socket
        }
    })
    const server = gatewayServer({ token: 'demo', adminToken, store, transport: connection })
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
    t.after(async () => {
        await connection.stop()
        await new Promise(resolve => server.close(resolve))
        store.close()
    })
    const base = 'http://127.0.0.1:' + server.address().port
    const request = (name, input, token = 'admin-test-secret') => fetch(
        base + '/internal/v1/admin/' + name,
        { method: name === 'status' ? 'GET' : 'POST',
            headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
            body: input === undefined ? undefined : JSON.stringify(input) }
    )
    return { sockets, deliveries, request, connection, base }
}

test('admin status, transient QR and reconnect require auth and preserve one active socket', async t => {
    const { sockets, request, base } = await setup(t)
    for (const path of ['status', 'reconnect', 'test']) {
        assert.equal((await request(path, undefined, 'incorrect')).status, 401)
        assert.equal((await request(path, undefined, 'demo')).status, 401)
    }
    const refused = await fetch(base + '/internal/v1/send', {
        method: 'POST', headers: { authorization: 'Bearer admin-test-secret', 'content-type': 'application/json' },
        body: JSON.stringify({ operationId: 'x', contactId: '5511999992222@s.whatsapp.net', text: 'teste' })
    })
    assert.equal(refused.status, 401)
    assert.deepEqual(await (await request('status')).json(), { state: 'disconnected' })
    await Promise.all([request('reconnect'), request('reconnect')])
    assert.equal(sockets.length, 1)
    assert.deepEqual(await (await request('status')).json(), { state: 'connecting' })
    const ev = sockets[0].ev
    ev.emit('connection.update', { qr: 'primeiro-qr-falso' })
    ev.emit('connection.update', { qr: 'qr-substituto-falso' })
    const qr = await request('status')
    assert.equal(qr.headers.get('cache-control'), 'no-store')
    assert.deepEqual(await qr.json(), { state: 'awaiting_qr', qr: 'qr-substituto-falso' })
    assert.deepEqual(await (await request('reconnect')).json(), { state: 'awaiting_qr', qr: 'qr-substituto-falso' })
    ev.emit('connection.update', { isNewLogin: true })
    assert.deepEqual(await (await request('status')).json(), { state: 'connecting' })
    ev.emit('connection.update', { connection: 'open' })
    assert.deepEqual(await (await request('reconnect')).json(), { state: 'connected', account: '+5511999991111' })
    assert.equal(sockets.length, 1)
    ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } })
    assert.deepEqual(await (await request('status')).json(), { state: 'disconnected', reason: 'logged_out' })
    assert.deepEqual(await (await request('reconnect')).json(), { state: 'connecting' })
    assert.equal(sockets.length, 2)
    ev.emit('connection.update', { qr: 'evento-de-socket-antigo' })
    assert.deepEqual(await (await request('status')).json(), { state: 'connecting' })
})

test('admin test validates the explicit destination and uses durable idempotent sending', async t => {
    const { sockets, deliveries, request } = await setup(t)
    const msg = { phone: '+55 (11) 99999-2222', text: 'Teste simulado', operationId: 'admin-1' }
    for (const phone of ['', '55', '005511999992222', '5511999992222@lid', 'abc5511', '+55+11', null]) {
        assert.equal((await request('test', { ...msg, phone })).status, 400)
    }
    assert.equal((await request('test', { ...msg, text: ' ' })).status, 400)
    assert.equal((await request('test', { ...msg, operationId: '' })).status, 400)
    assert.equal((await request('test', msg)).status, 503)
    assert.equal(deliveries.length, 0)
    await request('reconnect')
    sockets[0].ev.emit('connection.update', { connection: 'open' })
    const attempts = await Promise.all([request('test', msg), request('test', { ...msg, phone: '5511999992222' })])
    const receipt = await attempts[0].json()
    for (const reply of attempts) assert.equal(reply.status, 200)
    assert.deepEqual(await attempts[1].json(), receipt)
    assert.deepEqual(deliveries, [{ jid: '5511999992222@s.whatsapp.net', text: msg.text, id: receipt.externalId }])
    assert.equal((await request('test', { ...msg, phone: '5511988888888' })).status, 409)
    sockets[0].ev.emit('connection.update', { connection: 'close' })
    assert.deepEqual(await (await request('test', msg)).json(), receipt)
    assert.equal(deliveries.length, 1)
})

test('admin routes stay disabled without a separate secret', async t => {
    for (const adminToken of ['', 'demo']) {
        const { request } = await setup(t, { adminToken })
        for (const path of ['status', 'reconnect', 'test']) {
            assert.equal((await request(path, undefined, 'demo')).status, 404)
        }
    }
})

test('a revoked session waits across restart for an explicit new pairing; a network failure reuses its keys', async t => {
    const data = mkdtempSync(join(tmpdir(), 'wa-pairing-'))
    t.after(() => rmSync(data, { recursive: true, force: true }))
    const authRoot = join(data, 'auth')
    mkdirSync(authRoot)
    writeFileSync(join(authRoot, 'creds.json'), 'credencial simulada')
    const spool = new TransportStore(join(data, 'transport.sqlite'))
    t.after(() => spool.close())
    spool.enqueue({ jid: '123@lid', alternateJid: null, externalId: 'durable', text: 'aguardando backend' })

    const first = await setup(t, { authRoot })
    first.connection.start()
    await nextTick()
    assert.equal(first.sockets[0].authDir, authRoot)
    first.sockets[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 408 } } } })
    await first.request('reconnect')
    assert.equal(first.sockets[1].authDir, authRoot)
    first.sockets[1].ev.emit('connection.update', { connection: 'close', lastDisconnect: { error: { output: { statusCode: 401 } } } })
    await first.connection.stop()

    const restarted = await setup(t, { authRoot })
    assert.deepEqual(restarted.connection.start(), { state: 'disconnected', reason: 'logged_out' })
    await nextTick()
    assert.equal(restarted.sockets.length, 0)
    await Promise.all([restarted.request('reconnect'), restarted.request('reconnect')])
    assert.equal(restarted.sockets.length, 1)
    const fresh = restarted.sockets[0]
    assert.notEqual(fresh.authDir, authRoot)
    assert.equal(existsSync(join(fresh.authDir, 'creds.json')), false)
    fresh.ev.emit('connection.update', { qr: 'nova-sessao-ficticia' })
    assert.deepEqual(await (await restarted.request('status')).json(), { state: 'awaiting_qr', qr: 'nova-sessao-ficticia' })
    // Verify the old socket's files and the independent transport database survived.
    assert.equal(readFileSync(join(authRoot, 'creds.json'), 'utf8'), 'credencial simulada')
    assert.equal(spool.next(Date.now()).externalId, 'durable')
    assert.equal(new AuthSession(authRoot).path, fresh.authDir)
})
