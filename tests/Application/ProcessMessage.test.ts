import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type {
    InteractiveButtonsPayload,
    IWhatsAppGateway,
} from '../../src/Application/Interfaces/IWhatsAppGateway.js'
import {
    BUTTON_RESPONSES,
    MAIN_MENU_PAYLOAD,
    ProcessMessage,
} from '../../src/Application/UseCases/ProcessMessage.js'
import { StartConversation } from '../../src/Application/UseCases/StartConversation.js'
import { ConversationStatus } from '../../src/Domain/Enums/ConversationStatus.js'
import { MessageSender } from '../../src/Domain/Enums/MessageSender.js'
import { MessageType } from '../../src/Domain/Enums/MessageType.js'
import { InMemoryConversationRepository } from '../../src/Infra/Repositories/InMemoryConversationRepository.js'
import { InMemoryMessageRepository } from '../../src/Infra/Repositories/InMemoryMessageRepository.js'

class FakeWhatsAppGateway implements IWhatsAppGateway {
    sentTexts: Array<{ contactId: string; text: string }> = []
    sentButtons: Array<{
        contactId: string
        payload: InteractiveButtonsPayload
    }> = []

    async sendText(contactId: string, text: string): Promise<string | undefined> {
        this.sentTexts.push({ contactId, text })
        return `out-text-${this.sentTexts.length}`
    }

    async sendButtons(
        contactId: string,
        payload: InteractiveButtonsPayload
    ): Promise<string | undefined> {
        this.sentButtons.push({ contactId, payload })
        return `out-btn-${this.sentButtons.length}`
    }
}

describe('ProcessMessage', () => {
    it('deve enviar o menu de botões ao receber uma mensagem normal e registrar histórico', async () => {
        const convRepo = new InMemoryConversationRepository()
        const msgRepo = new InMemoryMessageRepository()
        const gateway = new FakeWhatsAppGateway()
        const useCase = new ProcessMessage(
            new StartConversation(convRepo),
            convRepo,
            msgRepo,
            gateway
        )

        const conv = await useCase.execute({
            contactId: '554799999999@s.whatsapp.net',
            content: 'Olá',
            type: MessageType.TEXT,
            externalId: 'in-1',
        })

        assert.equal(conv.status, ConversationStatus.EM_ANDAMENTO)
        assert.equal(gateway.sentButtons.length, 1)
        assert.deepEqual(gateway.sentButtons[0]?.payload, MAIN_MENU_PAYLOAD)

        const history = await msgRepo.findByConversationId(conv.id)
        assert.equal(history.length, 2)
        assert.equal(history[0]?.sender, MessageSender.CLIENT)
        assert.equal(history[1]?.sender, MessageSender.CHATBOT)
    })

    it('deve enviar resposta correspondente ao botão selecionado e redirecionar no caso de conexão', async () => {
        const convRepo = new InMemoryConversationRepository()
        const msgRepo = new InMemoryMessageRepository()
        const gateway = new FakeWhatsAppGateway()
        const useCase = new ProcessMessage(
            new StartConversation(convRepo),
            convRepo,
            msgRepo,
            gateway
        )

        const convFatura = await useCase.execute({
            contactId: '554711111111@s.whatsapp.net',
            content: 'Segunda via de fatura',
            type: MessageType.TEXT,
            selectedButtonId: 'fatura',
        })

        assert.equal(gateway.sentTexts[0]?.text, BUTTON_RESPONSES.fatura)
        assert.equal(convFatura.status, ConversationStatus.EM_ANDAMENTO)

        const convConexao = await useCase.execute({
            contactId: '554722222222@s.whatsapp.net',
            content: 'Problemas de conexão',
            type: MessageType.TEXT,
            selectedButtonId: 'conexao',
        })

        assert.equal(gateway.sentTexts[1]?.text, BUTTON_RESPONSES.conexao)
        assert.equal(convConexao.status, ConversationStatus.REDIRECIONADA)
    })
})
