import {
    MessageSender as PrismaMessageSender,
    MessageType as PrismaMessageType,
    PrismaClient,
} from '../../generated/prisma/client.js'
import type { IMessageRepository } from '../../Application/Interfaces/IMessageRepository.js'
import { Message } from '../../Domain/Entities/Message.js'
import { MessageSender } from '../../Domain/Enums/MessageSender.js'
import { MessageType } from '../../Domain/Enums/MessageType.js'

type PrismaSender =
    (typeof PrismaMessageSender)[keyof typeof PrismaMessageSender]
type PrismaType = (typeof PrismaMessageType)[keyof typeof PrismaMessageType]
type MessageRecord = NonNullable<
    Awaited<ReturnType<PrismaClient['message']['findFirst']>>
>

const senderToPrisma: Record<MessageSender, PrismaSender> = {
    [MessageSender.CLIENT]: PrismaMessageSender.CLIENT,
    [MessageSender.CHATBOT]: PrismaMessageSender.CHATBOT,
    [MessageSender.ATTENDANT]: PrismaMessageSender.ATTENDANT,
}

const senderToDomain: Record<PrismaSender, MessageSender> = {
    [PrismaMessageSender.CLIENT]: MessageSender.CLIENT,
    [PrismaMessageSender.CHATBOT]: MessageSender.CHATBOT,
    [PrismaMessageSender.ATTENDANT]: MessageSender.ATTENDANT,
}

const typeToPrisma: Record<MessageType, PrismaType> = {
    [MessageType.TEXT]: PrismaMessageType.TEXT,
    [MessageType.IMAGE]: PrismaMessageType.IMAGE,
    [MessageType.AUDIO]: PrismaMessageType.AUDIO,
    [MessageType.OTHER]: PrismaMessageType.OTHER,
}

const typeToDomain: Record<PrismaType, MessageType> = {
    [PrismaMessageType.TEXT]: MessageType.TEXT,
    [PrismaMessageType.IMAGE]: MessageType.IMAGE,
    [PrismaMessageType.AUDIO]: MessageType.AUDIO,
    [PrismaMessageType.OTHER]: MessageType.OTHER,
}

export class PrismaMessageRepository implements IMessageRepository {
    constructor(private readonly prisma: PrismaClient) {}

    async save(message: Message): Promise<void> {
        await this.prisma.message.create({
            data: {
                id: message.id,
                conversationId: message.conversationId,
                content: message.content,
                sender: senderToPrisma[message.sender],
                type: typeToPrisma[message.type],
                sentAt: message.sentAt,
                externalId: message.externalId ?? null,
            },
        })
    }

    async findByConversationId(conversationId: string): Promise<Message[]> {
        const records = await this.prisma.message.findMany({
            where: { conversationId },
            orderBy: [{ sentAt: 'asc' }, { id: 'asc' }],
        })
        return records.map((record) => this.toDomain(record))
    }

    private toDomain(record: MessageRecord): Message {
        return new Message({
            id: record.id,
            conversationId: record.conversationId,
            content: record.content,
            sender: senderToDomain[record.sender],
            type: typeToDomain[record.type],
            sentAt: record.sentAt,
            externalId: record.externalId ?? undefined,
        })
    }
}
