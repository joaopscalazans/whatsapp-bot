import { setupOperations } from './operations.js'
import { setupNps } from './nps.js'
import { setupAttendant } from './attendant.js'
const $ = id => document.getElementById(id)
let generation = 0
let signedIn = false
let statusRequest = 0
let timer
let state = 'unavailable'
let busyReconnect = false
let sending = false
let lastDraft = null
const dashboard = {
  section: '', stage: 'all', offset: 0, selected: null, before: null,
  closeable: null, closing: new Map(),
  messages: new Map(), sequence: 0, timer: null, listSignature: '', detailSignature: '', messageSignature: '',
}

const states = {
  awaiting_qr: ['Aguardando leitura', 'Leia o QR no WhatsApp', 'No celular, abra Aparelhos conectados, escolha Conectar um aparelho e aponte a câmera para o código.'],
  connecting: ['Conectando', 'Conexão em andamento', 'O gateway está estabelecendo o vínculo com o WhatsApp.'],
  connected: ['Conectado', 'Aparelho vinculado', 'O canal está pronto para o envio de uma mensagem de teste.'],
  disconnected: ['Desconectado', 'Vincule um aparelho', 'Selecione Conectar aparelho para solicitar um QR de pareamento.'],
  unavailable: ['Indisponível', 'Gateway indisponível', 'Verifique se o serviço do WhatsApp está em execução e atualize o status.'],
}

