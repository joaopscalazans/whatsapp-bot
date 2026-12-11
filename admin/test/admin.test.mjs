import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer } from 'node:http'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { adminServer } from '../server.mjs'

test('área privada autentica, exibe QR, salva destino e executa testes só por ação explícita', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'sintonia-admin-'))
    const operations = []
    let state = 'awaiting_qr'
    const handler = createServer(async (req, res) => {
        assert.equal(req.headers.authorization, 'Bearer admin-fixture')
        const parts = []
        for await (const part of req) parts.push(part)
        const body = parts.length ? JSON.parse(Buffer.concat(parts)) : null
        operations.push([req.method, req.url, body])
        let result = { state }
        if (state === 'awaiting_qr') result.qr = 'qr-ficticio-para-teste'
        if (state === 'connected') result.account = '+550000000000'
        if (req.url.endsWith('/test')) {
            if (state !== 'connected') res.statusCode = 503
            else result = { externalId: 'gateway-123' }
        }
        res.setHeader('content-type', 'application/json')
        res.end(JSON.stringify(result))
    })
    const listen = async (server) => {
        server.listen(0, '127.0.0.1')
        await once(server, 'listening')
        return 'http://127.0.0.1:' + server.address().port
    }
    const close = async (server) => {
        if (server?.listening) {
            server.close()
            await once(server, 'close')
        }
    }
    let panel
    const gatewayUrl = await listen(handler)
    t.after(async () => {
        await close(panel)
        await close(handler)
        await rm(directory, { recursive: true })
    })
    async function start() {
        panel = adminServer({ directory, gatewayUrl, gatewayToken: 'admin-fixture' })
        return listen(panel)
    }
    let base = await start()
    let cookie
    const call = (path, method = 'GET', input, headers = {}) =>
        fetch(base + path, {
            method,
            headers: {
                ...(cookie ? { cookie } : {}),
                ...(input ? { 'content-type': 'application/json' } : {}),
                ...headers,
            },
            body: input ? JSON.stringify(input) : undefined,
        })
    const passfile = join(directory, 'password')
    const password = (await readFile(passfile, 'utf8')).trim()
    assert.equal((await stat(passfile)).mode & 0o777, 0o600)
    const login = async () => {
        const response = await call('/admin/login', 'POST', { password })
        assert.equal(response.status, 200)
        const header = response.headers.get('set-cookie')
        assert.match(header, /HttpOnly/)
        assert.match(header, /SameSite=Strict/)
        cookie = header.split(';')[0]
    }
    for (const [path, method] of [
        ['status', 'GET'],
        ['settings', 'GET'],
        ['reconnect', 'POST'],
        ['settings', 'PUT'],
        ['test', 'POST'],
    ])
        assert.equal((await call('/admin/' + path, method)).status, 401)
    assert.equal((await call('/admin/login', 'POST', { password: 'errada' })).status, 401)
    assert.equal(
        (await call('/admin/login', 'POST', { password }, { origin: 'http://outro.invalid' })).status,
        403,
    )
    assert.deepEqual(operations, [])
    await login()
    assert.deepEqual(await (await call('/admin/session')).json(), { authenticated: true })
    const status = await call('/admin/status')
    assert.equal(status.headers.get('cache-control'), 'no-store')
    const qr = await status.json()
    assert.equal(qr.state, 'awaiting_qr')
    assert.match(qr.qrImage, /^data:image\/png;base64,iVBORw/)
    assert.equal(qr.qr, undefined)
    await call('/admin/reconnect', 'POST', {})
    assert.deepEqual(operations.at(-1), ['POST', '/internal/v1/admin/reconnect', {}])
    const phone = '+5511000000000'
    assert.equal((await call('/admin/settings', 'PUT', { testPhone: 'abc' })).status, 400)
    assert.deepEqual(
        await (await call('/admin/settings', 'PUT', { testPhone: '+55 (11) 00000-0000' })).json(),
        { testPhone: phone },
    )
    const data = { phone, text: 'Mensagem sintética', operationId: 'teste-1' }
    assert.equal((await call('/admin/test', 'POST', data)).status, 503)
    state = 'connected'
    assert.deepEqual(await (await call('/admin/status')).json(), { state, account: '+550000000000' })
    assert.equal(
        (await call('/admin/test', 'POST', data, { 'sec-fetch-site': 'same-site' })).status,
        403,
    )
    assert.deepEqual(await (await call('/admin/test', 'POST', data)).json(), {
        externalId: 'gateway-123',
    })
    assert.deepEqual(operations.at(-1), ['POST', '/internal/v1/admin/test', data])
    const firstCookie = cookie
    await call('/admin/logout', 'POST', {})
    assert.equal((await call('/admin/status')).status, 401)
    await close(panel)
    base = await start()
    cookie = firstCookie
    assert.equal((await call('/admin/settings')).status, 401)
    await login()
    assert.deepEqual(await (await call('/admin/settings')).json(), { testPhone: phone })
    await close(handler)
    assert.deepEqual(await (await call('/admin/status')).json(), { state: 'unavailable' })
})
