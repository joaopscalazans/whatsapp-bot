import type { Conversation } from '../../Domain/Entities/Conversation.js'
import type { IConversationRepository } from '../Interfaces/IConversationRepository.js'

/**
 * Encerra uma conversa existente.
 */
export class FinishConversation {
    constructor(private readonly conversationRepo: IConversationRepository) {}

    async execute(
        conversationId: string,
        now: Date = new Date()
    ): Promise<Conversation | null> {
        const conversation = await this.conversationRepo.findById(conversationId)
        if (!conversation) {
            return null
        }

        conversation.finish(now)
        await this.conversationRepo.save(conversation)
        return conversation
    }
}