class HttpError extends Error {
  constructor(status) {
    super('HTTP ' + status)
    this.status = status
  }
}
async function api(path, method = 'GET', body) {
  const response = await fetch('/admin/' + path, {
    method, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(15000),
    headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  if (!response.ok) throw new HttpError(response.status)
  const raw = await response.text()
  return raw ? JSON.parse(raw) : {}
}

function feedback(id, text = '', tone = '') {
  $(id).textContent = text
  $(id).dataset.tone = tone
}

function clearQr() {
  $('qr-image').hidden = true
  $('qr-image').removeAttribute('src')
}
function loginView(message = '') {
  signedIn = false
  generation++
  clearTimeout(timer)
  clearQr()
  resetDashboard()
  operations.clear()
  npsView.clear()
  attendantView.clear()
  state = 'unavailable'
  lastDraft = null
  $('password').value = ''
  $('password').type = 'password'
  $('toggle-password').textContent = 'Mostrar'
  $('toggle-password').setAttribute('aria-pressed', 'false')
  $('message').value = ''
  $('phone').value = ''
  $('phone').setCustomValidity('')
  $('account').textContent = ''
  $('send').disabled = true
  $('admin-view').hidden = true
  $('logout').hidden = true
  $('login-view').hidden = false
  $('initial-status').hidden = true
  for (const id of ['device-feedback', 'settings-feedback', 'send-feedback','admin-feedback']) feedback(id)
  feedback('login-feedback', message, message ? 'error' : '')
}

function errorMessage(error) {
  if (error.status === 429) return 'Muitas tentativas. Aguarde um momento antes de tentar novamente.'
  if (error.status === 403) return 'O servidor recusou esta operação. Abra a administração pelo endereço local.'
  if (error.status === 409) return 'O estado da conexão mudou. Atualize o status e tente novamente.'
  if (error.status === 400 || error.status === 422) return 'Revise os dados informados antes de tentar novamente.'
  if (error.status === 503) return 'O gateway está indisponível. Confira a conexão do aparelho.'
  return 'Não foi possível confirmar a solicitação. Verifique a conexão e tente novamente.'
}
function handlePrivateError(error, target, epoch) {
  if (epoch !== generation) return
  if (error.status === 401) loginView('A sessão expirou. Entre novamente.')
  else feedback(target, errorMessage(error), 'error')
}

function controls() {
  $('send').disabled = !signedIn || sending || state !== 'connected'
  $('phone').disabled = sending
  $('message').disabled = sending
  $('test-form').setAttribute('aria-busy', String(sending))
  $('send-help').textContent = state === 'connected'
    ? 'O envio usa o número e a mensagem informados acima.'
    : 'Conecte um aparelho para enviar.'
  $('reconnect').hidden = state !== 'disconnected' && state !== 'unavailable'
  $('reconnect').disabled = busyReconnect
  $('refresh-status').disabled = busyReconnect
}
function showDevice(data) {
  state = Object.hasOwn(states, data?.state) ? data.state : 'unavailable'
  const [badge, title, description] = states[state]
  const qr = state === 'awaiting_qr' && typeof data.qrImage === 'string'
    && /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(data.qrImage) ? data.qrImage : null
  $('state-badge').dataset.state = state
  $('device-stage').dataset.state = state
  $('state-label').textContent = badge
  $('device-heading').textContent = state === 'awaiting_qr' && !qr ? 'Preparando o código QR' : title
  $('device-description').textContent = state === 'awaiting_qr' && !qr
    ? 'O código de pareamento aparecerá aqui quando estiver disponível.' : description
  $('account-info').hidden = state !== 'connected' || !data.account
  $('account').textContent = state === 'connected' ? data.account || '' : ''
  $('device-placeholder').hidden = Boolean(qr)
  if (qr) {
    if ($('qr-image').getAttribute('src') !== qr) $('qr-image').src = qr
    $('qr-image').hidden = false
  } else clearQr()
  controls()
}

async function refreshStatus() {
  if (!signedIn || dashboard.section !== 'device') return
  const epoch = generation
  const seq = ++statusRequest
  clearTimeout(timer)
  try {
    const data = await api('status')
    if (epoch === generation && seq === statusRequest) showDevice(data)
  } catch (error) {
    if (epoch !== generation || seq !== statusRequest) return
    showDevice({ state: 'unavailable' })
    if (error.status === 401) handlePrivateError(error, 'device-feedback', epoch)
  } finally {
    if (signedIn && dashboard.section === 'device' && epoch === generation && seq === statusRequest && !document.hidden) {
      timer = setTimeout(refreshStatus, state === 'connected' ? 6000 : 2400)
    }
  }
}

async function enterAdmin() {
  signedIn = true
  const epoch = ++generation
  sending = false
  busyReconnect = false
  $('initial-status').hidden = true
  $('login-view').hidden = true
  $('admin-view').hidden = false
  $('logout').hidden = false
  $('password').value = ''
  $('page-title').focus({ preventScroll: true })
  showDevice({ state: 'connecting' })
  selectSection()
  const typed = $('phone').value
  try {
    const settings = await api('settings')
    if (epoch === generation && $('phone').value === typed) $('phone').value = settings.testPhone || ''
  } catch (error) {
    handlePrivateError(error, 'settings-feedback', epoch)
  }
}

$('login-form').addEventListener('submit', async event => {
  event.preventDefault()
  if ($('login-submit').disabled) return
  $('login-submit').disabled = true
  $('login-form').setAttribute('aria-busy', 'true')
  feedback('login-feedback')
  try {
    await api('login', 'POST', { password: $('password').value })
    await enterAdmin()
  } catch (error) {
    feedback('login-feedback', error.status === 401 ? 'Senha incorreta. Tente novamente.' : errorMessage(error), 'error')
  } finally {
    $('login-submit').disabled = false
    $('login-form').setAttribute('aria-busy', 'false')
  }
})
$('toggle-password').addEventListener('click', () => {
  const reveal = $('password').type === 'password'
  $('password').type = reveal ? 'text' : 'password'
  $('toggle-password').textContent = reveal ? 'Ocultar' : 'Mostrar'
  $('toggle-password').setAttribute('aria-pressed', String(reveal))
})
$('logout').addEventListener('click', async () => {
  const epoch = generation
  $('logout').disabled = true
  try {
    await api('logout', 'POST')
    loginView()
  } catch (error) {
    handlePrivateError(error, 'admin-feedback', epoch)
  } finally {
    $('logout').disabled = false
  }
})
$('refresh-status').addEventListener('click', () => {
  feedback('device-feedback')
  void refreshStatus()
})
$('reconnect').addEventListener('click', async () => {
  if (busyReconnect || !signedIn) return
  const epoch = generation
  busyReconnect = true
  controls()
  feedback('device-feedback', 'Solicitando conexão…')
  try {
    await api('reconnect', 'POST')
    if (epoch === generation) {
      feedback('device-feedback', 'Solicitação de conexão registrada.', 'ok')
      await refreshStatus()
    }
  } catch (error) {
    handlePrivateError(error, 'device-feedback', epoch)
  } finally {
    busyReconnect = false
    if (epoch === generation) controls()
  }
})

function phoneNumber() {
  const input = $('phone')
  const number = input.value.trim().replace(/[().\s-]/g, '').replace(/^\+/, '')
  input.setCustomValidity(/^[1-9]\d{7,14}$/.test(number) ? '' : 'Informe de 8 a 15 dígitos, começando pelo código do país sem zero.')
  return input.reportValidity() ? number : null
}
$('phone').addEventListener('input', () => {
  $('phone').setCustomValidity('')
  feedback('settings-feedback')
})
$('save-phone').addEventListener('click', async () => {
  const phone = phoneNumber()
  if (!phone || !signedIn) return
  const epoch = generation
  $('save-phone').disabled = true
  feedback('settings-feedback', 'Salvando número…')
  try {
    await api('settings', 'PUT', { testPhone: phone })
    if (epoch === generation) feedback('settings-feedback', 'Número padrão salvo.', 'ok')
  } catch (error) {
    handlePrivateError(error, 'settings-feedback', epoch)
  } finally {
    $('save-phone').disabled = false
  }
})
$('test-form').addEventListener('submit', async event => {
  event.preventDefault()
  if (!signedIn || sending || state !== 'connected') return
  const phone = phoneNumber()
  if (!phone) return
  const text = $('message').value.trim()
  if (!text) {
    feedback('send-feedback', 'Escreva a mensagem de teste antes de enviar.', 'error')
    $('message').focus()
    return
  }
  const epoch = generation
  if (!lastDraft || lastDraft.phone !== phone || lastDraft.text !== text) {
    lastDraft = { phone, text, operationId: crypto.randomUUID() }
  }
  sending = true
  controls()
  feedback('send-feedback', 'Enviando mensagem…')
  try {
    const result = await api('test', 'POST', lastDraft)
    if (epoch !== generation) return
    feedback('send-feedback', (result.externalId ? 'Envio confirmado pelo gateway para +' : 'Envio solicitado para +') + phone + '.', 'ok')
    $('message').value = ''
    lastDraft = null
  } catch (error) {
    handlePrivateError(error, 'send-feedback', epoch)
    if (epoch === generation) void refreshStatus()
  } finally {
    sending = false
    if (epoch === generation) controls()
  }
})
document.addEventListener('visibilitychange', () => {
  clearTimeout(timer)
  clearTimeout(dashboard.timer)
  if (!document.hidden && signedIn) {
    if (dashboard.section === 'device') void refreshStatus()
    else void readDashboard()
  }
})

const stages = { bot: 'Bot', queue: 'Fila', human: 'Em atendimento humano', nps: 'Pesquisa NPS', closed: 'Encerrados' }
const values = {
  EM_IA: 'Em conversa com a IA', AGUARDANDO_ATENDENTE: 'Aguardando atendente', EM_ATENDIMENTO: 'Em atendimento', ENCERRADA: 'Encerrada',
  AGUARDANDO_ENVIO: 'Aguardando envio', AGUARDANDO_NOTA: 'Aguardando nota', AGUARDANDO_COMENTARIO: 'Aguardando comentário',
  CONCLUIDA: 'Concluída', EXPIRADA: 'Expirada', DISPENSADA: 'Dispensada', FALHA_ENVIO: 'Falha no envio',
  RECEBIDA: 'Recebida', PENDENTE: 'Aguardando envio', ENVIADA: 'Enviada ao gateway', CANCELADA: 'Cancelada', FALHA: 'Falha no envio',
  IA: 'IA', NPS: 'Resposta à pesquisa', SISTEMA: 'Sistema', CLIENTE: 'Cliente', ATENDENTE: 'Atendente', ADMINISTRADOR: 'Administrador',
  RESPOSTA_IA: 'Resposta da IA', BOAS_VINDAS: 'Boas-vindas', NPS_NOTA: 'Pedido de nota', NPS_ESCALA: 'Orientação de nota',
  NPS_COMENTARIO: 'Pedido de comentário', NPS_OBRIGADO: 'Agradecimento', TRANSFERENCIA: 'Transferência',
  INATIVIDADE: 'Inatividade', MEDIA: 'Média', CRITICA: 'Crítica', FILA_SUPORTE_N1: 'Suporte N1', FILA_SUPORTE_N2: 'Suporte N2',
  FILA_TECNICA: 'Técnica', FILA_FINANCEIRO: 'Financeiro', FILA_COMERCIAL: 'Comercial', FILA_RETENCAO: 'Retenção',
  ATENDIMENTO_HUMANO_IMEDIATO: 'Atendimento humano imediato', FALTA_DE_INTERNET: 'Falta de internet', LENTIDAO_DE_INTERNET: 'Lentidão de internet',
  PROBLEMA_DE_WIFI: 'Problema de Wi-Fi', SEGUNDA_VIA_FATURA: 'Segunda via de fatura', CONTESTACAO_DE_COBRANCA: 'Contestação de cobrança',
  ALTERACAO_DE_PLANO: 'Alteração de plano', CANCELAMENTO_DE_SERVICO: 'Cancelamento de serviço', MUDANCA_DE_ENDERECO: 'Mudança de endereço',
  AGENDAMENTO_TECNICO: 'Agendamento técnico', INFORMACOES_CONTRATUAIS: 'Informações contratuais', AUTOSERVICO: 'Autosserviço',
}
const dates = new Intl.DateTimeFormat('pt-BR', { dateStyle:'short', timeStyle:'short' })
const confidence = new Intl.NumberFormat('pt-BR', { style:'percent', maximumFractionDigits:1 })
const pageSize = 25

function element(tag, className, value) {
  const el = document.createElement(tag)
  if (className) el.className = className
  if (value != null) el.textContent = value
  return el
}
function label(value) {
  if (value == null || value === '') return '—'
  if (Object.hasOwn(values, value)) return values[value]
  if (typeof value !== 'string' || !/^[A-Z0-9_]+$/.test(value)) return String(value)
  return value[0] + value.slice(1).toLowerCase().replaceAll('_', ' ')
}
function formatDate(value) {
  if (value == null) return '—'
  const date = new Date(value)
  return Number.isFinite(date.getTime()) ? dates.format(date) : '—'
}
function stageLabel(stage) {
  return Object.hasOwn(stages, stage) ? stages[stage] : '—'
}
function fields(id, entries) {
  $(id).replaceChildren(...entries.map(([name, value]) => {
    const item = element('div')
    item.append(element('dt', '', name), element('dd', '', value ?? '—'))
    return item
  }))
}

function resetProtocol() {
  dismissCloseDialog()
  dashboard.closeable = null
  $('close-chat').hidden = true
  $('close-survey').hidden = true
  feedback('close-feedback')
  dashboard.before = null
  dashboard.messages.clear()
  dashboard.detailSignature = ''
  dashboard.messageSignature = ''
  for (const id of ['protocol-id','operation-fields','triage-fields','survey-fields','protocol-messages']) $(id).replaceChildren()
  $('protocol-data').hidden = true
  $('older-messages').hidden = true
  feedback('detail-feedback')
}
function resetDashboard() {
  dashboard.sequence++
  clearTimeout(dashboard.timer)
  dashboard.section = ''
  dashboard.stage = 'all'
  dashboard.offset = 0
  dashboard.selected = null
  dashboard.listSignature = ''
  dashboard.closing.clear()
  resetProtocol()
  $('conversation-list').replaceChildren()
  $('list-page').textContent = ''
  $('pagination').hidden = true
  $('filter-all').hidden = true
  $('filter-active').textContent = 'Ativos'
  $('filter-active').setAttribute('aria-pressed','false')
  $('list-heading').textContent = 'Todas as conversas'
  feedback('list-feedback')
  for (const btn of $('stage-filters').children) {
    btn.lastElementChild.textContent = '—'
    btn.setAttribute('aria-pressed', 'false')
  }
}
function selectSection() {
  if (!signedIn) return
  const sections = { '#conversas':'conversations','#nps':'nps','#aparelho':'device','#configuracoes':'config' }
  const next = sections[window.location.hash] || 'monitor'
  if (dashboard.section === next) return
  dismissCloseDialog()
  dashboard.closeable = null
  $('close-chat').hidden = true
  $('close-survey').hidden = true
  dashboard.section = next
  dashboard.sequence++
  statusRequest++
  clearTimeout(timer)
  clearTimeout(dashboard.timer)
  for (const name of ['monitor','conversations','nps','device','config']) {
    $(name + '-view').hidden = name !== next
    if (name === next) $('nav-' + name).setAttribute('aria-current', 'page')
    else $('nav-' + name).removeAttribute('aria-current')
  }
  operations.activate(next)
  if (next === 'nps') npsView.activate()
  else npsView.clear()
  if (next === 'config') attendantView.activate()
  else attendantView.clear()
  if (next === 'device') {
    void refreshStatus()
  } else if (next === 'conversations') {
    $('overview').hidden = Boolean(dashboard.selected)
    $('protocol').hidden = !dashboard.selected
    void readDashboard()
  }
}
window.addEventListener('hashchange', selectSection)

function stageFilter(stage) {
  dashboard.stage = stage
  changePage(0)
}
for (const [stage, title] of Object.entries(stages)) {
  const btn = element('button','stage-filter')
  btn.type = 'button'
  btn.dataset.stage = stage
  btn.setAttribute('aria-pressed', 'false')
  btn.append(element('span','', title), element('strong','','—'))
  btn.addEventListener('click', () => stageFilter(stage))
  $('stage-filters').append(btn)
}
function changePage(offset) {
  dashboard.offset = offset
  dashboard.listSignature = ''
  $('conversation-list').replaceChildren()
  $('list-page').textContent = ''
  $('pagination').hidden = true
  $('list-heading').textContent = dashboard.stage === 'all' ? 'Todas as conversas' : dashboard.stage === 'active' ? 'Conversas ativas' : 'Conversas · ' + stageLabel(dashboard.stage)
  $('filter-active').setAttribute('aria-pressed',String(dashboard.stage === 'active'))
  $('filter-all').hidden = dashboard.stage === 'all'
  for (const button of $('stage-filters').children) button.setAttribute('aria-pressed', String(dashboard.stage === button.dataset.stage))
  void readDashboard()
}
function openProtocol(id) {
  resetProtocol()
  dashboard.selected = id
  $('protocol-id').textContent = id
  $('overview').hidden = true
  $('protocol').hidden = false
  $('protocol-heading').focus()
  void readDashboard()
}
function returnToList() {
  const id = dashboard.selected
  resetProtocol()
  dashboard.selected = null
  $('protocol').hidden = true
  $('overview').hidden = false
  const row = Array.from($('conversation-list').querySelectorAll('button')).find(button => button.dataset.id === id)
  const focusTarget = row || $('refresh-list')
  focusTarget.focus()
  void readDashboard()
}
$('filter-active').addEventListener('click', () => stageFilter('active'))
$('filter-all').addEventListener('click', () => stageFilter('all'))
$('previous-page').addEventListener('click', () => changePage(Math.max(0, dashboard.offset - pageSize)))
$('next-page').addEventListener('click', () => changePage(dashboard.offset + pageSize))
$('return-list').addEventListener('click', returnToList)
$('refresh-list').addEventListener('click', () => void readDashboard())
$('refresh-detail').addEventListener('click', () => void readDashboard())
$('older-messages').addEventListener('click', () => void readDashboard(true))

function dismissCloseDialog() {
  const dialog = $('close-dialog')
  if (dialog.open) dialog.close()
  delete dialog.dataset.action
  $('close-id').textContent = ''
}
function syncCloseAction(conversation) {
  let action = null
  if (conversation && conversation.id === dashboard.selected) {
    if (conversation.status !== 'ENCERRADA' && ['bot','queue','human'].includes(conversation.stage)) action = 'chat'
    if (conversation.status === 'ENCERRADA' && conversation.stage === 'nps') action = 'survey'
  }
  dashboard.closeable = action
  $('close-chat').hidden = action !== 'chat'
  $('close-survey').hidden = action !== 'survey'
  $('close-chat').disabled = $('close-survey').disabled = dashboard.closing.has(dashboard.selected)
  if ($('close-dialog').open && $('close-dialog').dataset.action !== action) {
    dismissCloseDialog()
    feedback('close-feedback','O estado do protocolo mudou. Consulte as ações disponíveis.')
    $('close-feedback').focus()
  }
}
function confirmClose(action) {
  const id = dashboard.selected
  if (!signedIn || dashboard.section !== 'conversations' || !id || dashboard.closeable !== action || dashboard.closing.has(id)) return
  $('close-id').textContent = id
  $('close-dialog').dataset.action = action
  $('close-title').textContent = action === 'survey' ? 'Encerrar esta pesquisa?' : 'Encerrar este chat?'
  $('close-consequence').textContent = action === 'survey'
    ? 'A pesquisa NPS será encerrada em silêncio. A nota já recebida será preservada.'
    : 'O atendimento será encerrado e a pesquisa NPS será encaminhada ao cliente pelo WhatsApp.'
  $('close-dialog').showModal()
}
$('close-chat').addEventListener('click', () => confirmClose('chat'))
$('close-survey').addEventListener('click', () => confirmClose('survey'))
$('cancel-close').addEventListener('click',dismissCloseDialog)
$('confirm-close').addEventListener('click', async () => {
  const id = $('close-id').textContent
  const action = $('close-dialog').dataset.action
  if (!signedIn || dashboard.section !== 'conversations' || !$('close-dialog').open
      || !id || !action || dashboard.closeable !== action || dashboard.selected !== id || dashboard.closing.has(id)) return
  const survey = action === 'survey'
  const epoch = generation
  dashboard.closing.set(id, epoch)
  dismissCloseDialog()
  $('close-chat').disabled = $('close-survey').disabled = true
  feedback('close-feedback',survey ? 'Encerrando a pesquisa…' : 'Encerrando o protocolo…')
  let message, tone
  try {
    await api('conversations/' + encodeURIComponent(id) + (survey ? '/survey/close' : '/close'),'POST')
    message = survey ? 'Pesquisa NPS encerrada.' : 'Protocolo encerrado. Consulte o estado da pesquisa NPS no detalhe.'
    tone = 'ok'
  } catch (error) {
    if (epoch !== generation) return
    if (error.status === 401) return loginView('A sessão expirou. Entre novamente.')
    message = error.status === 404 ? 'Protocolo não encontrado.' : 'Não foi possível confirmar o encerramento. Confira o estado atualizado antes de tentar novamente.'
    if (survey && error.status === 409) message = 'Este protocolo não tem uma pesquisa para encerrar.'
    tone = 'error'
  } finally {
    if (dashboard.closing.get(id) === epoch) dashboard.closing.delete(id)
  }
  if (epoch !== generation) return
  dashboard.listSignature = ''
  const visible = dashboard.section === 'conversations' && dashboard.selected === id
  if (visible) {
    syncCloseAction(null)
    feedback('close-feedback',message,tone)
    $('close-feedback').focus({preventScroll:true})
  } else feedback('admin-feedback',id + ' · ' + message,tone)
  if (dashboard.section === 'conversations') {
    if (dashboard.selected) $('conversation-list').replaceChildren()
    await readDashboard()
  } else if (dashboard.section === 'monitor') operations.activate('monitor')
})

function conversationRow(conversation) {
  const li = element('li')
  const button = element('button','conversation-row')
  button.type = 'button'
  button.dataset.id = conversation.id
  const person = element('span', 'row-person')
  person.append(element('strong','',conversation.contactId || 'Contato'), element('small','','Protocolo ' + conversation.id))
  const stage = element('span', 'stage-pill', stageLabel(conversation.stage))
  stage.dataset.stage = conversation.stage
  const meta = [conversation.queue && label(conversation.queue), conversation.agentId,
    conversation.stage === 'nps' && conversation.surveyState && label(conversation.surveyState),
    formatDate(conversation.updatedAt)].filter(Boolean).join(' · ')
  const arrow = element('span','row-arrow','›')
  arrow.setAttribute('aria-hidden','true')
  button.append(person, stage, element('span','row-meta', meta), arrow)
  button.addEventListener('click', () => openProtocol(conversation.id))
  li.append(button)
  return li
}
function drawList(data) {
  $('filter-active').textContent = 'Ativos (' + (data.counts.bot + data.counts.queue + data.counts.human) + ')'
  for (const button of $('stage-filters').children) button.lastElementChild.textContent = String(data.counts[button.dataset.stage] ?? 0)
  if (data.total <= dashboard.offset && dashboard.offset > 0) {
    changePage(Math.max(0, Math.floor((data.total - 1) / pageSize) * pageSize))
    return
  }
  $('list-page').textContent = data.total
    ? (dashboard.offset + 1) + '–' + (dashboard.offset + data.items.length) + ' de ' + data.total
    : '0 conversas'
  $('pagination').hidden = data.total <= pageSize
  $('previous-page').disabled = dashboard.offset === 0
  $('next-page').disabled = dashboard.offset + data.items.length >= data.total
  const signature = JSON.stringify(data.items)
  if (signature === dashboard.listSignature) return
  dashboard.listSignature = signature
  const focused = document.activeElement?.dataset.id
  $('conversation-list').replaceChildren(...(data.items.length ? data.items.map(conversationRow)
    : [element('li','empty-row',dashboard.stage === 'all' ? 'Nenhuma conversa registrada pelo WhatsApp.' : 'Nenhuma conversa nesta etapa.')]))
  if (focused) {
    const row = Array.from($('conversation-list').querySelectorAll('button')).find(button => button.dataset.id === focused)
    row?.focus({ preventScroll: true })
  }
}
function displayTriage(triage) {
  const hasTriage = triage && Object.keys(triage).length > 0
  $('triage-empty').hidden = Boolean(hasTriage)
  if (!hasTriage) return fields('triage-fields', [])
  const entries = [
    ['Intenção', label(triage.intent)], ['Urgência',label(triage.urgency)], ['Tom',label(triage.sentiment)],
    ['Confiança', typeof triage.confidence === 'number' ? confidence.format(triage.confidence) : '—'],
  ]
  if (triage.summary) entries.push(['Resumo',triage.summary])
  if (triage.nextAction) entries.push(['Próxima ação',triage.nextAction])
  if (typeof triage.requiresHuman === 'boolean') entries.push(['Atendimento humano solicitado',triage.requiresHuman ? 'Sim' : 'Não'])
  const extracted = Object.entries(triage.extractedData || {})
  if (extracted.length) {
    const lines = extracted.map(([key, value]) => key.replaceAll('_',' ') + ' · ' + (typeof value === 'object' ? JSON.stringify(value) : String(value)))
    entries.push(['Dados extraídos', lines.join('\n')])
  }
  fields('triage-fields', entries)
}
function drawConversation(c) {
  syncCloseAction(c)
  const signature = JSON.stringify(c)
  if (signature === dashboard.detailSignature) return
  dashboard.detailSignature = signature
  const operation = [
    ['Contato', c.contactId], ['Etapa', stageLabel(c.stage)], ['Status', label(c.status)],
    ['Fila', c.queue ? label(c.queue) : 'Sem fila'], ['Atendente', c.agentId || 'Sem atribuição'],
    ['Abertura',formatDate(c.createdAt)], ['Atualização',formatDate(c.updatedAt)],
  ]
  if (c.closedAt) operation.push(['Encerramento',formatDate(c.closedAt)])
  if (c.closeReason) operation.push(['Motivo do encerramento',label(c.closeReason)])
  fields('operation-fields', operation)
  displayTriage(c.triage)
  const survey = c.exitSurvey
  $('survey-empty').hidden = Boolean(survey?.state)
  const entries = survey?.state ? [['Estado',label(survey.state)], ['Nota', survey.score != null ? survey.score + ' / 10' : 'Sem nota'], ['Comentário',survey.comment || 'Sem comentário']] : []
  if (survey?.askedAt) entries.push(['Pergunta enviada',formatDate(survey.askedAt)])
  if (survey?.scoredAt) entries.push(['Nota recebida',formatDate(survey.scoredAt)])
  if (survey?.finishedAt) entries.push(['Finalizada em',formatDate(survey.finishedAt)])
  else if (survey?.expiresAt) entries.push(['Prazo de resposta',formatDate(survey.expiresAt)])
  fields('survey-fields', entries)
  $('protocol-data').hidden = false
}
function messageRow(m) {
  const row = element('li')
  row.dataset.customer = String(m.author === 'CLIENTE')
  const heading = element('div','message-heading')
  heading.append(element('strong','',label(m.author)), element('time','',formatDate(m.createdAt)))
  const meta = [label(m.purpose), label(m.delivery)].join(' · ')
  row.append(heading,element('p','message-body',m.text),element('span','message-status',meta))
  return row
}
function drawMessages(data, older) {
  const batch = data.messages
  const known = dashboard.messages
  if (!older) {
    const overlaps = batch.some(m => known.has(m.id))
    // Reabra a paginação se a janela recente avançou além das mensagens carregadas.
    if (!overlaps) known.clear()
    if (known.size === 0 || !batch.length || ![...known.keys()].some(id => id < batch[0].id)) dashboard.before = data.before
  } else dashboard.before = data.before
  for (const m of batch) known.set(m.id, m)
  $('older-messages').hidden = dashboard.before == null
  const rows = Array.from(known.values()).sort((a,b) => a.id - b.id)
  const signature = JSON.stringify(rows)
  if (dashboard.messageSignature === signature) return
  dashboard.messageSignature = signature
  $('protocol-messages').replaceChildren(...(rows.length ? rows.map(messageRow) : [element('li','empty-row','Nenhuma mensagem registrada.')]))
}
async function readDashboard(older = false) {
  if (!signedIn || dashboard.section !== 'conversations' || document.hidden || (older && dashboard.before == null)) return
  clearTimeout(dashboard.timer)
  const seq = ++dashboard.sequence
  const epoch = generation
  const id = dashboard.selected
  const target = id ? 'detail-feedback' : 'list-feedback'
  const query = new URLSearchParams(id ? {limit:40} : { stage:dashboard.stage, offset:dashboard.offset, limit:pageSize })
  if (older) query.set('before', dashboard.before)
  const path = 'conversations' + (id ? '/' + encodeURIComponent(id) : '') + '?' + query
  if (!(id ? dashboard.detailSignature : dashboard.listSignature)) feedback(target,'Carregando…')
  $('older-messages').disabled = true
  try {
    const data = await api(path)
    if (epoch !== generation || seq !== dashboard.sequence) return
    feedback(target)
    if (id) {
      drawConversation(data.conversation)
      drawMessages(data, older)
    } else drawList(data)
  } catch (error) {
    if (epoch !== generation || seq !== dashboard.sequence) return
    if (id) syncCloseAction(null)
    if (error.status === 401) loginView('A sessão expirou. Entre novamente.')
    else feedback(target, error.status === 404 ? 'Protocolo não encontrado.' : 'Não foi possível atualizar as conversas. Tente novamente.', 'error')
  } finally {
    if (signedIn && epoch === generation && seq === dashboard.sequence) {
      $('older-messages').disabled = false
      if (!document.hidden) dashboard.timer = setTimeout(readDashboard, 10000)
    }
  }
}

const operations = setupOperations({
  api, element, fields, feedback, stages, formatDate,
  onExpire: () => loginView('A sessão expirou. Entre novamente.'),
  viewStage: stage => {
    resetProtocol()
    dashboard.selected = null
    stageFilter(stage)
    window.location.hash = 'conversas'
  },
  viewProtocol: id => {
    openProtocol(id)
    window.location.hash = 'conversas'
  },
})
const attendantView = setupAttendant({
  api, element, feedback,
  onExpire: () => loginView('A sessão expirou. Entre novamente.'),
})
const npsView = setupNps({
  api, element, feedback, formatDate, label,
  onExpire: () => loginView('A sessão expirou. Entre novamente.'),
  viewProtocol: id => {
    openProtocol(id)
    window.location.hash = 'conversas'
  },
})

try {
  const session = await api('session')
  if (session.authenticated === true) await enterAdmin()
  else loginView()
} catch (error) {
  loginView(error.status === 401 ? '' : errorMessage(error))
}
