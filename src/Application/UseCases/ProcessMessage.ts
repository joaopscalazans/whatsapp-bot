import type { Conversation } from '../../Domain/Entities/Conversation.js'
import { Message } from '../../Domain/Entities/Message.js'
import { MessageSender } from '../../Domain/Enums/MessageSender.js'
import { MessageType } from '../../Domain/Enums/MessageType.js'
import type { IConversationRepository } from '../Interfaces/IConversationRepository.js'
import type { IMessageRepository } from '../Interfaces/IMessageRepository.js'
import type {
    InteractiveButtonsPayload,
    IWhatsAppGateway,
} from '../Interfaces/IWhatsAppGateway.js'
import { StartConversation } from './StartConversation.js'

export const BUTTON_RESPONSES: Record<string, string> = {
    fatura: 'Nenhuma fatura em aberto',
    conexao: 'Estamos te direcionando para um atendente',
    endereco: 'problema seu',
    troca_plano: 'Você não tem dinheiro pra pagar o que tem agora e ainda quer trocar',
    visita_tecnica: 'Indisponível no momento',
}

export const MAIN_MENU_PAYLOAD: InteractiveButtonsPayload = {
    title: 'Atendimento',
    text: 'Escolha uma opção abaixo:',
    footer: 'Central de Atendimento',
    buttons: [
        { id: 'fatura', text: 'Segunda via de fatura' },
        { id: 'conexao', text: 'Problemas de conexão' },
        { id: 'endereco', text: 'Mudança de endereço' },
        { id: 'troca_plano', text: 'Troca de plano' },
        { id: 'visita_tecnica', text: 'Agendamento de visita técnica' },
    ],
}

export interface ProcessMessageInput {
    contactId: string
    content: string
    type: MessageType
    externalId?: string | undefined
    selectedButtonId?: string | undefined
    receivedAt?: Date | undefined
}

/**
 * Coordena o processamento de mensagens recebidas do WhatsApp,
 * mantendo histórico, estado da conversa e envio da resposta adequada.
 */
export class ProcessMessage {
    constructor(
        private readonly startConversation: StartConversation,
        private readonly conversationRepo: IConversationRepository,
        private readonly messageRepo: IMessageRepository,
        private readonly whatsAppGateway: IWhatsAppGateway
    ) {}

    async execute(input: ProcessMessageInput): Promise<Conversation> {
        const now = input.receivedAt ?? new Date()
        const conversation = await this.startConversation.execute(
            input.contactId,
            now
        )

        const incomingMessage = Message.create({
            conversationId: conversation.id,
            content: input.selectedButtonId ?? input.content,
            sender: MessageSender.CLIENT,
            type: input.type,
            sentAt: now,
            externalId: input.externalId,
        })
        await this.messageRepo.save(incomingMessage)

        conversation.registerInteraction(now)

        if (input.selectedButtonId) {
            const resposta = BUTTON_RESPONSES[input.selectedButtonId]
            if (resposta) {
                const sentId = await this.whatsAppGateway.sendText(
                    input.contactId,
                    resposta
                )
                await this.saveChatbotMessage(
                    conversation.id,
                    resposta,
                    now,
                    sentId
                )

 //               if (input.selectedButtonId === 'conexao') {
 //                   conversation.redirect('atendente', now)
 //               }
            }

            await this.conversationRepo.save(conversation)
            return conversation
        }

        const sentId = await this.whatsAppGateway.sendButtons(
            input.contactId,
            MAIN_MENU_PAYLOAD
        )

        conversation.context.awaitingResponse = true
        
        await this.saveChatbotMessage(
            conversation.id,
            MAIN_MENU_PAYLOAD.text,
            now,
            sentId
        )

        await this.conversationRepo.save(conversation)
        return conversation
    }

    private async saveChatbotMessage(
        conversationId: string,
        content: string,
        sentAt: Date,
        externalId?: string
    ): Promise<void> {
        const outgoing = Message.create({
            conversationId,
            content,
            sender: MessageSender.CHATBOT,
            type: MessageType.TEXT,
            sentAt,
            externalId,
        })
        await this.messageRepo.save(outgoing)
    }
}
