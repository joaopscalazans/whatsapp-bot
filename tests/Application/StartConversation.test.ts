import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { StartConversation } from '../../src/Application/UseCases/StartConversation.js'
import { ConversationStatus } from '../../src/Domain/Enums/ConversationStatus.js'
import { InMemoryConversationRepository } from '../../src/Infra/Repositories/InMemoryConversationRepository.js'

describe('StartConversation', () => {
    it('deve criar nova conversa quando não houver conversa ativa para o contato', async () => {
        const repo = new InMemoryConversationRepository()
        const useCase = new StartConversation(repo)

        const conv = await useCase.execute('554799999999@s.whatsapp.net')

        assert.equal(conv.status, ConversationStatus.INICIADA)
        const stored = await repo.findById(conv.id)
        assert.equal(stored?.id, conv.id)
    })

    it('deve reutilizar conversa ativa existente para o mesmo contato', async () => {
        const repo = new InMemoryConversationRepository()
        const useCase = new StartConversation(repo)

        const first = await useCase.execute('554799999999@s.whatsapp.net')
        const second = await useCase.execute('554799999999@s.whatsapp.net')

        assert.equal(second.id, first.id)
    })
})
