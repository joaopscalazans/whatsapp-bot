import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Conversation } from '../../src/Domain/Entities/Conversation.js'
import { ConversationStatus } from '../../src/Domain/Enums/ConversationStatus.js'

describe('Conversation', () => {
    it('deve criar uma conversa com status INICIADA e protocolo único', () => {
        const now = new Date('2026-12-09T12:00:00.000Z')
        const c1 = Conversation.create('554799999999@s.whatsapp.net', now)
        const c2 = Conversation.create('554799999999@s.whatsapp.net', now)

        assert.equal(c1.status, ConversationStatus.INICIADA)
        assert.ok(c1.protocol.startsWith('PROTO-'))
        assert.notEqual(c1.protocol, c2.protocol)
        assert.notEqual(c1.id, c2.id)
        assert.equal(c1.isActive(), true)
    })

    it('deve transicionar de INICIADA para EM_ANDAMENTO ao registrar interação', () => {
        const t0 = new Date('2026-12-09T12:00:00.000Z')
        const t1 = new Date('2026-12-09T12:01:00.000Z')
        const conv = Conversation.create('contact-1', t0)

        conv.registerInteraction(t1)

        assert.equal(conv.status, ConversationStatus.EM_ANDAMENTO)
        assert.equal(conv.lastInteractionAt.getTime(), t1.getTime())
    })

    it('deve impedir interação após conclusão da conversa', () => {
        const t0 = new Date('2026-12-09T12:00:00.000Z')
        const conv = Conversation.create('contact-1', t0)
        conv.finish(t0)

        assert.equal(conv.status, ConversationStatus.CONCLUIDA)
        assert.equal(conv.isActive(), false)
        assert.throws(() => conv.registerInteraction(new Date('2026-12-09T12:05:00.000Z')))
    })

    it('deve aplicar regras de aviso aos 7 min e encerramento aos 10 min de inatividade', () => {
        const t0 = new Date('2026-12-09T12:00:00.000Z')
        const conv = Conversation.create('contact-1', t0)

        const at6Min = new Date(t0.getTime() + 6 * 60 * 1000)
        assert.equal(conv.shouldWarnInactivity(at6Min), false)
        assert.equal(conv.shouldCloseForInactivity(at6Min), false)

        const at7Min = new Date(t0.getTime() + 7 * 60 * 1000)
        assert.equal(conv.shouldWarnInactivity(at7Min), true)
        conv.markInactivityWarningSent()
        assert.equal(conv.shouldWarnInactivity(at7Min), false)

        const at10Min = new Date(t0.getTime() + 10 * 60 * 1000)
        assert.equal(conv.shouldCloseForInactivity(at10Min), true)

        // Nova interação reseta o controle de aviso
        conv.registerInteraction(at7Min)
        assert.equal(conv.context.inactivityWarningSent, false)
        assert.equal(conv.shouldCloseForInactivity(at10Min), false)
    })
})
