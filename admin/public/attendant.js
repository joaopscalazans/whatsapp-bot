// Card "Atendente do app" (aba Configurações): conta única do sintonia-mobile.
// GET/PUT/DELETE /admin/attendant → Java /internal/v1/admin/attendant.
const $ = (id) => document.getElementById(id)
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'

function generatePassword(length = 16) {
    const bytes = crypto.getRandomValues(new Uint8Array(length))
    return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

export function setupAttendant({ api, element, feedback, onExpire }) {
    let active = false,
        revision = 0,
        busy = false
    function show(data) {
        const managed = data.managedBy === 'config'
        const state = $('attendant-state')
        const row = (name, value) => {
            const item = element('div')
            item.append(element('dt', '', name), element('dd', '', value))
            return item
        }
        state.replaceChildren(
            row('Conta atual', data.configured ? data.email : 'Nenhuma conta cadastrada'),
            ...(managed ? [row('Origem', 'Definida pela configuração de implantação')] : []),
        )
        $('attendant-controls').disabled = managed || busy
        $('attendant-remove').hidden = managed || !data.configured
        if (data.configured && !$('attendant-email').value) $('attendant-email').value = data.email
    }
    function clear() {
        active = false
        revision++
        $('attendant-controls').disabled = true
        $('attendant-state').replaceChildren()
        $('attendant-password').value = ''
        feedback('attendant-feedback')
    }
    function failure(error, fallback) {
        if (error.status === 401) return onExpire()
        const messages = {
            400: 'Confira o e-mail e use uma senha de 12 a 256 caracteres.',
            409: 'As contas são definidas pela configuração de implantação.',
        }
        feedback('attendant-feedback', messages[error.status] || fallback, 'error')
    }
    async function load() {
        const current = ++revision
        try {
            const data = await api('attendant')
            if (active && current === revision) show(data)
        } catch (error) {
            if (active && current === revision) failure(error, 'Não foi possível consultar o atendente.')
        }
    }
    async function change(method, body, success) {
        busy = true
        $('attendant-controls').disabled = true
        feedback('attendant-feedback', 'Salvando…')
        try {
            const data = await api('attendant', method, body)
            if (!active) return
            $('attendant-password').value = ''
            if (method === 'DELETE') $('attendant-email').value = ''
            busy = false
            show(data)
            feedback('attendant-feedback', success, 'ok')
        } catch (error) {
            busy = false
            if (!active) return
            $('attendant-controls').disabled = false
            failure(error, 'Não foi possível confirmar a alteração.')
        }
    }
    $('attendant-generate').addEventListener('click', () => {
        $('attendant-password').value = generatePassword()
    })
    $('attendant-form').addEventListener('submit', (event) => {
        event.preventDefault()
        void change(
            'PUT',
            { email: $('attendant-email').value.trim(), password: $('attendant-password').value },
            'Atendente salvo. Use este e-mail e esta senha no app.',
        )
    })
    $('attendant-remove').addEventListener('click', () => {
        if (!confirm('Remover a conta do app? As sessões abertas serão encerradas.')) return
        void change('DELETE', undefined, 'Conta removida.')
    })
    return {
        activate() {
            clear()
            active = true
            void load()
        },
        clear,
    }
}
