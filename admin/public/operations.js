const $ = (id) => document.getElementById(id)
const origins = {
    database: 'Chave cadastrada no painel',
    environment: 'Chave do ambiente',
    local: 'Regras locais',
    unavailable: 'Origem indisponível',
}
const modes = { openrouter: 'OpenRouter', local: 'Regras locais', unavailable: 'Configuração indisponível' }
const gatewayLabels = {
    awaiting_qr: 'Aguardando leitura do QR',
    connecting: 'Conectando',
    connected: 'Conectado',
    disconnected: 'Desconectado',
    unavailable: 'Indisponível',
}
const events = {
    'conversation.created': 'Protocolo aberto',
    'conversation.queued': 'Entrada na fila',
    'conversation.claimed': 'Atendimento assumido',
    'conversation.closed': 'Protocolo encerrado',
    'message.created': 'Mensagem registrada',
    'message.received': 'Mensagem recebida',
    'message.sent': 'Mensagem enviada',
    'message.failed': 'Falha de envio',
    'survey.updated': 'Pesquisa atualizada',
    'ai.failed': 'Falha no turno de IA',
}
const lower = (value) => (typeof value === 'number' ? value : 'Indisponível')
const timingInputs = {
    messageDebounceSeconds: 'message-debounce-seconds',
    warningMinutes: 'warning-minutes',
    expirationMinutes: 'expiration-minutes',
    surveyTimeoutMinutes: 'survey-timeout-minutes',
}
function showTimings(settings) {
    for (const [field, id] of Object.entries(timingInputs)) $(id).value = settings?.[field] ?? ''
}

