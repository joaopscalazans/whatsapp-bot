import { createRequire } from 'node:module'
import { Boom } from '@hapi/boom'
import makeWASocket, {
    DisconnectReason,
    useMultiFileAuthState,
    type proto,
    type WASocket,
} from '@whiskeysockets/baileys'

import qrcode from 'qrcode-terminal'
import type { InteractiveButtonsPayload,IWhatsAppGateway } from '../../Application/Interfaces/IWhatsAppGateway.js'
import type { ProcessMessageInput } from '../../Application/UseCases/ProcessMessage.js'
import { MessageType } from '../../Domain/Enums/MessageType.js'

const require = createRequire(import.meta.url)

const { sendButtons } = require('gifted-btns') as {
    sendButtons: (
        sock: WASocket,
        jid: string,
        payload: InteractiveButtonsPayload
    ) => Promise<proto.WebMessageInfo | undefined>
}

export type IncomingMessageHandler = (
    input: ProcessMessageInput
) => Promise<void>

/**
 * Cliente de integração com o WhatsApp via Baileys e gifted-btns.
 */
export class WhatsAppClient implements IWhatsAppGateway {
    private sock: WASocket | null = null
    private onMessageHandler: IncomingMessageHandler | null = null

    constructor(private readonly authDir: string = 'auth_info_baileys') {}

    onMessage(handler: IncomingMessageHandler): void {
        this.onMessageHandler = handler
    }

    async connect(): Promise<void> {
        const { state, saveCreds } = await useMultiFileAuthState(this.authDir)

        const sock = makeWASocket({
            auth: state,
        })
        this.sock = sock

        sock.ev.on('creds.update', saveCreds)

        sock.ev.on('connection.update', (update) => {
            const { connection, lastDisconnect, qr } = update

            if (qr) {
                qrcode.generate(qr, { small: true })
            }

            if (connection === 'close') {
                const shouldReconnect =
                    (lastDisconnect?.error as Boom)?.output?.statusCode !==
                    DisconnectReason.loggedOut

                console.log(
                    'Conexão encerrada:',
                    lastDisconnect?.error,
                    'Reconectar:',
                    shouldReconnect
                )

                if (shouldReconnect) {
                    void this.connect()
                }
            } else if (connection === 'open') {
                console.log('WhatsApp conectado!')
            }
        })

        sock.ev.on('messages.upsert', async (event) => {
            if (event.type !== 'notify' || !this.onMessageHandler) {
                return
            }

            for (const m of event.messages) {
                console.dir(m)
                if (m.key.fromMe) continue

                const jid = m.key.remoteJid
                if (!jid) continue

                const selectedButtonId =
                    m.message?.templateButtonReplyMessage?.selectedId ?? undefined

                const { content, type } = this.extractContentAndType(m.message)

                await this.onMessageHandler({
                    contactId: jid,
                    content,
                    type,
                    externalId: m.key.id ?? undefined,
                    selectedButtonId,
                    receivedAt: new Date(),
                })
            }
        })
    }

    async sendText(contactId: string, text: string): Promise<string | undefined> {
        if (!this.sock) {
            throw new Error('WhatsAppClient não está conectado.')
        }

        const sent = await this.sock.sendMessage(contactId, { text })
        return sent?.key?.id ?? undefined
    }

    async sendButtons(
        contactId: string,
        payload: InteractiveButtonsPayload
    ): Promise<string | undefined> {
        if (!this.sock) {
            throw new Error('WhatsAppClient não está conectado.')
        }

        const sent = await sendButtons(this.sock, contactId, payload)
        return sent?.key?.id ?? undefined
    }

    private extractContentAndType(message: proto.IMessage | null | undefined): {
        content: string
        type: MessageType
    } {
        if (!message) {
            return { content: '', type: MessageType.OTHER }
        }

        if (message.conversation) {
            return { content: message.conversation, type: MessageType.TEXT }
        }

        if (message.extendedTextMessage?.text) {
            return {
                content: message.extendedTextMessage.text,
                type: MessageType.TEXT,
            }
        }

        if (message.templateButtonReplyMessage?.selectedDisplayText) {
            return {
                content: message.templateButtonReplyMessage.selectedDisplayText,
                type: MessageType.TEXT,
            }
        }

        if (message.imageMessage) {
            return {
                content: message.imageMessage.caption ?? '[image]',
                type: MessageType.IMAGE,
            }
        }

        if (message.audioMessage) {
            return { content: '[audio]', type: MessageType.AUDIO }
        }

        return { content: '', type: MessageType.OTHER }
    }
}
