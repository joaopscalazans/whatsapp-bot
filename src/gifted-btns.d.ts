declare module 'gifted-btns' {
    export function sendButtons(
        sock: any,
        jid: string,
        options: {
            title?: string
            text: string
            footer?: string
            image?: any
            aimode?: boolean
            buttons: any[]
        }
    ): Promise<any>
}