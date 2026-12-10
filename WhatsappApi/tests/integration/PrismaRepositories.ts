import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { test } from 'node:test'
import { prisma } from '../../src/Infra/Database/prisma.js'
import { PrismaConversationRepository } from '../../src/Infra/Repositories/PrismaConversationRepository.js'
import { PrismaMessageRepository } from '../../src/Infra/Repositories/PrismaMessageRepository.js'
import { Conversation } from '../../src/Domain/Entities/Conversation.js'
import { Message } from '../../src/Domain/Entities/Message.js'
import { MessageSender } from '../../src/Domain/Enums/MessageSender.js'
import { MessageType } from '../../src/Domain/Enums/MessageType.js'

test('Prisma repositories persist conversations, context, and ordered messages', async () => {
    const conversationRepository = new PrismaConversationRepository(prisma)
    const messageRepository = new PrismaMessageRepository(prisma)
    const conversation = Conversation.create(`integration-${randomUUID()}`)

    await prisma.$connect()
    try {
        await conversationRepository.save(conversation)

        const loaded = await conversationRepository.findById(conversation.id)
        assert.ok(loaded)
        assert.equal(loaded.protocol, conversation.protocol)
        assert.equal(loaded.context.awaitingResponse, false)

        loaded.context.summary = 'Resumo de integração'
        loaded.registerInteraction()
        await conversationRepository.save(loaded)

        const active = await conversationRepository.findActiveByContactId(
            conversation.contactId
        )
        assert.ok(active)
        assert.equal(active.context.summary, 'Resumo de integração')

        await messageRepository.save(
            Message.create({
                conversationId: conversation.id,
                content: 'Mensagem de integração',
                sender: MessageSender.CLIENT,
                type: MessageType.TEXT,
            })
        )
        const history = await messageRepository.findByConversationId(
            conversation.id
        )
        assert.equal(history.length, 1)
        assert.equal(history[0]?.content, 'Mensagem de integração')

        active.finish()
        await conversationRepository.save(active)
        assert.equal(
            await conversationRepository.findActiveByContactId(
                conversation.contactId
            ),
            null
        )
    } finally {
        await prisma.message.deleteMany({
            where: { conversationId: conversation.id },
        })
        await prisma.conversation.deleteMany({
            where: { id: conversation.id },
        })
        await prisma.$disconnect()
    }
})
