import type { IConversationRepository } from '../../Application/Interfaces/IConversationRepository.js'
import type { Conversation } from '../../Domain/Entities/Conversation.js'

/**
 * Implementação em memória de IConversationRepository para uso antes da camada PostgreSQL.
 */
export class InMemoryConversationRepository implements IConversationRepository {
    private readonly store = new Map<string, Conversation>()

    async findById(id: string): Promise<Conversation | null> {
        return this.store.get(id) ?? null
    }

    async findActiveByContactId(contactId: string): Promise<Conversation | null> {
        for (const conversation of this.store.values()) {
            if (conversation.contactId === contactId && conversation.isActive()) {
                return conversation
            }
        }
        return null
    }

    async findAllActive(): Promise<Conversation[]> {
        const active: Conversation[] = []
        for (const conversation of this.store.values()) {
            if (conversation.isActive()) {
                active.push(conversation)
            }
        }
        return active
    }

    async save(conversation: Conversation): Promise<void> {
        this.store.set(conversation.id, conversation)
    }
}
