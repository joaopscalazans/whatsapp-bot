// Aba "Pesquisa NPS": consulta GET /admin/nps, que repassa ao Java
// (/internal/v1/admin/nps) com a credencial de leitura do monitor.
const $ = (id) => document.getElementById(id)
const pageSize = 25
const states = ['AGUARDANDO_ENVIO', 'AGUARDANDO_NOTA', 'AGUARDANDO_COMENTARIO', 'CONCLUIDA', 'EXPIRADA', 'DISPENSADA', 'FALHA_ENVIO']
const number = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 })
const percent = new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 })
const fmt = (value) => (typeof value === 'number' ? number.format(value) : '—')

function day(date) {
    const pad = (n) => String(n).padStart(2, '0')
    return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
}
function zone(nps) {
    if (typeof nps !== 'number') return ['', 'Sem respostas no período']
    if (nps >= 75) return ['good', 'Zona de excelência']
    if (nps >= 50) return ['good', 'Zona de qualidade']
    if (nps >= 0) return ['', 'Zona de aperfeiçoamento']
    return ['bad', 'Zona crítica']
}

export function setupNps({ api, element, feedback, formatDate, label, onExpire, viewProtocol }) {
    let active = false,
        offset = 0,
        revision = 0
    function query() {
        const params = new URLSearchParams({ from: $('nps-from').value, to: $('nps-to').value })
        if ($('nps-unanswered').checked) params.set('answered', 'false')
        return params
    }
    function updateExport() {
        $('nps-export').href = '/admin/nps/export.csv?' + query()
    }
    function clear() {
        active = false
        revision++
        offset = 0
        $('nps-score').hidden = true
        $('nps-pagination').hidden = true
        for (const id of ['nps-summary', 'nps-states']) $(id).replaceChildren()
        for (const id of ['nps-reasons', 'nps-responses']) $(id).tBodies[0].replaceChildren()
        $('nps-period').textContent = ''
        $('nps-page').textContent = ''
        feedback('nps-feedback')
    }
    function activate() {
        clear()
        active = true
        if (!$('nps-to').value) {
            const today = new Date()
            $('nps-to').value = day(today)
            $('nps-from').value = day(new Date(today.getFullYear(), today.getMonth(), today.getDate() - 29))
        }
        void load()
    }
    function cell(row, value, className) {
        const td = element('td', className || '', value ?? '—')
        row.append(td)
        return td
    }
    function draw(data) {
        const s = data.summary
        const [tone, description] = zone(s.nps)
        $('nps-value').textContent = typeof s.nps === 'number' ? fmt(s.nps) : '—'
        $('nps-zone').textContent = description
        $('nps-value').parentElement.dataset.zone = tone
        const facts = [
            ['Pesquisas', fmt(s.surveys)],
            ['Respostas', fmt(s.answered)],
            ['Taxa de resposta', typeof s.responseRate === 'number' ? percent.format(s.responseRate) : '—'],
            ['Média das notas', fmt(s.averageScore)],
            ['Promotores (9-10)', fmt(s.promoters)],
            ['Neutros (7-8)', fmt(s.passives)],
            ['Detratores (0-6)', fmt(s.detractors)],
            ['Com comentário', fmt(s.comments)],
        ]
        $('nps-summary').replaceChildren(
            ...facts.map(([name, value]) => {
                const item = element('div')
                item.append(element('dt', '', name), element('dd', '', value))
                return item
            }),
        )
        $('nps-score').hidden = false
        $('nps-period').textContent = data.period.from && data.period.to
            ? 'De ' + data.period.from.split('-').reverse().join('/') + ' a ' + data.period.to.split('-').reverse().join('/')
            : ''
        const reasons = $('nps-reasons').tBodies[0]
        reasons.replaceChildren(
            ...data.byCloseReason.map((item) => {
                const row = element('tr')
                cell(row, label(item.closeReason))
                cell(row, fmt(item.summary.answered), 'num')
                cell(row, fmt(item.summary.nps), 'num')
                cell(row, fmt(item.summary.averageScore), 'num')
                return row
            }),
        )
        if (!data.byCloseReason.length) {
            const row = element('tr')
            cell(row, 'Nenhuma pesquisa no período.').colSpan = 4
            reasons.append(row)
        }
        $('nps-states').replaceChildren(
            ...states.map((state) => {
                const item = element('div')
                item.append(element('dt', '', label(state)), element('dd', '', fmt(data.states[state])))
                return item
            }),
        )
        const responses = $('nps-responses').tBodies[0]
        responses.replaceChildren(
            ...data.responses.items.map((item) => {
                const row = element('tr')
                cell(row, formatDate(item.scoredAt ?? item.createdAt), 'num')
                const score = element('span', 'nps-badge', item.score ?? '—')
                if (item.category) score.dataset.category = item.category
                cell(row, '').append(score)
                cell(row, item.comment || (item.score == null ? label(item.state) : '—'))
                cell(row, label(item.closeReason))
                cell(row, label(item.intent))
                const open = element('button', 'link', 'Abrir')
                open.type = 'button'
                open.title = item.conversationId
                open.addEventListener('click', () => viewProtocol(item.conversationId))
                cell(row, '').append(open)
                return row
            }),
        )
        if (!data.responses.items.length) {
            const row = element('tr')
            cell(row, 'Nenhuma resposta no período.').colSpan = 6
            responses.append(row)
        }
        const { total } = data.responses
        const last = Math.min(offset + data.responses.items.length, total ?? 0)
        $('nps-page').textContent = total ? offset + 1 + '–' + last + ' de ' + total : ''
        $('nps-pagination').hidden = !total || total <= pageSize
        $('nps-previous').disabled = offset === 0
        $('nps-next').disabled = last >= total
    }
    async function load() {
        const current = ++revision
        updateExport()
        feedback('nps-feedback', 'Consultando…')
        try {
            const params = query()
            params.set('offset', String(offset))
            params.set('limit', String(pageSize))
            const data = await api('nps?' + params)
            if (!active || current !== revision) return
            feedback('nps-feedback')
            draw(data)
        } catch (error) {
            if (!active || current !== revision) return
            if (error.status === 401) return onExpire()
            feedback(
                'nps-feedback',
                error.status === 400
                    ? 'Confira o período: no máximo 366 dias, com início antes do fim.'
                    : 'Não foi possível consultar o NPS agora.',
                'error',
            )
        }
    }
    $('nps-filters').addEventListener('submit', (event) => {
        event.preventDefault()
        offset = 0
        void load()
    })
    for (const id of ['nps-from', 'nps-to', 'nps-unanswered']) $(id).addEventListener('change', updateExport)
    $('refresh-nps').addEventListener('click', () => void load())
    $('nps-previous').addEventListener('click', () => {
        offset = Math.max(0, offset - pageSize)
        void load()
    })
    $('nps-next').addEventListener('click', () => {
        offset += pageSize
        void load()
    })
    return { activate, clear }
}
