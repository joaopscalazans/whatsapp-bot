import { createServer } from 'node:http'
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import QRCode from 'qrcode'
import { createOperations } from './operations.mjs'

const files = new Map([
    ['/', ['index.html', 'text/html; charset=utf-8']],
    ['/admin.js', ['admin.js', 'text/javascript; charset=utf-8']],
    ['/operations.js', ['operations.js', 'text/javascript; charset=utf-8']],
    ['/nps.js', ['nps.js', 'text/javascript; charset=utf-8']],
    ['/attendant.js', ['attendant.js', 'text/javascript; charset=utf-8']],
    ['/admin.css', ['admin.css', 'text/css; charset=utf-8']],
    ['/mark.svg', ['mark.svg', 'image/svg+xml']],
    ['/fonts/dm-sans.woff2', ['fonts/dm-sans.woff2', 'font/woff2']],
])
const sessionLifetime = 4 * 60 * 60 * 1000
const cookieName = 'sintonia_wa_admin'
function cookie(value, seconds) {
    return cookieName + '=' + value + '; HttpOnly; SameSite=Strict; Path=/admin; Max-Age=' + seconds
}
function hash(value) {
    return createHash('sha256').update(value).digest()
}
function passwordHash(directory) {
    const file = join(directory, 'password')
    try {
        writeFileSync(file, randomBytes(24).toString('base64url') + '\n', { mode: 0o600, flag: 'wx' })
    } catch (error) {
        if (error.code !== 'EEXIST') throw error
    }
    const password = readFileSync(file, 'utf8').trim()
    if (!password) throw new Error('Senha administrativa ausente.')
    return hash(password)
}
function reject(status, message) {
    return Object.assign(new Error(message), { status })
}
function json(res, status, body) {
    res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' })
    res.end(JSON.stringify(body))
}
async function readObject(req) {
    if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json')
        throw reject(415, 'Envie o formulário em JSON.')
    const chunks = []
    let total = 0
    for await (const chunk of req) {
        total += chunk.length
        if (total > 32 * 1024) throw reject(413, 'O formulário ultrapassa o tamanho permitido.')
        chunks.push(chunk)
    }
    try {
        const body = JSON.parse(Buffer.concat(chunks).toString())
        if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error()
        return body
    } catch {
        throw reject(400, 'Formulário inválido.')
    }
}
function phone(value) {
    if (typeof value !== 'string' || value.length > 40) throw reject(400, 'Informe um número com DDI.')
    const normalized = value
        .trim()
        .replace(/[\s().-]/g, '')
        .replace(/^\+/, '')
    if (!/^[1-9]\d{7,14}$/.test(normalized)) throw reject(400, 'Informe o DDI e o número de teste.')
    return '+' + normalized
}
function checkOrigin(req) {
    const host = req.headers.host || ''
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/i.test(host))
        throw reject(403, 'Acesso permitido apenas pela origem local.')
    if (req.method === 'GET' || req.method === 'HEAD') return
    const site = req.headers['sec-fetch-site']
    if (
        (req.headers.origin && req.headers.origin !== 'http://' + host) ||
        (site && site !== 'same-origin' && site !== 'none')
    )
        throw reject(403, 'Origem do formulário recusada.')
}

