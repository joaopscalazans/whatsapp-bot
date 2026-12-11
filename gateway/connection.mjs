import { directJid } from './service.mjs'

// The QR is transient. Never store it or return it after pairing or disconnect.
export function whatsappConnection({ openSocket, onMessage, onQr, loggedOutCode, authSession }) {
    let socket
    const disconnected = () => authSession.revoked ? { state: 'disconnected', reason: 'logged_out' } : { state: 'disconnected' }
    let phase = disconnected()
    let opening
    let retryTimer
    let backoff = 1000
    let stopped = false

    function scheduleReconnect() {
        if (stopped || retryTimer || authSession.revoked) return
        retryTimer = setTimeout(() => connect(false), backoff)
        backoff = Math.min(backoff * 2, 30_000)
    }

    function attach(next) {
        if (stopped) return next.end(undefined)
        socket = next
        next.ev.on('messages.upsert', event => {
            if (socket === next && !stopped) onMessage(event)
        })
        next.ev.on('connection.update', ({ connection, lastDisconnect, qr, isNewLogin }) => {
            if (socket !== next || stopped) return
            if (connection === 'close') {
                socket = undefined
                if (lastDisconnect?.error?.output?.statusCode === loggedOutCode) {
                    try { authSession.revoke() } catch { console.error('Falha ao registrar a desvinculação local do WhatsApp.') }
                }
                phase = disconnected()
                scheduleReconnect()
                return
            }
            if (connection === 'open') {
                const account = directJid(next.user?.id)
                phase = account?.endsWith('@s.whatsapp.net')
                    ? { state: 'connected', account: '+' + account.split('@')[0] }
                    : { state: 'connected' }
                backoff = 1000
                return
            }
            if (qr) {
                phase = { state: 'awaiting_qr', qr }
                onQr(qr)
            } else if (isNewLogin) {
                phase = { state: 'connecting' }
            }
        })
    }

    function connect(explicit) {
        clearTimeout(retryTimer)
        retryTimer = undefined
        if (stopped || phase.state !== 'disconnected') return { ...phase }
        if (authSession.revoked) {
            if (!explicit) return { ...phase }
            authSession.renew()
            backoff = 1000
        }
        phase = { state: 'connecting' }
        opening = Promise.resolve().then(() => openSocket(authSession.path)).then(attach).catch(() => {
            phase = disconnected()
            console.error('Falha ao abrir a sessão do WhatsApp.')
            scheduleReconnect()
        })
        return { ...phase }
    }

    return {
        ready: () => phase.state === 'connected' && !stopped,
        status: () => ({ ...phase }),
        start: () => connect(false),
        reconnect: () => connect(true),
        async send(jid, text, messageId) {
            if (stopped || phase.state !== 'connected' || !socket) throw new Error('WhatsApp desconectado.')
            const message = await socket.sendMessage(jid, { text, linkPreview: null }, { messageId })
            return message?.key?.id
        },
        async stop() {
            stopped = true
            phase = { state: 'disconnected' }
            clearTimeout(retryTimer)
            await opening
            await socket?.end(undefined)
            socket = undefined
        }
    }
}
