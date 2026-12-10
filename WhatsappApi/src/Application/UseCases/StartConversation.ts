import { Conversation } from '../../Domain/Entities/Conversation.js'
import type { IConversationRepository } from '../Interfaces/IConversationRepository.js'

/**
 * Inicia uma nova conversa para o contato caso não exista uma conversa ativa.
 */
export class StartConversation {
    constructor(private readonly conversationRepo: IConversationRepository) {}

    async execute(contactId: string, now: Date = new Date()): Promise<Conversation> {
        const activeConversation =
            await this.conversationRepo.findActiveByContactId(contactId)

        if (activeConversation) {
            return activeConversation
        }

        const conversation = Conversation.create(contactId, now)
        await this.conversationRepo.save(conversation)
        return conversation
    }
}
