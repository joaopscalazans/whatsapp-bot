import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type {
    InteractiveButtonsPayload,
    IWhatsAppGateway,
} from '../../src/Application/Interfaces/IWhatsAppGateway.js'
import {
    HandleInactivity,
    INACTIVITY_CLOSE_MESSAGE,
    INACTIVITY_WARNING_MESSAGE,
} from '../../src/Application/UseCases/HandleInactivity.js'
import { Conversation } from '../../src/Domain/Entities/Conversation.js'
import { ConversationStatus } from '../../src/Domain/Enums/ConversationStatus.js'
import { InMemoryConversationRepository } from '../../src/Infra/Repositories/InMemoryConversationRepository.js'
import { InMemoryMessageRepository } from '../../src/Infra/Repositories/InMemoryMessageRepository.js'

class FakeGateway implements IWhatsAppGateway {
    sentTexts: Array<{ contactId: string; text: string }> = []

    async sendText(contactId: string, text: string): Promise<string | undefined> {
        this.sentTexts.push({ contactId, text })
        return `msg-${this.sentTexts.length}`
    }

    async sendButtons(
        _contactId: string,
        _payload: InteractiveButtonsPayload
    ): Promise<string | undefined> {
        return undefined
    }
}

describe('HandleInactivity', () => {
    it('deve enviar aviso aos 7 minutos e encerrar aos 10 minutos', async () => {
        const convRepo = new InMemoryConversationRepository()
        const msgRepo = new InMemoryMessageRepository()
        const gateway = new FakeGateway()
        const useCase = new HandleInactivity(convRepo, msgRepo, gateway)

        const t0 = new Date('2026-12-09T12:00:00.000Z')
        const conv = Conversation.create('554799999999@s.whatsapp.net', t0)
        await convRepo.save(conv)

        const at7Min = new Date(t0.getTime() + 7 * 60 * 1000)
        const reportWarn = await useCase.execute(at7Min)
        assert.deepEqual(reportWarn.warnedIds, [conv.id])
        assert.deepEqual(reportWarn.closedIds, [])
        assert.equal(gateway.sentTexts[0]?.text, INACTIVITY_WARNING_MESSAGE)

        // Não deve reenviar aviso antes dos 10 minutos
        const at8Min = new Date(t0.getTime() + 8 * 60 * 1000)
        const reportNone = await useCase.execute(at8Min)
        assert.deepEqual(reportNone.warnedIds, [])
        assert.deepEqual(reportNone.closedIds, [])

        const at10Min = new Date(t0.getTime() + 10 * 60 * 1000)
        const reportClose = await useCase.execute(at10Min)
        assert.deepEqual(reportClose.closedIds, [conv.id])
        assert.equal(gateway.sentTexts[1]?.text, INACTIVITY_CLOSE_MESSAGE)
        assert.equal(conv.status, ConversationStatus.COMPLETED)
    })
})
