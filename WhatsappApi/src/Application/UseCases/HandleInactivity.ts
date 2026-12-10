import { Message } from '../../Domain/Entities/Message.js'
import { MessageSender } from '../../Domain/Enums/MessageSender.js'
import { MessageType } from '../../Domain/Enums/MessageType.js'
import type { IConversationRepository } from '../Interfaces/IConversationRepository.js'
import type { IMessageRepository } from '../Interfaces/IMessageRepository.js'
import type { IWhatsAppGateway } from '../Interfaces/IWhatsAppGateway.js'

export const INACTIVITY_WARNING_MESSAGE =
    'Notamos que você está ausente. Caso não haja resposta, esta conversa será encerrada em alguns minutos.'

export const INACTIVITY_CLOSE_MESSAGE =
    'Conversa encerrada por inatividade. Caso precise de atendimento novamente, envie uma nova mensagem.'

export interface InactivityReport {
    warnedIds: string[]
    closedIds: string[]
}

/**
 * Verifica conversas ativas e aplica as regras de aviso (7 min) 
 * e encerramento (10 min) por inatividade.
 */
export class HandleInactivity {
    constructor(
        private readonly conversationRepo: IConversationRepository,
        private readonly messageRepo: IMessageRepository,
        private readonly whatsAppGateway: IWhatsAppGateway
    ) {}

    async execute(now: Date = new Date()): Promise<InactivityReport> {
        const activeConversations = await this.conversationRepo.findAllActive()
        const report: InactivityReport = {
            warnedIds: [],
            closedIds: [],
        }

        for (const conversation of activeConversations) {
            if (conversation.shouldCloseForInactivity(now)) {
                conversation.finish(now)
                await this.conversationRepo.save(conversation)

                const externalId = await this.whatsAppGateway.sendText(
                    conversation.contactId,
                    INACTIVITY_CLOSE_MESSAGE
                )
                await this.messageRepo.save(
                    Message.create({
                        conversationId: conversation.id,
                        content: INACTIVITY_CLOSE_MESSAGE,
                        sender: MessageSender.CHATBOT,
                        type: MessageType.TEXT,
                        sentAt: now,
                        externalId,
                    })
                )

                report.closedIds.push(conversation.id)
                continue
            }

            if (conversation.shouldWarnInactivity(now)) {
                conversation.markInactivityWarningSent()
                await this.conversationRepo.save(conversation)

                const externalId = await this.whatsAppGateway.sendText(
                    conversation.contactId,
                    INACTIVITY_WARNING_MESSAGE
                )
                await this.messageRepo.save(
                    Message.create({
                        conversationId: conversation.id,
                        content: INACTIVITY_WARNING_MESSAGE,
                        sender: MessageSender.CHATBOT,
                        type: MessageType.TEXT,
                        sentAt: now,
                        externalId,
                    })
                )

                report.warnedIds.push(conversation.id)
            }
        }

        return report
    }
}