export function adminServer({ directory, gatewayUrl, gatewayToken, backendUrl, monitorToken, settingsToken, aiUrl, backendHealthUrl }) {
    if (!gatewayToken?.trim()) throw new Error('Token administrativo do gateway ausente.')
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const credential = passwordHash(directory)
    const db = new DatabaseSync(join(directory, 'settings.sqlite'))
    db.exec(
        "CREATE TABLE IF NOT EXISTS settings(id INTEGER PRIMARY KEY CHECK(id=1), test_phone TEXT NOT NULL); INSERT OR IGNORE INTO settings VALUES(1,'')",
    )
    const sessions = new Map()
    const failures = []
    let lastQR, lastImage
    function sessionId(req) {
        const value = /(?:^|;\s*)sintonia_wa_admin=([A-Za-z0-9_-]{43})(?:;|$)/.exec(
            req.headers.cookie || '',
        )?.[1]
        return value && hash(value).toString('hex')
    }
    async function gateway(action, body) {
        let reply
        try {
            reply = await fetch(new URL('/internal/v1/admin/' + action, gatewayUrl), {
                method: body === undefined ? 'GET' : 'POST',
                headers: { authorization: 'Bearer ' + gatewayToken, 'content-type': 'application/json' },
                body: body === undefined ? undefined : JSON.stringify(body),
                redirect: 'error',
                signal: AbortSignal.timeout(action === 'test' ? 15000 : 5000),
            })
            if (reply.ok) return await reply.json()
            await reply.body?.cancel()
        } catch {}
        if (reply?.status === 409)
            throw reject(409, 'Este teste já foi solicitado com dados diferentes.')
        if (reply?.status === 400 || reply?.status === 422)
            throw reject(400, 'O gateway recusou os dados do teste.')
        throw reject(
            503,
            action === 'test'
                ? 'Envio sem confirmação. Confira a conexão antes de tentar novamente.'
                : 'Gateway indisponível.',
        )
    }
    async function conversations(suffix, query) {
        if (!backendUrl || !monitorToken) throw reject(503, 'Monitor de conversas indisponível.')
        const url = new URL('/internal/v1/monitor/conversations' + suffix, backendUrl)
        const filters = suffix ? ['before', 'limit'] : ['stage', 'offset', 'limit']
        for (const filter of filters)
            if (query.has(filter)) url.searchParams.set(filter, query.get(filter))
        let response
        try {
            response = await fetch(url, {
                headers: { authorization: 'Bearer ' + monitorToken },
                redirect: 'error',
                signal: AbortSignal.timeout(5000),
            })
            if (response.ok) return await response.json()
            await response.body?.cancel()
        } catch {}
        if (response?.status === 400) throw reject(400, 'Filtro ou paginação inválidos.')
        if (response?.status === 404 && suffix) throw reject(404, 'Protocolo não encontrado.')
        throw reject(503, 'O backend de conversas está indisponível.')
    }
    async function status(action) {
        let current
        try {
            current = await gateway(action, action === 'reconnect' ? {} : undefined)
        } catch (error) {
            if (action === 'reconnect') throw error
            current = { state: 'unavailable' }
        }
        const state = ['awaiting_qr', 'connected', 'disconnected', 'connecting'].includes(current?.state)
            ? current.state
            : 'unavailable'
        const result = { state }
        if (state === 'connected' && typeof current.account === 'string')
            result.account = current.account
        if (
            state === 'awaiting_qr' &&
            typeof current.qr === 'string' &&
            current.qr.length > 0 &&
            current.qr.length <= 2048
        ) {
            if (current.qr !== lastQR) {
                const image = await QRCode.toDataURL(current.qr, { margin: 4, width: 300 })
                lastQR = current.qr
                lastImage = image
            }
            result.qrImage = lastImage
        } else {
            lastQR = lastImage = undefined
        }
        return result
    }
    const operations = createOperations({ backendUrl, monitorToken, settingsToken, aiUrl, backendHealthUrl, gateway })
    const server = createServer(async (req, res) => {
        res.setHeader('Cache-Control', 'no-store')
        res.setHeader('Referrer-Policy', 'no-referrer')
        res.setHeader('X-Content-Type-Options', 'nosniff')
        res.setHeader(
            'Content-Security-Policy',
            "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
        )
        try {
            checkOrigin(req)
            const { pathname: path, searchParams } = new URL(req.url, 'http://localhost')
            if (req.method === 'GET' && path === '/healthz') return json(res, 200, { ok: true })
            if ((req.method === 'GET' || req.method === 'HEAD') && files.has(path)) {
                const [file, mime] = files.get(path)
                const bytes = await readFile(new URL('./public/' + file, import.meta.url))
                res.writeHead(200, { 'Content-Type': mime })
                return res.end(req.method === 'HEAD' ? undefined : bytes)
            }
            if (!path.startsWith('/admin/')) throw reject(404, 'Página não encontrada.')
            const id = sessionId(req)
            const now = Date.now()
            for (const [session, until] of sessions) if (until <= now) sessions.delete(session)
            if (req.method === 'GET' && path === '/admin/session')
                return json(res, 200, { authenticated: sessions.has(id) })
            if (req.method === 'POST' && path === '/admin/login') {
                const { password } = await readObject(req)
                while (failures.length && failures[0] <= now - 60000) failures.shift()
                if (failures.length >= 8) {
                    res.setHeader('Retry-After', '60')
                    throw reject(429, 'Muitas tentativas. Aguarde um minuto.')
                }
                if (typeof password !== 'string' || !timingSafeEqual(hash(password), credential)) {
                    failures.push(now)
                    throw reject(401, 'Senha incorreta.')
                }
                failures.length = 0
                const token = randomBytes(32).toString('base64url')
                sessions.delete(id)
                sessions.set(hash(token).toString('hex'), now + sessionLifetime)
                res.setHeader('Set-Cookie', cookie(token, sessionLifetime / 1000))
                return json(res, 200, { authenticated: true })
            }
            if (!sessions.has(id)) throw reject(401, 'Entre com a senha administrativa.')
            if (req.method === 'GET' && path === '/admin/overview')
                return json(res, 200, await operations.overview())
            if (path === '/admin/runtime-settings') {
                if (req.method === 'GET') return json(res, 200, await operations.settings())
                if (req.method === 'PATCH') return json(res, 200, await operations.settings(await readObject(req)))
            }
            if (path === '/admin/attendant') {
                if (req.method === 'GET') return json(res, 200, await operations.attendant())
                if (req.method === 'PUT') return json(res, 200, await operations.attendant('PUT', await readObject(req)))
                if (req.method === 'DELETE') return json(res, 200, await operations.attendant('DELETE'))
            }
            if (req.method === 'GET' && path === '/admin/nps')
                return json(res, 200, await operations.nps(searchParams))
            if (req.method === 'GET' && path === '/admin/nps/export.csv') {
                const file = await operations.npsCsv(searchParams)
                res.writeHead(200, {
                    'Content-Type': 'text/csv; charset=utf-8',
                    'Content-Disposition': 'attachment; filename="' + file.name + '"',
                })
                // BOM para o Excel reconhecer UTF-8 ao abrir o arquivo.
                return res.end('\uFEFF' + file.body)
            }
            if (req.method === 'GET' && path === '/admin/conversations')
                return json(res, 200, await conversations('', searchParams))
            const closing = /^\/admin\/conversations\/([a-zA-Z0-9_-]{1,128})\/(survey\/)?close$/.exec(path)
            if (req.method === 'POST' && closing)
                return json(res, 200, await operations.closeConversation(closing[1], Boolean(closing[2])))
            const detail = /^\/admin\/conversations\/([a-zA-Z0-9_-]{1,128})$/.exec(path)
            if (req.method === 'GET' && detail)
                return json(res, 200, await conversations('/' + detail[1], searchParams))
            if (req.method === 'POST' && path === '/admin/logout') {
                sessions.delete(id)
                res.setHeader('Set-Cookie', cookie('', 0))
                return json(res, 200, { authenticated: false })
            }
            if (req.method === 'GET' && path === '/admin/status')
                return json(res, 200, await status('status'))
            if (req.method === 'POST' && path === '/admin/reconnect')
                return json(res, 200, await status('reconnect'))
            if (req.method === 'GET' && path === '/admin/settings')
                return json(res, 200, {
                    testPhone: db.prepare('SELECT test_phone FROM settings WHERE id=1').get().test_phone,
                })
            if (req.method === 'PUT' && path === '/admin/settings') {
                const { testPhone } = await readObject(req)
                const value = testPhone === '' ? '' : phone(testPhone)
                db.prepare('UPDATE settings SET test_phone=? WHERE id=1').run(value)
                return json(res, 200, { testPhone: value })
            }
            if (req.method === 'POST' && path === '/admin/test') {
                const { phone: target, text, operationId } = await readObject(req)
                if (
                    typeof text !== 'string' ||
                    !text.trim() ||
                    text.length > 4000 ||
                    typeof operationId !== 'string' ||
                    !/^[\w.-]{1,100}$/.test(operationId)
                )
                    throw reject(
                        400,
                        'Informe uma mensagem de até 4.000 caracteres e um identificador de envio.',
                    )
                const ack = await gateway('test', {
                    phone: phone(target),
                    text: text.trim(),
                    operationId,
                })
                if (!ack?.externalId) throw reject(503, 'O gateway ainda não confirmou o teste.')
                return json(res, 200, { externalId: ack.externalId })
            }
            throw reject(404, 'Rota não encontrada.')
        } catch (error) {
            json(res, error.status || 500, {
                message: error.status ? error.message : 'Falha ao processar a solicitação.',
            })
        }
    })
    server.on('close', () => db.close())
    return server
}
if (import.meta.main) {
    const server = adminServer({
        directory: process.env.DATA_DIR || '/data',
        backendUrl: process.env.BACKEND_URL || 'http://api:8080',
        aiUrl: process.env.AI_URL || 'http://ai:8080',
        backendHealthUrl: process.env.BACKEND_HEALTH_URL || 'http://api:8081/actuator/health',
        settingsToken: process.env.WA_SETTINGS_TOKEN_FILE
            ? readFileSync(process.env.WA_SETTINGS_TOKEN_FILE, 'utf8').trim()
            : undefined,
        monitorToken: process.env.WA_MONITOR_TOKEN_FILE
            ? readFileSync(process.env.WA_MONITOR_TOKEN_FILE, 'utf8').trim()
            : undefined,
        gatewayUrl: process.env.WHATSAPP_URL || 'http://whatsapp:8080',
        gatewayToken: readFileSync(process.env.WA_ADMIN_TOKEN_FILE, 'utf8').trim(),
    })
    server.listen(8080, '0.0.0.0')
    process.once('SIGTERM', () => server.close())
}
