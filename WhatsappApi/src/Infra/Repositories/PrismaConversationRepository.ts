import {
    ConversationStatus as PrismaConversationStatus,
    PrismaClient,
} from '../../generated/prisma/client.js'
import type { Prisma } from '../../generated/prisma/client.js'
import type { IConversationRepository } from '../../Application/Interfaces/IConversationRepository.js'
import { Conversation } from '../../Domain/Entities/Conversation.js'
import type { ConversationContext } from '../../Domain/Types/ConversationContext.js'
import { ConversationStatus } from '../../Domain/Enums/ConversationStatus.js'

type PrismaStatus =
    (typeof PrismaConversationStatus)[keyof typeof PrismaConversationStatus]
type ConversationRecord = NonNullable<
    Awaited<ReturnType<PrismaClient['conversation']['findUnique']>>
>

const statusToPrisma: Record<ConversationStatus, PrismaStatus> = {
    [ConversationStatus.STARTED]: PrismaConversationStatus.STARTED,
    [ConversationStatus.IN_PROGRESS]: PrismaConversationStatus.IN_PROGRESS,
    [ConversationStatus.REDIRECTED]: PrismaConversationStatus.REDIRECTED,
    [ConversationStatus.COMPLETED]: PrismaConversationStatus.COMPLETED,
}

const statusToDomain: Record<PrismaStatus, ConversationStatus> = {
    [PrismaConversationStatus.STARTED]: ConversationStatus.STARTED,
    [PrismaConversationStatus.IN_PROGRESS]: ConversationStatus.IN_PROGRESS,
    [PrismaConversationStatus.REDIRECTED]: ConversationStatus.REDIRECTED,
    [PrismaConversationStatus.COMPLETED]: ConversationStatus.COMPLETED,
}

function isJsonObject(value: Prisma.JsonValue): value is Prisma.JsonObject {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requiredBoolean(
    value: Prisma.JsonObject,
    key: string
): boolean {
    const field = value[key]
    if (typeof field !== 'boolean') {
        throw new Error(`Contexto persistido inválido: ${key} deve ser boolean.`)
    }
    return field
}

function optionalString(
    value: Prisma.JsonObject,
    key: string
): string | undefined {
    const field = value[key]
    if (field === undefined) {
        return undefined
    }
    if (typeof field !== 'string') {
        throw new Error(`Contexto persistido inválido: ${key} deve ser string.`)
    }
    return field
}

function optionalObject(
    value: Prisma.JsonObject,
    key: string
): Record<string, unknown> | undefined {
    const field = value[key]
    if (field === undefined) {
        return undefined
    }
    if (!isJsonObject(field)) {
        throw new Error(`Contexto persistido inválido: ${key} deve ser objeto.`)
    }
    return field
}

function contextFromJson(value: Prisma.JsonValue): ConversationContext {
    if (!isJsonObject(value)) {
        throw new Error('Contexto persistido inválido: esperado um objeto JSON.')
    }

    const context: ConversationContext = {
        awaitingResponse: requiredBoolean(value, 'awaitingResponse'),
        inactivityWarningSent: requiredBoolean(value, 'inactivityWarningSent'),
    }

    const stringFields = [
        'summary',
        'intent',
        'urgency',
        'sentiment',
        'route',
        'nextAction',
        'currentStep',
    ] as const

    for (const key of stringFields) {
        const field = optionalString(value, key)
        if (field !== undefined) {
            context[key] = field
        }
    }

    const extractedData = optionalObject(value, 'extractedData')
    if (extractedData !== undefined) {
        context.extractedData = extractedData
    }

    const collectedData = optionalObject(value, 'collectedData')
    if (collectedData !== undefined) {
        context.collectedData = collectedData
    }

    return context
}

function contextToJson(value: ConversationContext): Prisma.InputJsonValue {
    const serialized = JSON.stringify(value)
    if (serialized === undefined) {
        throw new Error('Não foi possível serializar o contexto da conversa.')
    }
    return JSON.parse(serialized) as Prisma.InputJsonValue
}

export class PrismaConversationRepository implements IConversationRepository {
    constructor(private readonly prisma: PrismaClient) {}

    async findById(id: string): Promise<Conversation | null> {
        const record = await this.prisma.conversation.findUnique({
            where: { id },
        })
        return record ? this.toDomain(record) : null
    }

    async findActiveByContactId(contactId: string): Promise<Conversation | null> {
        const record = await this.prisma.conversation.findFirst({
            where: {
                contactId,
                status: { not: PrismaConversationStatus.COMPLETED },
            },
            orderBy: { startedAt: 'asc' },
        })
        return record ? this.toDomain(record) : null
    }

    async findAllActive(): Promise<Conversation[]> {
        const records = await this.prisma.conversation.findMany({
            where: {
                status: { not: PrismaConversationStatus.COMPLETED },
            },
            orderBy: { lastInteractionAt: 'asc' },
        })
        return records.map((record) => this.toDomain(record))
    }

    async save(conversation: Conversation): Promise<void> {
        const data = {
            protocol: conversation.protocol,
            contactId: conversation.contactId,
            status: statusToPrisma[conversation.status],
            startedAt: conversation.startedAt,
            lastInteractionAt: conversation.lastInteractionAt,
            finishedAt: conversation.finishedAt ?? null,
            context: contextToJson(conversation.context),
        }

        await this.prisma.conversation.upsert({
            where: { id: conversation.id },
            create: {
                id: conversation.id,
                ...data,
            },
            update: data,
        })
    }

    private toDomain(record: ConversationRecord): Conversation {
        return new Conversation({
            id: record.id,
            protocol: record.protocol,
            contactId: record.contactId,
            status: statusToDomain[record.status],
            startedAt: record.startedAt,
            lastInteractionAt: record.lastInteractionAt,
            finishedAt: record.finishedAt ?? undefined,
            context: contextFromJson(record.context),
        })
    }
}
