export interface ConversationContext {
    summary?: string | undefined
    intent?: string | undefined
    urgency?: string | undefined
    sentiment?: string | undefined
    extractedData?: Record<string, unknown> | undefined
    route?: string | undefined
    nextAction?: string | undefined

    currentStep?: string | undefined
    awaitingResponse: boolean
    inactivityWarningSent: boolean
    collectedData?: Record<string, unknown> | undefined
}

export function createInitialContext(): ConversationContext {
    return {
        awaitingResponse: false,
        inactivityWarningSent: false,
    }
}
