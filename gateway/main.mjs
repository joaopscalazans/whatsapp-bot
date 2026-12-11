import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import makeWASocket, { DisconnectReason, normalizeMessageContent, useMultiFileAuthState } from '@whiskeysockets/baileys'
import qrcode from 'qrcode-terminal'
import pino from 'pino'
import { TransportStore } from './store.mjs'
import { AuthSession } from './auth-session.mjs'
import { whatsappConnection } from './connection.mjs'
import { drain, gatewayServer, receiveBatch } from './service.mjs'

const dataDir = process.env.DATA_DIR || '/data'
const authDir = process.env.AUTH_DIR || join(dataDir, 'auth')
const token = process.env.INTERNAL_TOKEN || (process.env.INTERNAL_TOKEN_FILE && readFileSync(process.env.INTERNAL_TOKEN_FILE, 'utf8').trim())
const adminToken = process.env.WA_ADMIN_TOKEN_FILE ? readFileSync(process.env.WA_ADMIN_TOKEN_FILE, 'utf8').trim() : ''
if (!token?.trim() || !process.env.BACKEND_URL) throw new Error('Configure BACKEND_URL e INTERNAL_TOKEN ou INTERNAL_TOKEN_FILE.')
const incomingURL = new URL('/internal/v1/whatsapp/messages', process.env.BACKEND_URL)
mkdirSync(dataDir, { recursive: true, mode: 0o700 })
mkdirSync(authDir, { recursive: true, mode: 0o700 })
const store = new TransportStore(join(dataDir, 'transport.sqlite'))
const silentLogger = pino({ level: 'silent' })
let stopping = false
let drainTask
const transport = whatsappConnection({
    loggedOutCode: DisconnectReason.loggedOut,
    authSession: new AuthSession(authDir),
    onQr(qr) {
        if (!adminToken || adminToken === token) qrcode.generate(qr, { small: true })
    },
    onMessage(event) {
        receiveBatch(store, event, normalizeMessageContent)
        pump()
    },
    async openSocket(activeAuthDir) {
        const { state, saveCreds } = await useMultiFileAuthState(activeAuthDir)
        const socket = makeWASocket({
            auth: state, logger: silentLogger, syncFullHistory: false,
            shouldSyncHistoryMessage: () => false, markOnlineOnConnect: false
        })
        socket.ev.on('creds.update', () => {
            void saveCreds().catch(() => console.error('Falha ao persistir a sessão do WhatsApp.'))
        })
        return socket
    }
})

async function forward(message) {
    const response = await fetch(incomingURL, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify(message),
        signal: AbortSignal.timeout(15_000),
        redirect: 'error'
    })
    await response.body?.cancel()
    if (!response.ok) throw Object.assign(new Error('backend HTTP ' + response.status), { status: response.status })
}
function pump() {
    if (stopping || drainTask) return
    drainTask = drain(store, forward, Date.now, () => !stopping, (error, delay) => {
        if (delay === null) {
            console.error('Entrada rejeitada e preservada em rejected_inbox (%s).', error.message)
            return
        }
        console.warn('Backend indisponível. Nova tentativa em %d ms (%s).', delay, error.message)
    }).catch(() => {
        console.error('Falha ao acessar a fila de entrada.')
    }).finally(() => { drainTask = null })
}

const server = gatewayServer({ token, adminToken, store, transport })
server.listen(Number(process.env.PORT || 8080), '0.0.0.0', () => console.log('Gateway HTTP iniciado.'))
const ticker = setInterval(pump, 1000)
pump()
transport.start()

async function shutdown() {
    if (stopping) return
    stopping = true
    clearInterval(ticker)
    const closed = new Promise(resolve => server.close(resolve))
    await transport.stop()
    await Promise.all([closed, drainTask])
    store.close()
}
process.once('SIGINT', () => void shutdown())
process.once('SIGTERM', () => void shutdown())
