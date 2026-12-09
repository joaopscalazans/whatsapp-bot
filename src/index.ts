import makeWASocket, {
    DisconnectReason,
    useMultiFileAuthState,
    
} from '@whiskeysockets/baileys'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

const { sendButtons } = require('gifted-btns')
import { Boom } from '@hapi/boom'
import qrcode from 'qrcode-terminal'


// ─── Conexão WhatsApp ──────────────────────────────────

async function connectToWhatsApp() {

    const { state } =
        await useMultiFileAuthState('auth_info_baileys')

    const sock = makeWASocket({
        auth: state
    })

    // ─── Eventos de conexão ────────────────────────────

    sock.ev.on('connection.update', (update) => {

        const { connection, lastDisconnect, qr } = update

        if (qr) {
            qrcode.generate(qr, { small: true })
        }

        if (connection === 'close') {

            const shouldReconnect =
                (lastDisconnect?.error as Boom)?.output?.statusCode !== DisconnectReason.loggedOut

            console.log(
                'Conexão encerrada:',
                lastDisconnect?.error,
                'Reconectar:',
                shouldReconnect
            )

            if (shouldReconnect) {
                connectToWhatsApp()
            }

        } else if (connection === 'open') {

            console.log('WhatsApp conectado!')

        }
    })

    // ─── Recebimento de mensagens ──────────────────────

  sock.ev.on('messages.upsert', async (event) => {

    if (event.type !== 'notify') return

    for (const m of event.messages) {
        if (m.key.fromMe) continue

        const jid = m.key.remoteJid
        if (!jid) continue

        // Captura resposta de botão
        const selectId =
            m.message?.templateButtonReplyMessage?.selectedId

        const respostasAtendimento: Record<string, string> = {
            fatura: 'Nenhuma fatura em aberto',
            conexao: 'Estamos te direcionando para um atendente',
            endereco: 'problema seu',
            troca_plano: 'Você não tem dinheiro pra pagar o que tem agora e ainda quer trocar',
            visita_tecnica: 'Indisponível no momento'
        }

        if (selectId) {
            const resposta = respostasAtendimento[selectId]
            if (resposta) {
                await sock.sendMessage(jid, { text: resposta })
            }
            continue
        }

        // Aqui você pode tratar mensagens normais
        await sendButtons(sock, jid, {
            title: 'Atendimento',
            text: 'Escolha uma opção abaixo:',
            footer: 'Central de Atendimento',
            buttons: [
                { id: 'fatura', text: 'Segunda via de fatura' },
                { id: 'conexao', text: 'Problemas de conexão' },
                { id: 'endereco', text: 'Mudança de endereço' },
                { id: 'troca_plano', text: 'Troca de plano' },
                { id: 'visita_tecnica', text: 'Agendamento de visita técnica' }
            ]
        })
    }
})
}

connectToWhatsApp()