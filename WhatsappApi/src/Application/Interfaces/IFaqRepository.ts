export interface FaqInvoice {
    number: string
    value: number
    dueDate: string
    status: string
    paymentLink: string | null
}

export interface FaqContract {
    number: string
    plan: string
    downloadSpeed: string
    uploadSpeed: string
    monthlyValue: number
    billingDay: number
    loyaltyPeriod: string
    status: string
}

export interface IFaqRepository {
    findPendingInvoicesByCpf(cpf: string): Promise<FaqInvoice[] | null>
    findContractByCpf(cpf: string): Promise<FaqContract | null>
}
