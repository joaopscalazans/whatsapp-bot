import { HandleInactivity } from './Application/UseCases/HandleInactivity.js'
import { ProcessMessage } from './Application/UseCases/ProcessMessage.js'
import { StartConversation } from './Application/UseCases/StartConversation.js'
import { InMemoryConversationRepository } from './Infra/Repositories/InMemoryConversationRepository.js'
import { InMemoryMessageRepository } from './Infra/Repositories/InMemoryMessageRepository.js'
import { WhatsAppClient } from './Infra/WhatsApp/WhatsAppClient.js'

const INACTIVITY_CHECK_INTERVAL_MS = 30 * 1000

async function bootstrap(): Promise<void> {

    const conversationRepo = new InMemoryConversationRepository()
    const messageRepo = new InMemoryMessageRepository()
    const whatsAppClient = new WhatsAppClient('auth_info_baileys')

    const startConversation = new StartConversation(conversationRepo)

    const processMessage = new ProcessMessage(
        startConversation,
        conversationRepo,
        messageRepo,
        whatsAppClient
    )
    
    const handleInactivity = new HandleInactivity(
        conversationRepo,
        messageRepo,
        whatsAppClient
    )

    whatsAppClient.onMessage(async (input) => {
        await processMessage.execute(input)
    })

    await whatsAppClient.connect()

    const inactivityTimer = setInterval(() => {
        void handleInactivity.execute().catch((error) => {
            console.error('Erro ao verificar inatividade:', error)
        })
    }, INACTIVITY_CHECK_INTERVAL_MS)

    const shutdown = (): void => {
        clearInterval(inactivityTimer)
        process.exit(0)
    }

    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
}

void bootstrap().catch((error) => {
    console.error('Erro ao inicializar aplicação:', error)
    process.exit(1)
})
