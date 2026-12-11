import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { adminServer } from '../server.mjs'

async function listen(server) {
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    return 'http://127.0.0.1:' + server.address().port
}
async function close(server) {
    await new Promise((resolve) => server.close(resolve))
}
test('visão geral tolera falhas por serviço e configurações autenticadas nunca devolvem a chave', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'sintonia-ops-'))
    let configured = false,
        warning = 7,
        expires = 10,
        debounce = 3,
        surveyMinutes = 1440,
        fail = false
    const fakeKey = 'provider-only-fixture'
    const tokens = { monitor: 'monitor-fixture', settings: 'settings-fixture', gateway: 'gateway-fixture' }
    const requests = []
    const upstream = createServer(async (req, res) => {
        const { url, method } = req
        requests.push([url, method, req.headers.authorization])
        const body = []
        for await (const chunk of req) body.push(chunk)
        const value = body.length ? JSON.parse(Buffer.concat(body)) : {}
        let data
        if (fail && url !== '/internal/v1/admin/status') {
            res.statusCode = 503
            data = { detail: fakeKey }
        } else if (url === '/actuator/health') {
            data = { status: 'UP', details: fakeKey }
        } else if (url === '/healthz') {
            data = {
                status: 'ok',
                mode: 'openrouter',
                keySource: configured ? 'database' : 'environment',
                settingsStatus: 'ok',
                secret: fakeKey,
            }
        } else if (url === '/internal/v1/admin/settings') {
            assert.equal(req.headers.authorization, 'Bearer ' + tokens.settings)
            if (method === 'PATCH') {
                if ('openRouterKey' in value) {
                    if (value.openRouterKey !== null) assert.equal(value.openRouterKey, fakeKey)
                    configured = value.openRouterKey !== null
                }
                warning = value.warningMinutes ?? warning
                expires = value.expirationMinutes ?? expires
                debounce = value.messageDebounceSeconds ?? debounce
                surveyMinutes = value.surveyTimeoutMinutes ?? surveyMinutes
            }
            data = {
                warningMinutes: warning,
                expirationMinutes: expires,
                messageDebounceSeconds: debounce,
                surveyTimeoutMinutes: surveyMinutes,
                openRouterKeyConfigured: configured,
                openRouterKey: fakeKey,
            }
        } else if (url === '/internal/v1/monitor/report') {
            assert.equal(req.headers.authorization, 'Bearer ' + tokens.monitor)
            data = {
                stages: { bot: 1, queue: 2, human: 3, nps: 4, closed: 5 },
                ai: { pendingTurns: 1, failedTurns: 2 },
                delivery: { pending: 3, failed: 4 },
                recentActivity: [
                    { kind: 'message.sent', conversationId: 'protocol-7', createdAt: 1, text: fakeKey },
                ],
                extra: fakeKey,
            }
        } else if (url === '/internal/v1/admin/status') {
            assert.equal(req.headers.authorization, 'Bearer ' + tokens.gateway)
            data = { state: 'awaiting_qr', qr: fakeKey }
        } else {
            res.statusCode = 404
            data = {}
        }
        res.end(JSON.stringify(data))
    })
    const origin = await listen(upstream)
    const server = adminServer({
        directory,
        backendUrl: origin,
        backendHealthUrl: origin + '/actuator/health',
        aiUrl: origin,
        gatewayUrl: origin,
        settingsToken: tokens.settings,
        monitorToken: tokens.monitor,
        gatewayToken: tokens.gateway,
    })
    const host = await listen(server)
    t.after(async () => {
        await close(server)
        await close(upstream)
        await rm(directory, { recursive: true })
    })
    let cookie = ''
    const call = (path, method = 'GET', body, extra = {}) =>
        fetch(host + '/admin/' + path, {
            method,
            headers: { cookie, 'content-type': 'application/json', ...extra },
            body: body === undefined ? undefined : JSON.stringify(body),
        })
    for (const [resource, method] of [
        ['overview', 'GET'],
        ['runtime-settings', 'GET'],
        ['runtime-settings', 'PATCH'],
    ])
        assert.equal((await call(resource, method)).status, 401)
    assert.equal(requests.length, 0)
    const login = await call('login', 'POST', {
        password: (await readFile(join(directory, 'password'), 'utf8')).trim(),
    })
    cookie = login.headers.get('set-cookie').split(';')[0]
    assert.equal(
        (
            await call(
                'runtime-settings',
                'PATCH',
                { openRouterKey: fakeKey },
                { origin: 'http://outro.invalid' },
            )
        ).status,
        403,
    )
    for (const invalid of [
        { unknown: true },
        { warningMinutes: 8, expirationMinutes: 7 },
        { warningMinutes: 0 },
        { expirationMinutes: 10081 },
        { surveyTimeoutMinutes: 0 },
        { surveyTimeoutMinutes: 10081 },
        { surveyTimeoutMinutes: 1.3 },
        { messageDebounceSeconds: -1 },
        { messageDebounceSeconds: 121 },
        { messageDebounceSeconds: '3' },
        { messageDebounceSeconds: 0.5 },
        { openRouterKey: 'a b' },
        {},
    ])
        assert.equal((await call('runtime-settings', 'PATCH', invalid)).status, 400)
    assert.equal(requests.length, 0)
    const settings = async (body) => {
        const res = await call('runtime-settings', body ? 'PATCH' : 'GET', body)
        assert.equal(res.status, 200)
        const raw = await res.text()
        for (const sensitive of [fakeKey, ...Object.values(tokens)]) assert(!raw.includes(sensitive))
        return JSON.parse(raw)
    }
    const initial = await settings()
    assert.equal(initial.warningMinutes, 7)
    assert.equal(initial.messageDebounceSeconds, 3)
    assert.equal(initial.surveyTimeoutMinutes, 1440)
    assert.equal(initial.keySource, 'environment')
    const saved = await settings({ openRouterKey: fakeKey, warningMinutes: 8, expirationMinutes: 12 })
    assert.equal(saved.openRouterKeyConfigured, true)
    assert.equal(saved.keySource, 'database')
    assert.equal(saved.expirationMinutes, 12)
    const noWait = await settings({ messageDebounceSeconds: 0 })
    assert.deepEqual(noWait, { ...saved, messageDebounceSeconds: 0 })
    const shortSurvey = await settings({ surveyTimeoutMinutes: 1 })
    assert.deepEqual(shortSurvey, { ...noWait, surveyTimeoutMinutes: 1 })
    const maximum = await settings({ surveyTimeoutMinutes: 10080, messageDebounceSeconds: 120 })
    assert.deepEqual(maximum, { ...shortSurvey, surveyTimeoutMinutes: 10080, messageDebounceSeconds: 120 })
    assert.deepEqual(await settings(), maximum)
    assert.equal((await settings({ openRouterKey: null })).keySource, 'environment')
    const summary = await call('overview')
    const raw = await summary.text()
    assert(!raw.includes(fakeKey))
    const { services, report } = JSON.parse(raw)
    assert.equal(services.api, 'up')
    assert.equal(services.ai.keySource, 'environment')
    assert.equal(services.gateway, 'awaiting_qr')
    assert.equal(report.ai.failedTurns, 2)
    assert.equal(report.stages.nps, 4)
    assert.deepEqual(report.recentActivity, [
        { kind: 'message.sent', conversationId: 'protocol-7', createdAt: 1 },
    ])
    assert.ok(
        requests.filter(([path]) => ['/healthz', '/actuator/health'].includes(path)).every((req) => !req[2]),
    )
    fail = true
    const degraded = await (await call('overview')).json()
    assert.equal(degraded.services.api, 'down')
    assert.equal(degraded.services.ai.health, 'unavailable')
    assert.equal(degraded.services.gateway, 'awaiting_qr')
    assert.equal(degraded.report, null)
    const refused = await call('runtime-settings', 'PATCH', { openRouterKey: fakeKey })
    assert.equal(refused.status, 503)
    assert(!(await refused.text()).includes(fakeKey))
})