export function setupOperations({
    api,
    element,
    fields,
    feedback,
    stages,
    formatDate,
    onExpire,
    viewStage,
    viewProtocol,
}) {
    let section = '',
        revision = 0,
        timer,
        saved = null,
        saving = false
    function disableSettings(value) {
        $('timing-controls').disabled = value
        $('key-controls').disabled = value
        $('refresh-config').disabled = saving
        $('confirm-remove-key').disabled = saving
    }
    function clear() {
        section = ''
        revision++
        clearTimeout(timer)
        saved = null
        saving = false
        disableSettings(true)
        $('provider-key').value = ''
        showTimings(null)
        $('confirm-key').hidden = true
        $('remove-key').hidden = true
        $('monitor-active').textContent = 'Ver chats ativos'
        for (const id of [
            'monitor-at',
            'service-health',
            'processing',
            'monitor-stages',
            'monitor-activity',
            'key-state',
        ])
            $(id).replaceChildren()
        for (const id of ['monitor-feedback', 'config-feedback', 'timing-feedback', 'key-feedback'])
            feedback(id)
    }
    function activate(next) {
        clear()
        section = next
        if (section === 'monitor') void monitor()
        if (section === 'config') void readSettings()
    }
    function service(name, message, tone) {
        const div = element('div', 'service-health')
        div.dataset.tone = tone
        div.append(element('strong', '', name), element('span', '', message))
        return div
    }
    function drawOverview(data) {
        $('monitor-at').textContent = data ? 'Verificado em ' + formatDate(data.checkedAt) : ''
        const health = data?.services || {}
        const apiHealth =
            health.api === 'up'
                ? 'Disponível'
                : health.api === 'down'
                  ? 'Falha na verificação de saúde'
                  : 'Indisponível'
        const ai = health.ai || {}
        let aiHealth = 'Indisponível'
        if (ai.health === 'up') aiHealth = 'Disponível · ' + (modes[ai.mode] || modes.unavailable)
        if (ai.health === 'down') aiHealth = 'Falha na verificação de saúde'
        const gateway = health.gateway || 'unavailable'
        $('service-health').replaceChildren(
            service('API Java', apiHealth, health.api === 'up' ? 'ok' : 'error'),
            service(
                'Motor de IA · Go',
                aiHealth,
                ai.health === 'up' && ai.mode !== 'unavailable' ? 'ok' : 'error',
            ),
            service(
                'WhatsApp',
                gatewayLabels[gateway] || 'Indisponível',
                gateway === 'connected'
                    ? 'ok'
                    : ['disconnected', 'unavailable'].includes(gateway)
                      ? 'error'
                      : 'pending',
            ),
        )
        const report = data?.report
        const open = ['bot', 'queue', 'human'].map((stage) => report?.stages[stage])
        $('monitor-active').textContent = open.every(Number.isSafeInteger)
            ? 'Ver chats ativos (' + open.reduce((a, b) => a + b, 0) + ')'
            : 'Ver chats ativos'
        const filterButtons = Object.entries(stages).map(([stage, title]) => {
            const btn = element('button', 'stage-filter')
            btn.type = 'button'
            btn.dataset.stage = stage
            btn.append(element('span', '', title), element('strong', '', report?.stages[stage] ?? '—'))
            btn.setAttribute('aria-label', title + ', abrir protocolos')
            btn.addEventListener('click', () => viewStage(stage))
            return btn
        })
        $('monitor-stages').replaceChildren(...filterButtons)
        fields('processing', [
            ['Turnos pendentes da IA', lower(report?.ai.pendingTurns)],
            ['Falhas de turno da IA acumuladas', lower(report?.ai.failedTurns)],
            ['Mensagens aguardando envio', lower(report?.delivery.pending)],
            ['Falhas definitivas de envio acumuladas', lower(report?.delivery.failed)],
        ])
        const activity = report?.recentActivity || []
        $('monitor-activity').replaceChildren(
            ...(activity.length
                ? activity.map((item) => {
                      const li = element('li'),
                          btn = element('button')
                      btn.type = 'button'
                      btn.append(
                          element('strong', '', events[item.kind] || item.kind),
                          element('small', '', formatDate(item.createdAt) + ' · ' + item.conversationId),
                      )
                      btn.addEventListener('click', () => viewProtocol(item.conversationId))
                      li.append(btn)
                      return li
                  })
                : [
                      element(
                          'li',
                          'hint',
                          report ? 'Nenhuma atividade registrada.' : 'Atividade indisponível.',
                      ),
                  ]),
        )
        feedback(
            'monitor-feedback',
            report ? '' : 'Relatório de protocolos e processamento indisponível.',
            report ? '' : 'error',
        )
    }
    async function monitor() {
        if (section !== 'monitor' || document.hidden) return
        const current = ++revision
        clearTimeout(timer)
        try {
            const data = await api('overview')
            if (revision === current) drawOverview(data)
        } catch (err) {
            if (revision !== current) return
            if (err.status === 401) return onExpire()
            drawOverview(null)
        } finally {
            if (revision === current && !document.hidden) timer = setTimeout(monitor, 15000)
        }
    }
    function apply(settings, updateTiming = true) {
        saved = settings
        if (updateTiming) showTimings(settings)
        $('remove-key').hidden = !settings.openRouterKeyConfigured
        $('confirm-key').hidden = true
        fields('key-state', [
            ['Chave cadastrada no painel', settings.openRouterKeyConfigured ? 'Sim' : 'Não'],
            ['Origem em uso pelo motor de IA', origins[settings.keySource] || origins.unavailable],
        ])
    }
    async function readSettings() {
        if (section !== 'config' || saving) return
        const current = ++revision
        disableSettings(true)
        feedback('config-feedback', 'Consultando configurações…')
        try {
            const settings = await api('runtime-settings')
            if (current !== revision) return
            apply(settings)
            feedback('config-feedback')
        } catch (err) {
            if (current !== revision) return
            if (err.status === 401) return onExpire()
            saved = null
            showTimings(null)
            $('remove-key').hidden = $('confirm-key').hidden = true
            fields('key-state', [['Cadastro', 'Indisponível']])
            feedback('config-feedback', 'Não foi possível consultar a configuração do backend.', 'error')
        } finally {
            if (current === revision) disableSettings(!saved)
        }
    }
    async function save(patch, target, success) {
        if (section !== 'config' || saving || !saved) return
        const current = ++revision
        saving = true
        disableSettings(true)
        feedback(target, 'Salvando…')
        try {
            const settings = await api('runtime-settings', 'PATCH', patch)
            if (revision !== current) return
            apply(settings, !Object.hasOwn(patch, 'openRouterKey'))
            feedback(target, success, 'ok')
        } catch (err) {
            if (revision !== current) return
            if (err.status === 401) return onExpire()
            const message =
                err.status === 400
                    ? 'Confira os dados e tente novamente.'
                    : 'Não foi possível confirmar a alteração. Atualize para consultar a configuração atual.'
            feedback(target, message, 'error')
        } finally {
            if (revision === current) {
                saving = false
                disableSettings(!saved)
                $(target).focus({ preventScroll: true })
                $(target).scrollIntoView({ block: 'nearest' })
            }
        }
    }
    $('monitor-active').addEventListener('click', () => viewStage('active'))
    $('refresh-monitor').addEventListener('click', monitor)
    $('refresh-config').addEventListener('click', readSettings)
    $('timing-form').addEventListener('submit', (event) => {
        event.preventDefault()
        if (!saved || saving || !event.currentTarget.reportValidity()) return
        if ($('warning-minutes').valueAsNumber >= $('expiration-minutes').valueAsNumber)
            return feedback('timing-feedback', 'O aviso deve ocorrer antes do encerramento.', 'error')
        const patch = {}
        for (const [field, id] of Object.entries(timingInputs)) {
            const value = $(id).valueAsNumber
            if (value !== saved[field]) patch[field] = value
        }
        if (!Object.keys(patch).length) return feedback('timing-feedback', 'Os prazos já estão salvos.')
        void save(patch, 'timing-feedback', 'Prazos atualizados.')
    })
    $('key-form').addEventListener('submit', (event) => {
        event.preventDefault()
        const openRouterKey = $('provider-key').value
        if (!/^[!-~]{1,1024}$/.test(openRouterKey))
            return feedback('key-feedback', 'Use até 1.024 caracteres, sem espaços.', 'error')
        $('provider-key').value = ''
        void save({ openRouterKey }, 'key-feedback', 'Chave cadastrada.')
    })
    $('remove-key').addEventListener('click', () => {
        $('confirm-key').hidden = false
        $('confirm-remove-key').focus()
    })
    $('cancel-remove-key').addEventListener('click', () => {
        $('confirm-key').hidden = true
        $('remove-key').focus()
    })
    $('confirm-remove-key').addEventListener('click', () => {
        void save({ openRouterKey: null }, 'key-feedback', 'Chave cadastrada removida.')
    })
    document.addEventListener('visibilitychange', () => {
        clearTimeout(timer)
        if (!document.hidden && section === 'monitor') void monitor()
    })
    return { activate, clear }
}
