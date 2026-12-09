export interface InteractiveButtonOption {
    id: string
    text: string
}

export interface InteractiveButtonsPayload {
    title: string
    text: string
    footer: string
    buttons: InteractiveButtonOption[]
}

export interface IWhatsAppGateway {
    sendText(contactId: string, text: string): Promise<string | undefined>
    sendButtons(
        contactId: string,
        payload: InteractiveButtonsPayload
    ): Promise<string | undefined>
}