test('encerramento usa a credencial administrativa e projeta apenas o resultado confirmado', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'sintonia-admin-close-'))
    const calls = []
    const upstream = createServer((req, res) => {
        calls.push([req.method, req.url, req.headers.authorization])
        const match = /^\/internal\/v1\/admin\/conversations\/([A-Za-z0-9_-]+)\/(survey\/)?close$/.exec(req.url)
        if (!match) { res.writeHead(404); return res.end('{}') }
        const [, id, survey] = match
        const status = id === 'missing' ? 404 : id === 'offline' ? 503 : survey && id === 'active' ? 409 : 200
        res.writeHead(status, { 'content-type':'application/json' })
        res.end(JSON.stringify({id, status:id === 'incomplete' ? 'EM_IA' : 'ENCERRADA',
            closeReason:id === 'previous' ? 'IA' : 'ADMINISTRADOR', privateField:'fixture-secret',
            exitSurvey: survey && {state:id === 'pending' ? 'AGUARDANDO_NOTA' : id === 'previous' ? 'CONCLUIDA' : 'DISPENSADA', privateField:'fixture-secret'}}))
    })
    const backendUrl = await listen(upstream)
    const config = { directory, backendUrl, gatewayUrl:backendUrl, gatewayToken:'gateway-only', monitorToken:'read-only' }
    const server = adminServer({...config, settingsToken:'write-only'})
    const noWrite = adminServer(config)
    const [base, disabled] = await Promise.all([listen(server),listen(noWrite)])
    t.after(async () => {
        await Promise.all([close(server),close(noWrite),close(upstream)])
        await rm(directory,{ recursive:true })
    })
    const endpoint = '/admin/conversations/protocol-7/close'
    const password = (await readFile(join(directory,'password'),'utf8')).trim()
    async function login(url) {
        const res = await fetch(url + '/admin/login',{ method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({password}) })
        return res.headers.get('set-cookie').split(';')[0]
    }
    const post = (url, headers = {}) => fetch(url, {method:'POST',headers})
    assert.equal((await post(base+endpoint)).status,401)
    const cookie = await login(base)
    assert.equal((await post(base+endpoint,{cookie, origin:'http://invalid.test'})).status,403)
    assert.equal((await fetch(base+endpoint,{headers:{cookie}})).status,404)
    assert.equal((await post(disabled+endpoint,{cookie:await login(disabled)})).status,503)
    assert.equal(calls.length,0)
    assert.deepEqual(await (await post(base+endpoint,{cookie})).json(),
        {id:'protocol-7',status:'ENCERRADA',closeReason:'ADMINISTRADOR'})
    assert.deepEqual(calls[0], ['POST','/internal/v1/admin/conversations/protocol-7/close','Bearer write-only'])
    assert.equal((await (await post(base+endpoint.replace('protocol-7','previous'),{cookie})).json()).closeReason,'IA')
    for (const [id, code] of [['missing',404],['offline',503],['incomplete',503]]) {
        const res = await post(base+endpoint.replace('protocol-7',id),{cookie})
        assert.equal(res.status,code)
        assert.ok(!(await res.text()).includes('fixture-secret'))
    }
    const surveyEndpoint = '/admin/conversations/protocol-7/survey/close'
    assert.equal((await post(base+surveyEndpoint)).status,401)
    assert.equal((await post(base+surveyEndpoint,{cookie,origin:'http://invalid.test'})).status,403)
    assert.deepEqual(await (await post(base+surveyEndpoint,{cookie})).json(),
        {id:'protocol-7',status:'ENCERRADA',closeReason:'ADMINISTRADOR',exitSurvey:{state:'DISPENSADA'}})
    assert.deepEqual(calls.at(-1), ['POST','/internal/v1/admin/conversations/protocol-7/survey/close','Bearer write-only'])
    assert.equal((await (await post(base+surveyEndpoint.replace('protocol-7','previous'),{cookie})).json()).exitSurvey.state,'CONCLUIDA')
    for (const [id, code] of [['missing',404],['active',409],['pending',503]]) {
        const res = await post(base+surveyEndpoint.replace('protocol-7',id),{cookie})
        assert.equal(res.status,code)
        assert.ok(!(await res.text()).includes('fixture-secret'))
    }
    assert.ok(calls.every(([, , bearer])=>bearer === 'Bearer write-only'))
})

