import type { Conversation } from '../../Domain/Entities/Conversation.js'
import type { Message } from '../../Domain/Entities/Message.js'
import type { IConversationRepository } from '../Interfaces/IConversationRepository.js'
import type { IMessageRepository } from '../Interfaces/IMessageRepository.js'

export interface ConversationWithMessages {
    conversation: Conversation
    messages: Message[]
}

/**
 * Consulta uma conversa por ID ou contato ativo, retornando também seu histórico 
 * de mensagens.
 */
export class GetConversation {
    constructor(
        private readonly conversationRepo: IConversationRepository,
        private readonly messageRepo: IMessageRepository
    ) {}

    async byId(conversationId: string): Promise<ConversationWithMessages | null> {
        const conversation = await this.conversationRepo.findById(conversationId)
        if (!conversation) {
            return null
        }

        const messages = await this.messageRepo.findByConversationId(conversation.id)
        return { conversation, messages }
    }

    async activeByContactId(
        contactId: string
    ): Promise<ConversationWithMessages | null> {
        const conversation =
            await this.conversationRepo.findActiveByContactId(contactId)
        if (!conversation) {
            return null
        }

        const messages = await this.messageRepo.findByConversationId(conversation.id)
        return { conversation, messages }
    }
}
