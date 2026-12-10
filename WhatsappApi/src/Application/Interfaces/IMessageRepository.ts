import type { Message } from '../../Domain/Entities/Message.js'

export interface IMessageRepository {
    save(message: Message): Promise<void>
    findByConversationId(conversationId: string): Promise<Message[]>
}
