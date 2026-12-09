import type { IMessageRepository } from '../../Application/Interfaces/IMessageRepository.js'
import type { Message } from '../../Domain/Entities/Message.js'

/**
 * Implementação em memória de IMessageRepository para uso antes da camada PostgreSQL.
 */
export class InMemoryMessageRepository implements IMessageRepository {
    private readonly store = new Map<string, Message[]>()

    async save(message: Message): Promise<void> {
        const list = this.store.get(message.conversationId) ?? []
        list.push(message)
        this.store.set(message.conversationId, list)
    }

    async findByConversationId(conversationId: string): Promise<Message[]> {
        return [...(this.store.get(conversationId) ?? [])]
    }
}
