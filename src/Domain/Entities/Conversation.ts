import { randomUUID } from 'node:crypto'
import { ConversationStatus } from '../Enums/ConversationStatus.js'
import {
    createInitialContext,
    type ConversationContext,
} from '../Types/ConversationContext.js'

export const DEFAULT_INACTIVITY_WARNING_MS = 7 * 60 * 1000 // 7 minutes
export const DEFAULT_INACTIVITY_CLOSE_MS = 10 * 60 * 1000 // 10 minutes

export interface ConversationProps {
    id: string
    protocol: string
    contactId: string
    status: ConversationStatus
    startedAt: Date
    lastInteractionAt: Date
    finishedAt?: Date | undefined
    context: ConversationContext
}

/**
 * Representa um atendimento entre um contato e o chatbot,
 * concentrando seu ciclo de vida e regras de inatividade.
 */
export class Conversation {
    readonly id: string
    readonly protocol: string
    readonly contactId: string
    private _status: ConversationStatus
    readonly startedAt: Date
    private _lastInteractionAt: Date
    private _finishedAt?: Date | undefined
    private _context: ConversationContext

    constructor(props: ConversationProps) {
        this.id = props.id
        this.protocol = props.protocol
        this.contactId = props.contactId
        this._status = props.status
        this.startedAt = props.startedAt
        this._lastInteractionAt = props.lastInteractionAt
        this._finishedAt = props.finishedAt
        this._context = props.context
    }

    static create(contactId: string, now: Date = new Date()): Conversation {
        if (!contactId.trim()) {
            throw new Error('contactId é obrigatório para criar uma conversa.')
        }

        const randomSuffix = randomUUID().slice(0, 8).toUpperCase()
        const protocol = `PROTO-${now.getTime()}-${randomSuffix}`

        return new Conversation({
            id: randomUUID(),
            protocol,
            contactId,
            status: ConversationStatus.STARTED,
            startedAt: now,
            lastInteractionAt: now,
            context: createInitialContext(),
        })
    }

    get status(): ConversationStatus {
        return this._status
    }

    get lastInteractionAt(): Date {
        return this._lastInteractionAt
    }

    get finishedAt(): Date | undefined {
        return this._finishedAt
    }

    get context(): ConversationContext {
        return this._context
    }

    isActive(): boolean {
        return this._status !== ConversationStatus.COMPLETED
    }

    registerInteraction(at: Date = new Date()): void {
        if (!this.isActive()) {
            throw new Error('Não é possível registrar interação em uma conversa concluída.')
        }

        this._lastInteractionAt = at
        this._context.inactivityWarningSent = false

        if (this._status === ConversationStatus.STARTED) {
            this._status = ConversationStatus.IN_PROGRESS
        }
    }

//    redirect(route?: string, at: Date = new Date()): void {
//        if (!this.isActive()) {
//            throw new Error('Não é possível redirecionar uma conversa concluída.')
//       }
//
//       this._status = ConversationStatus.REDIRECTED
//      this._lastInteractionAt = at
//        if (route !== undefined) {
//           this._context.route = route
//        }
//   }

    finish(at: Date = new Date()): void {
        if (!this.isActive()) {
            return
        }

        this._status = ConversationStatus.COMPLETED
        this._finishedAt = at
        this._context.awaitingResponse = false
    }

    shouldWarnInactivity(
        now: Date = new Date(),
        warnAfterMs: number = DEFAULT_INACTIVITY_WARNING_MS
    ): boolean {
        if (!this.isActive() || this._context.inactivityWarningSent) {
            return false
        }

        return now.getTime() - this._lastInteractionAt.getTime() >= warnAfterMs
    }

    markInactivityWarningSent(): void {
        if (!this.isActive()) {
            return
        }

        this._context.inactivityWarningSent = true
    }

    shouldCloseForInactivity(
        now: Date = new Date(),
        closeAfterMs: number = DEFAULT_INACTIVITY_CLOSE_MS
    ): boolean {
        if (!this.isActive()) {
            return false
        }

        return now.getTime() - this._lastInteractionAt.getTime() >= closeAfterMs
    }
}
