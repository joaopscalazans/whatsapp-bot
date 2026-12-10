import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import type {
    FaqContract,
    FaqInvoice,
    IFaqRepository,
} from '../../Application/Interfaces/IFaqRepository.js'

interface FaqCustomer {
    cpf: string
    invoices: FaqInvoice[]
    contract: FaqContract
}

interface FaqData {
    customers: FaqCustomer[]
}

function normalizeCpf(cpf: string): string {
    return cpf.replace(/\D/g, '')
}

export class JsonFaqRepository implements IFaqRepository {
    constructor(
        private readonly faqFilePath = resolve(
            process.cwd(),
            'src/Infra/Database/FAQ.json'
        )
    ) {}

    async findPendingInvoicesByCpf(
        cpf: string
    ): Promise<FaqInvoice[] | null> {
        const customer = await this.findCustomerByCpf(cpf)
        return customer?.invoices.filter(
            (invoice) => invoice.status === 'PENDENTE'
        ) ?? null
    }

    async findContractByCpf(cpf: string): Promise<FaqContract | null> {
        const customer = await this.findCustomerByCpf(cpf)
        return customer?.contract ?? null
    }

    private async findCustomerByCpf(cpf: string): Promise<FaqCustomer | null> {
        const content = await readFile(this.faqFilePath, 'utf8')
        const { customers } = JSON.parse(content) as FaqData
        const normalizedCpf = normalizeCpf(cpf)

        return customers.find(
            (customer) => normalizeCpf(customer.cpf) === normalizedCpf
        ) ?? null
    }
}
