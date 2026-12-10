import { HandleInactivity } from './Application/UseCases/HandleInactivity.js'
import { ProcessMessage } from './Application/UseCases/ProcessMessage.js'
import { StartConversation } from './Application/UseCases/StartConversation.js'
import { prisma } from './Infra/Database/prisma.js'
import { PrismaConversationRepository } from './Infra/Repositories/PrismaConversationRepository.js'
import { PrismaMessageRepository } from './Infra/Repositories/PrismaMessageRepository.js'
import { WhatsAppClient } from './Infra/WhatsApp/WhatsAppClient.js'

const INACTIVITY_CHECK_INTERVAL_MS = 30 * 1000

async function bootstrap(): Promise<void> {
    await prisma.$connect()

    const conversationRepo = new PrismaConversationRepository(prisma)
    const messageRepo = new PrismaMessageRepository(prisma)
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

    let shuttingDown = false
    const shutdown = (): void => {
        if (shuttingDown) {
            return
        }
        shuttingDown = true
        clearInterval(inactivityTimer)
        void prisma.$disconnect().then(
            () => process.exit(0),
            (error: unknown) => {
                console.error('Erro ao desconectar do PostgreSQL:', error)
                process.exit(1)
            }
        )
    }

    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
}

void bootstrap().catch(async (error: unknown) => {
    console.error('Erro ao inicializar aplicação com PostgreSQL:', error)
    try {
        await prisma.$disconnect()
    } catch (disconnectError) {
        console.error('Erro ao desconectar do PostgreSQL:', disconnectError)
    }
    process.exit(1)
})
