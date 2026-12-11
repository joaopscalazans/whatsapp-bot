# SintonIA — WhatsApp Bot

## Gateway do MVP com IA e NPS

No projeto integrado, o Compose da pasta `projeto-gustavo` usa `Dockerfile.gateway` e inicia `gateway/main.mjs`. O adaptador Baileys recebe mensagens individuais de texto, encaminha as entradas ao Spring e envia as respostas solicitadas pelo backend. O volume `/data` contém o pareamento, as entradas pendentes e os recibos para retentativas. As conversas, a IA, as filas e a pesquisa pertencem aos serviços descritos no [guia de integração](../../backend/README.md).

A [administração do WhatsApp](http://127.0.0.1:4174/) tem duas abas. **Conversas** exibe os cinco estágios do atendimento, a triagem, a pesquisa e o histórico. **Aparelho e testes** exibe o QR de pareamento, salva o destinatário de teste e permite enviar uma mensagem após a conexão. Execute `docker compose exec -T whatsapp-admin cat /data/password` na pasta do Compose integrado para consultar a senha local gerada no primeiro início. O serviço `whatsapp-admin` usa uma credencial interna exclusiva para as rotas do gateway em `/internal/v1/admin`. A senha e o destinatário ficam no volume `wa-admin-data`.


Consulte o QR na aba **Aparelho e testes**. Para acompanhar as mensagens de operação do gateway, rode `docker compose logs -f whatsapp` na pasta do projeto.
