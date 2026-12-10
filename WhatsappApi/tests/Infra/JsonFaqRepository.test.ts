import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { JsonFaqRepository } from '../../src/Infra/Repositories/JsonFaqRepository.js'

const testFaqPath = fileURLToPath(new URL('./FAQ-test.json', import.meta.url))

async function withTemporaryFaq(
    data: unknown,
    run: (faqPath: string) => Promise<void>
): Promise<void> {
    const directory = await mkdtemp(join(tmpdir(), 'faq-repository-'))
    const faqPath = join(directory, 'FAQ.json')

    try {
        await writeFile(faqPath, JSON.stringify(data), 'utf8')
        await run(faqPath)
    } finally {
        await rm(directory, { recursive: true, force: true })
    }
}

const contract = {
    number: 'CTR-TEST-001',
    plan: 'Fibra 500 Mega',
    downloadSpeed: '500 Mbps',
    uploadSpeed: '250 Mbps',
    monthlyValue: 129.9,
    billingDay: 15,
    loyaltyPeriod: '12 meses',
    status: 'ATIVO',
}

describe('JsonFaqRepository', () => {
    it('deve retornar somente as faturas pendentes do cliente por CPF', async () => {
        const repository = new JsonFaqRepository(testFaqPath)

        const invoices =
            await repository.findPendingInvoicesByCpf('12345678909')

        assert.equal(invoices?.length, 1)
        assert.equal(invoices?.[0]?.number, 'FAT-2026-001')
        assert.equal(invoices?.[0]?.status, 'PENDENTE')
    })

    it('deve retornar as informações contratuais do cliente por CPF', async () => {
        const repository = new JsonFaqRepository(testFaqPath)
        const result = await repository.findContractByCpf('123.456.789-09')

        assert.equal(result?.number, 'CTR-2026-001')
        assert.equal(result?.plan, 'Fibra 500 Mega')
        assert.equal(result?.status, 'ATIVO')
    })

    it('deve retornar null quando o CPF não estiver cadastrado', async () => {
        const repository = new JsonFaqRepository(testFaqPath)

        assert.equal(
            await repository.findPendingInvoicesByCpf('11111111111'),
            null
        )
        assert.equal(await repository.findContractByCpf('11111111111'), null)
    })

    it('deve retornar uma lista vazia quando o cliente não tiver faturas pendentes', async () => {
        await withTemporaryFaq(
            {
                customers: [
                    {
                        cpf: '000.000.000-00',
                        invoices: [],
                        contract,
                    },
                ],
            },
            async (faqPath) => {
                const repository = new JsonFaqRepository(faqPath)

                assert.deepEqual(
                    await repository.findPendingInvoicesByCpf('00000000000'),
                    []
                )
            }
        )
    })
})
