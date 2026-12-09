import { randomUUID } from 'node:crypto'
import { MessageSender } from '../Enums/MessageSender.js'
import { MessageType } from '../Enums/MessageType.js'

export interface MessageProps {
    id: string
    conversationId: string
    content: string
    sender: MessageSender
    type: MessageType
    sentAt: Date
    externalId?: string | undefined
}

export interface CreateMessageInput {
    conversationId: string
    content: string
    sender: MessageSender
    type: MessageType
    sentAt?: Date | undefined
    externalId?: string | undefined
}

/**
 * Representa uma mensagem individual pertencente a uma conversa.
 */
export class Message {
    readonly id: string
    readonly conversationId: string
    readonly content: string
    readonly sender: MessageSender
    readonly type: MessageType
    readonly sentAt: Date
    readonly externalId?: string | undefined

    constructor(props: MessageProps) {
        this.id = props.id
        this.conversationId = props.conversationId
        this.content = props.content
        this.sender = props.sender
        this.type = props.type
        this.sentAt = props.sentAt
        this.externalId = props.externalId
    }

    static create(input: CreateMessageInput): Message {
        if (!input.conversationId.trim()) {
            throw new Error('conversationId é obrigatório para criar uma mensagem.')
        }

        return new Message({
            id: randomUUID(),
            conversationId: input.conversationId,
            content: input.content,
            sender: input.sender,
            type: input.type,
            sentAt: input.sentAt ?? new Date(),
            externalId: input.externalId,
        })
    }
}
