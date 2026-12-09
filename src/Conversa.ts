
type StatusConversa = 'nova' | 'em andamento'

export interface Conversa {
    status: StatusConversa
    timeoutId: NodeJS.Timeout
}