test('NPS repassa só filtros válidos com a credencial de leitura e projeta a resposta', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'sintonia-nps-'))
    const requests = []
    const upstream = createServer((req, res) => {
        const url = new URL(req.url, 'http://upstream')
        requests.push([url.pathname, url.search, req.headers.authorization])
        if (url.pathname === '/internal/v1/admin/nps/export.csv') {
            res.writeHead(200, {
                'content-type': 'text/csv; charset=utf-8',
                'content-disposition': 'attachment; filename="nps-2026-11-01-a-2026-11-30.csv"',
            })
            return res.end('protocolo,nota\na,10\n')
        }
        if (url.searchParams.get('from') === '2026-12-01') {
            res.writeHead(400, { 'content-type': 'application/json' })
            return res.end(JSON.stringify({ error: 'O início deve ser antes do fim.' }))
        }
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
            JSON.stringify({
                period: { from: '2026-11-01', to: '2026-11-30', timeZone: 'America/Sao_Paulo' },
                summary: { surveys: 3, asked: 3, answered: 2, promoters: 1, passives: 0, detractors: 1, nps: 0, averageScore: 6.5, responseRate: 0.667, comments: 1, secret: 'x' },
                byCloseReason: [{ closeReason: 'IA', summary: { answered: 2, nps: 0 } }],
                states: { CONCLUIDA: 2, EXPIRADA: 1, OUTRO: 9 },
                responses: { total: 1, offset: 0, limit: 25, items: [{ conversationId: 'p1', state: 'CONCLUIDA', score: 10, category: 'PROMOTOR', comment: 'Bom', closeReason: 'IA', intent: 'OUTROS', createdAt: 1, scoredAt: 2, contactId: 'segredo' }] },
            }),
        )
    })
    const origin = await listen(upstream)
    const server = adminServer({ directory, backendUrl: origin, monitorToken: 'monitor-fixture', gatewayUrl: origin, gatewayToken: 'g' })
    const host = await listen(server)
    t.after(async () => {
        await close(server)
        await close(upstream)
        await rm(directory, { recursive: true })
    })
    assert.equal((await fetch(host + '/admin/nps')).status, 401)
    const login = await fetch(host + '/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: (await readFile(join(directory, 'password'), 'utf8')).trim() }),
    })
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const get = (path) => fetch(host + '/admin/' + path, { headers: { cookie } })

    const report = await get('nps?from=2026-11-01&to=2026-11-30&limit=25&evil=1')
    assert.equal(report.status, 200)
    const body = await report.json()
    assert.equal(body.summary.nps, 0)
    assert.equal(body.summary.secret, undefined)
    assert.equal(body.states.EXPIRADA, 1)
    assert.equal(body.states.OUTRO, undefined)
    assert.equal(body.responses.items[0].contactId, undefined)
    assert.deepEqual(requests.at(-1), ['/internal/v1/admin/nps', '?from=2026-11-01&to=2026-11-30&limit=25', 'Bearer monitor-fixture'])

    assert.equal((await get('nps?from=01/11/2026')).status, 400)
    const reversed = await get('nps?from=2026-12-01&to=2026-11-01')
    assert.equal(reversed.status, 400)
    assert.equal((await reversed.json()).message, 'O início deve ser antes do fim.')

    const csv = await get('nps/export.csv?from=2026-11-01&to=2026-11-30&offset=5')
    assert.equal(csv.status, 200)
    assert.match(csv.headers.get('content-disposition'), /nps-2026-11-01-a-2026-11-30\.csv/)
    assert.deepEqual(Buffer.from(await csv.arrayBuffer()), Buffer.from('\uFEFFprotocolo,nota\na,10\n'))
    assert.equal(requests.at(-1)[1], '?from=2026-11-01&to=2026-11-30')
})

