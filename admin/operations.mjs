// Cada resposta passa por uma projeção explícita antes de chegar ao navegador.
const oneOf = (value, allowed, missing = 'unavailable') => (allowed.includes(value) ? value : missing)
const count = (value) => (Number.isSafeInteger(value) && value >= 0 ? value : null)
const gatewayStates = ['awaiting_qr', 'connecting', 'connected', 'disconnected']
const stageNames = ['bot', 'queue', 'human', 'nps', 'closed']

async function read(url, options = {}) {
    const response = await fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(5000) })
    if (!response.ok) {
        await response.body?.cancel()
        throw Object.assign(new Error('Serviço indisponível.'), { upstreamStatus: response.status })
    }
    return response.json()
}
function unavailable(message, status = 503) {
    return Object.assign(new Error(message), { status })
}
function validMinute(value) {
    return Number.isInteger(value) && value >= 1 && value <= 10080
}
function validDebounce(value) {
    return Number.isInteger(value) && value >= 0 && value <= 120
}
function validate(patch) {
    const keys = Object.keys(patch)
    const allowed = ['warningMinutes', 'expirationMinutes', 'messageDebounceSeconds', 'surveyTimeoutMinutes', 'openRouterKey']
    if (!keys.length || keys.some((key) => !allowed.includes(key)))
        throw unavailable('Ajustes inválidos.', 400)
    for (const key of ['warningMinutes', 'expirationMinutes', 'surveyTimeoutMinutes']) {
        if (Object.hasOwn(patch, key) && !validMinute(patch[key]))
            throw unavailable('Informe minutos entre 1 e 10.080.', 400)
    }
    if (Object.hasOwn(patch, 'messageDebounceSeconds') && !validDebounce(patch.messageDebounceSeconds))
        throw unavailable('Informe uma espera entre 0 e 120 segundos inteiros.', 400)
    if (
        'warningMinutes' in patch &&
        'expirationMinutes' in patch &&
        patch.warningMinutes >= patch.expirationMinutes
    )
        throw unavailable('O aviso deve ocorrer antes do encerramento.', 400)
    if (
        'openRouterKey' in patch &&
        patch.openRouterKey !== null &&
        (typeof patch.openRouterKey !== 'string' || !/^[!-~]{1,1024}$/.test(patch.openRouterKey))
    )
        throw unavailable('Informe uma chave de até 1.024 caracteres, sem espaços.', 400)
}
function projectReport(value) {
    if (!value || !value.stages || !value.delivery || !value.ai) return null
    return {
        stages: Object.fromEntries(stageNames.map((name) => [name, count(value.stages[name])])),
        delivery: { pending: count(value.delivery.pending), failed: count(value.delivery.failed) },
        ai: { pendingTurns: count(value.ai.pendingTurns), failedTurns: count(value.ai.failedTurns) },
        recentActivity: Array.isArray(value.recentActivity)
            ? value.recentActivity
                  .map(({ kind, conversationId, createdAt }) => ({ kind, conversationId, createdAt }))
                  .filter(
                      (e) =>
                          typeof e.kind === 'string' &&
                          typeof e.conversationId === 'string' &&
                          Number.isFinite(e.createdAt),
                  )
            : [],
    }
}
const isoDay = /^\d{4}-\d{2}-\d{2}$/
const surveyStates = ['AGUARDANDO_ENVIO', 'AGUARDANDO_NOTA', 'AGUARDANDO_COMENTARIO', 'CONCLUIDA', 'EXPIRADA', 'DISPENSADA', 'FALHA_ENVIO']
const closeReasons = ['IA', 'ATENDENTE', 'INATIVIDADE', 'ADMINISTRADOR']
const ratio = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null)
const text = (value, max = 4000) => (typeof value === 'string' ? value.slice(0, max) : null)
// Filtros aceitos pela API de NPS do Java; qualquer outro parâmetro é descartado.
function npsQuery(query, paged) {
    const out = new URLSearchParams()
    for (const key of ['from', 'to']) {
        const value = query.get(key)
        if (value === null || value === '') continue
        if (!isoDay.test(value)) throw unavailable('Use datas no formato AAAA-MM-DD.', 400)
        out.set(key, value)
    }
    const answered = query.get('answered')
    if (answered !== null) out.set('answered', answered === 'false' ? 'false' : 'true')
    if (paged)
        for (const key of ['offset', 'limit']) {
            const value = query.get(key)
            if (value === null) continue
            if (!/^\d{1,6}$/.test(value)) throw unavailable('Paginação inválida.', 400)
            out.set(key, value)
        }
    return out
}
function projectSummary(value) {
    const s = value || {}
    return {
        surveys: count(s.surveys),
        asked: count(s.asked),
        answered: count(s.answered),
        promoters: count(s.promoters),
        passives: count(s.passives),
        detractors: count(s.detractors),
        nps: ratio(s.nps),
        averageScore: ratio(s.averageScore),
        responseRate: ratio(s.responseRate),
        comments: count(s.comments),
    }
}
function projectNps(value) {
    if (!value?.summary || !value.responses || !Array.isArray(value.responses.items)) return null
    return {
        period: {
            from: isoDay.test(value.period?.from) ? value.period.from : null,
            to: isoDay.test(value.period?.to) ? value.period.to : null,
        },
        summary: projectSummary(value.summary),
        byCloseReason: (Array.isArray(value.byCloseReason) ? value.byCloseReason : []).map((item) => ({
            closeReason: oneOf(item?.closeReason, closeReasons, null),
            summary: projectSummary(item?.summary),
        })),
        states: Object.fromEntries(surveyStates.map((state) => [state, count(value.states?.[state]) ?? 0])),
        responses: {
            total: count(value.responses.total),
            offset: count(value.responses.offset),
            limit: count(value.responses.limit),
            items: value.responses.items.map((item) => ({
                conversationId: text(item?.conversationId, 128),
                state: oneOf(item?.state, surveyStates, null),
                score: Number.isInteger(item?.score) && item.score >= 0 && item.score <= 10 ? item.score : null,
                category: oneOf(item?.category, ['PROMOTOR', 'NEUTRO', 'DETRATOR'], null),
                comment: text(item?.comment),
                closeReason: oneOf(item?.closeReason, closeReasons, null),
                queue: text(item?.queue, 64),
                agentId: text(item?.agentId, 256),
                intent: text(item?.intent, 64),
                createdAt: Number.isFinite(item?.createdAt) ? item.createdAt : null,
                askedAt: Number.isFinite(item?.askedAt) ? item.askedAt : null,
                scoredAt: Number.isFinite(item?.scoredAt) ? item.scoredAt : null,
                finishedAt: Number.isFinite(item?.finishedAt) ? item.finishedAt : null,
            })),
        },
    }
}
export function createOperations({
    backendUrl,
    backendHealthUrl,
    aiUrl,
    monitorToken,
    settingsToken,
    gateway,
}) {
    async function aiHealth() {
        try {
            const data = await read(new URL('/healthz', aiUrl))
            return {
                health: data.status === 'ok' ? 'up' : 'down',
                mode: oneOf(data.mode, ['openrouter', 'local']),
                keySource: oneOf(data.keySource, ['database', 'environment', 'local']),
                settingsStatus: oneOf(data.settingsStatus, ['ok', 'disabled']),
            }
        } catch {
            return {
                health: 'unavailable',
                mode: 'unavailable',
                keySource: 'unavailable',
                settingsStatus: 'unavailable',
            }
        }
    }
    async function backendHealth() {
        try {
            return (await read(backendHealthUrl)).status === 'UP' ? 'up' : 'down'
        } catch (error) {
            return error.upstreamStatus === 503 ? 'down' : 'unavailable'
        }
    }
    async function report() {
        if (!monitorToken) return null
        try {
            return projectReport(
                await read(new URL('/internal/v1/monitor/report', backendUrl), {
                    headers: { authorization: 'Bearer ' + monitorToken },
                }),
            )
        } catch {
            return null
        }
    }
    async function settings(patch) {
        if (!settingsToken) throw unavailable('O serviço de configurações está indisponível.')
        if (patch !== undefined) validate(patch)
        let data
        try {
            data = await read(new URL('/internal/v1/admin/settings', backendUrl), {
                method: patch === undefined ? 'GET' : 'PATCH',
                headers: { authorization: 'Bearer ' + settingsToken, 'content-type': 'application/json' },
                body: patch === undefined ? undefined : JSON.stringify(patch),
            })
        } catch (error) {
            if (error.upstreamStatus === 400 || error.upstreamStatus === 422)
                throw unavailable(
                    'Confira a chave e os prazos. O aviso deve ocorrer antes do encerramento.',
                    400,
                )
            throw unavailable('Não foi possível confirmar as configurações no backend.')
        }
        if (
            !data ||
            !validMinute(data.warningMinutes) ||
            !validMinute(data.expirationMinutes) ||
            !validMinute(data.surveyTimeoutMinutes) ||
            !validDebounce(data.messageDebounceSeconds) ||
            data.warningMinutes >= data.expirationMinutes ||
            typeof data.openRouterKeyConfigured !== 'boolean'
        )
            throw unavailable('Resposta de configuração inválida.')
        const health = await aiHealth()
        return {
            warningMinutes: data.warningMinutes,
            expirationMinutes: data.expirationMinutes,
            messageDebounceSeconds: data.messageDebounceSeconds,
            surveyTimeoutMinutes: data.surveyTimeoutMinutes,
            openRouterKeyConfigured: data.openRouterKeyConfigured,
            keySource: health.keySource,
            settingsStatus: health.settingsStatus,
        }
    }
    async function overview() {
        const [api, ai, wa, summary] = await Promise.all([
            backendHealth(),
            aiHealth(),
            gateway('status')
                .then((data) => oneOf(data.state, gatewayStates))
                .catch(() => 'unavailable'),
            report(),
        ])
        return { checkedAt: Date.now(), services: { api, ai, gateway: wa }, report: summary }
    }
    async function closeConversation(id, survey = false) {
        if (!settingsToken || !backendUrl) throw unavailable('Encerramento administrativo indisponível.')
        let result
        try {
            const path = '/internal/v1/admin/conversations/' + encodeURIComponent(id) + (survey ? '/survey/close' : '/close')
            result = await read(new URL(path, backendUrl), {
                method: 'POST',
                headers: { authorization: 'Bearer ' + settingsToken },
            })
        } catch (error) {
            if (error.upstreamStatus === 404) throw unavailable('Protocolo não encontrado.', 404)
            if (survey && error.upstreamStatus === 409) throw unavailable('Este protocolo não tem uma pesquisa para encerrar.', 409)
            throw unavailable('Não foi possível confirmar o encerramento no backend.')
        }
        if (result?.id !== id || result.status !== 'ENCERRADA')
            throw unavailable('O backend ainda não confirmou o encerramento.')
        const closeReason = oneOf(result.closeReason, ['ADMINISTRADOR', 'ATENDENTE', 'IA', 'INATIVIDADE'], null)
        if (survey) {
            const state = result.exitSurvey?.state
            if (!['DISPENSADA', 'CONCLUIDA', 'EXPIRADA', 'FALHA_ENVIO'].includes(state))
                throw unavailable('O backend ainda não confirmou o encerramento da pesquisa.')
            return { id, status: result.status, closeReason, exitSurvey: { state } }
        }
        return { id, status: result.status, closeReason }
    }
    async function npsRequest(path, query, paged) {
        if (!monitorToken || !backendUrl) throw unavailable('O relatório de NPS está indisponível.')
        const url = new URL('/internal/v1/admin/nps' + path, backendUrl)
        url.search = npsQuery(query, paged).toString()
        let response
        try {
            response = await fetch(url, {
                headers: { authorization: 'Bearer ' + monitorToken },
                redirect: 'error',
                signal: AbortSignal.timeout(15000),
            })
        } catch {
            throw unavailable('O backend de NPS está indisponível.')
        }
        if (response.status === 400) {
            const detail = await response.json().catch(() => ({}))
            throw unavailable(typeof detail.error === 'string' ? detail.error : 'Período inválido.', 400)
        }
        if (!response.ok) {
            await response.body?.cancel()
            throw unavailable('O backend de NPS está indisponível.')
        }
        return response
    }
    async function nps(query) {
        const data = projectNps(await (await npsRequest('', query, true)).json())
        if (!data) throw unavailable('Resposta de NPS inválida.')
        return data
    }
    async function npsCsv(query) {
        const response = await npsRequest('/export.csv', query, false)
        const name = /filename="(nps-[\d-]+-a-[\d-]+\.csv)"/.exec(response.headers.get('content-disposition') || '')?.[1]
        return { name: name || 'nps.csv', body: await response.text() }
    }
    // Conta única do app de atendimento (sintonia-mobile).
    async function attendant(method = 'GET', body) {
        if (!settingsToken || !backendUrl) throw unavailable('O cadastro do atendente está indisponível.')
        if (method === 'PUT') {
            const email = typeof body?.email === 'string' ? body.email.trim() : ''
            const password = body?.password
            if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)
                throw unavailable('Informe um e-mail válido.', 400)
            if (typeof password !== 'string' || password.length < 12 || password.length > 256)
                throw unavailable('A senha deve ter de 12 a 256 caracteres.', 400)
            body = { email, password }
        }
        let response
        try {
            response = await fetch(new URL('/internal/v1/admin/attendant', backendUrl), {
                method,
                headers: { authorization: 'Bearer ' + settingsToken, 'content-type': 'application/json' },
                body: method === 'PUT' ? JSON.stringify(body) : undefined,
                redirect: 'error',
                signal: AbortSignal.timeout(15000),
            })
        } catch {
            throw unavailable('Não foi possível confirmar o atendente no backend.')
        }
        if (response.status === 400 || response.status === 409) {
            const detail = await response.json().catch(() => ({}))
            throw unavailable(typeof detail.error === 'string' ? detail.error : 'Dados recusados.', response.status)
        }
        if (!response.ok) {
            await response.body?.cancel()
            throw unavailable('Não foi possível confirmar o atendente no backend.')
        }
        const data = await response.json()
        if (typeof data?.configured !== 'boolean') throw unavailable('Resposta do atendente inválida.')
        return {
            configured: data.configured,
            email: data.configured && typeof data.email === 'string' ? data.email : null,
            managedBy: data.managedBy === 'config' ? 'config' : 'admin',
        }
    }
    return { settings, overview, closeConversation, nps, npsCsv, attendant }
}
