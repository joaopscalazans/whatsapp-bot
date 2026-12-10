import type { Conversation } from '../../Domain/Entities/Conversation.js'

export interface IConversationRepository {
    findById(id: string): Promise<Conversation | null>
    findActiveByContactId(contactId: string): Promise<Conversation | null>
    findAllActive(): Promise<Conversation[]>
    save(conversation: Conversation): Promise<void>
}