test('atendente do app usa a credencial de gestão, valida a senha e nunca devolve a senha', async (t) => {
    const directory = await mkdtemp(join(tmpdir(), 'sintonia-atendente-'))
    let account = null
    const seen = []
    const upstream = createServer(async (req, res) => {
        const chunks = []
        for await (const chunk of req) chunks.push(chunk)
        seen.push([req.method, req.url, req.headers.authorization])
        if (req.method === 'PUT') account = JSON.parse(Buffer.concat(chunks)).email
        if (req.method === 'DELETE') account = null
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ configured: account !== null, email: account, managedBy: 'admin', password: 'nunca' }))
    })
    const origin = await listen(upstream)
    const server = adminServer({ directory, backendUrl: origin, settingsToken: 'settings-fixture', gatewayUrl: origin, gatewayToken: 'g' })
    const host = await listen(server)
    t.after(async () => {
        await close(server)
        await close(upstream)
        await rm(directory, { recursive: true })
    })
    const login = await fetch(host + '/admin/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ password: (await readFile(join(directory, 'password'), 'utf8')).trim() }),
    })
    const cookie = login.headers.get('set-cookie').split(';')[0]
    const call = (method, body) =>
        fetch(host + '/admin/attendant', { method, headers: { cookie, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })

    assert.deepEqual(await (await call('GET')).json(), { configured: false, email: null, managedBy: 'admin' })
    assert.equal((await call('PUT', { email: 'ana@demo.local', password: 'curta' })).status, 400)
    assert.equal((await call('PUT', { email: 'sem-arroba', password: 'senha-de-teste-1' })).status, 400)
    assert.equal(seen.length, 1)
    const saved = await (await call('PUT', { email: ' ana@demo.local ', password: 'senha-de-teste-1' })).json()
    assert.deepEqual(saved, { configured: true, email: 'ana@demo.local', managedBy: 'admin' })
    assert.deepEqual(seen.at(-1), ['PUT', '/internal/v1/admin/attendant', 'Bearer settings-fixture'])
    assert.equal((await (await call('DELETE')).json()).configured, false)
})
