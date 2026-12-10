# SintonIA — WhatsApp Bot

Serviço responsável pela comunicação entre os clientes e a plataforma SintonIA por meio do WhatsApp.

O chatbot recebe mensagens, gerencia os atendimentos, mantém o histórico das conversas e oferece uma interface de interação com o cliente por meio de mensagens e botões interativos.

O serviço também é responsável pelo ciclo de vida das conversas, incluindo abertura, acompanhamento, atualização de contexto e encerramento dos atendimentos.

**Status:** Em desenvolvimento.

## 1. Tecnologias

| Tecnologia | Finalidade |
|---|---|
| Node.js | Ambiente de execução |
| TypeScript | Linguagem de desenvolvimento |
| Baileys | Comunicação com o WhatsApp |
| gifted-btns | Envio de mensagens com botões interativos |
| PostgreSQL | Persistência dos dados |

## 2. Responsabilidades

O serviço de WhatsApp possui as seguintes responsabilidades:

- Receber mensagens enviadas pelos clientes.
- Enviar mensagens e respostas pelo WhatsApp.
- Gerenciar conversas e seus respectivos protocolos.
- Armazenar o histórico completo das interações.
- Manter o contexto necessário para continuidade dos atendimentos.
- Controlar o tempo de inatividade das conversas.
- Identificar e processar interações com botões.
- Gerenciar o ciclo de vida dos atendimentos.

## 3. Domínio

O domínio é organizado principalmente em duas estruturas: `Conversation` e `Message`.

### Conversation

Representa um atendimento entre um contato e o chatbot. Funciona como agrupador das interações realizadas durante aquele atendimento.

Atributos:

| Atributo | Descrição |
|---|---|
| Id | Identificador único da conversa |
| Protocol | Protocolo único do atendimento |
| ContactId | Identificador do contato no WhatsApp |
| Status | Estado atual da conversa |
| StartedAt | Data de início |
| LastInteractionAt | Data da última interação |
| FinishedAt | Data de encerramento |
| Context | Contexto atual do atendimento |

**Estados da conversa:**

- `STARTED`: atendimento recém-criado.
- `IN_PROGRESS`: atendimento em execução.
- `REDIRECTED`: atendimento encaminhado para outro fluxo ou responsável.
- `COMPLETED`: atendimento encerrado.

### Context

O contexto representa o estado atual do atendimento e reúne as informações necessárias para que o chatbot consiga continuar a interação sem perder o histórico e o objetivo da conversa.

Não é uma entidade independente, mas uma estrutura pertencente à `Conversation`.

Suas informações podem ter duas origens:

**Informações provenientes da triagem:**
- Summary: resumo da solicitação.
- Intent: intenção identificada.
- Urgency: nível de urgência.
- Sentiment: sentimento identificado.
- ExtractedData: informações extraídas.
- Route: destino do atendimento.
- NextAction: próxima ação recomendada.

**Informações mantidas pelo chatbot:**
- Etapa atual da interação.
- Indicação de que está aguardando uma resposta.
- Controle de envio do aviso de inatividade.
- Informações coletadas durante fluxos de atendimento.
- Estado necessário para continuidade de uma interação.

### Message

Representa uma mensagem individual dentro de uma conversa.

Cada mensagem pertence a uma `Conversation`, permitindo armazenar e recuperar o histórico completo do atendimento.

Atributos:

| Atributo | Descrição |
|---|---|
| Id | Identificador único da mensagem |
| ConversationId | Identificador da conversa relacionada |
| Content | Conteúdo da mensagem |
| Sender | Remetente da mensagem |
| Type | Tipo de conteúdo |
| SentAt | Data de envio |
| ExternalId | Identificador da mensagem no WhatsApp |

**Remetentes possíveis:**
- Cliente.
- Chatbot.
- Atendente.

**Tipos de mensagem:**
- Texto.
- Imagem.
- Áudio.
- Outros formatos suportados pelo WhatsApp.

### Estrutura do domínio

```text
Conversation
  ├── Id
  ├── Protocol
  ├── ContactId
  ├── Status
  ├── StartedAt
  ├── LastInteractionAt
  ├── FinishedAt
  │
  └── Context
      ├── Summary
      ├── Intent
      ├── Urgency
      ├── Sentiment
      ├── ExtractedData
      ├── Route
      └── NextAction


Message
  ├── Id
  ├── ConversationId
  ├── Content
  ├── Sender
  ├── Type
  ├── SentAt
  └── ExternalId
```

## 4. Regras de Negócio

### Gerenciamento de conversas

Cada atendimento possui um ciclo de vida independente.

Uma nova conversa é criada quando um contato inicia um atendimento sem possuir uma conversa ativa.

As interações seguintes são associadas à conversa correspondente, mantendo seu histórico.

### Protocolos

Cada conversa recebe um protocolo único.

A identificação pessoal do cliente não é obrigatória no primeiro contato. Dessa forma, é possível iniciar e acompanhar um atendimento sem exigir previamente informações pessoais.

### Inatividade

Uma conversa pode permanecer inativa por até 10 minutos.

O controle funciona da seguinte maneira:

- **7 minutos:** caso não exista uma nova interação, o cliente recebe um aviso informando que a conversa será encerrada em alguns minutos.
- **10 minutos:** persistindo a inatividade, a conversa é encerrada.

Uma nova interação deve atualizar o horário da última interação e permitir a continuidade do atendimento conforme seu estado.

## 5. Persistência

O PostgreSQL é utilizado para armazenar os dados necessários à continuidade dos atendimentos.

Entre as informações persistidas estão:

- Conversas e seus protocolos.
- Mensagens recebidas e enviadas.
- Histórico completo das interações.
- Contexto atual dos atendimentos.
- Informações necessárias ao controle do ciclo de vida das conversas.

A persistência do histórico permite recuperar o contexto de um atendimento mesmo após reinicializações do serviço.

## 6. Comunicação com o WhatsApp

A comunicação com o WhatsApp é realizada utilizando a biblioteca Baileys.

Ela permite estabelecer a conexão com o WhatsApp e realizar operações como:

- Recebimento de mensagens.
- Envio de mensagens.
- Identificação de remetentes.
- Recebimento de respostas.
- Gerenciamento da conexão.

Para melhorar a experiência de interação, o projeto utiliza `gifted-btns`, uma biblioteca complementar ao Baileys que permite enviar mensagens com botões interativos.

Entre os recursos disponíveis estão:

- Respostas rápidas (`quick_reply`).
- Listas de opções (`single_select`).
- Botões para abertura de URLs.
- Botões para copiar informações.
- Ações de chamada.

## 7. Fluxo Geral

O funcionamento do serviço segue o fluxo geral:

```text
          Cliente
             |
             v
          WhatsApp
             |
             v
           Baileys
             |
             v
      Recebimento da mensagem
             |
             v
      Identificação da conversa
             |
             v
      Atualização do histórico
             |
             v
       Processamento do fluxo
             |
             v
       Envio da resposta
             |
             v
          WhatsApp
```

As mensagens recebidas e enviadas são associadas à conversa correspondente, permitindo manter o histórico e atualizar o estado do atendimento.

## 8. Evolução do Projeto

O serviço está em desenvolvimento e sua arquitetura deverá permitir a evolução das funcionalidades de atendimento.

Entre os pontos de evolução estão:

- Melhor estruturação dos fluxos de atendimento.
- Integração com o backend de triagem.
- Tratamento de diferentes tipos de mensagens.
- Aprimoramento do gerenciamento de contexto.
- Gerenciamento de atendimentos redirecionados.
- Melhorias no controle de inatividade.
- Tratamento de falhas de conexão e reconexão com o WhatsApp.

## 9. Considerações Finais

O SintonIA WhatsApp é responsável pela camada de comunicação e gerenciamento das conversas entre os clientes e a plataforma.

Seu domínio mantém a independência em relação às implementações externas, permitindo que as regras de negócio e o ciclo de vida dos atendimentos sejam evoluídos sem depender diretamente dos contratos de comunicação com outros serviços.

## 10. Desenvolvimento com PostgreSQL e Prisma

O schema tradicional do Prisma em `prisma/schema.prisma` define as tabelas de conversas e mensagens. As migrations ficam versionadas em `prisma/migrations`.

Para executar a aplicação fora dos containers, preencha as variáveis listadas em `.env.example` conforme o seu ambiente e disponibilize-as ao processo; a aplicação não carrega esse arquivo automaticamente. O comando Docker Compose abaixo não depende do `.env.example`, pois define `DATABASE_URL` diretamente para o serviço da aplicação.

Para iniciar a aplicação e o PostgreSQL em containers:

```bash
docker compose up --build
```

O serviço da aplicação aguarda o healthcheck do banco, gera o cliente Prisma, aplica as migrations existentes e inicia `src/index.postgres.ts` em modo watch. Os dados do PostgreSQL e a autenticação do Baileys são mantidos em volumes nomeados. A entrada `src/index.ts` permanece inalterada.

O PostgreSQL do Compose usa autenticação `trust` somente na rede interna de desenvolvimento e não publica sua porta no host. Não reutilize essa configuração em produção.

Para criar uma migration durante o desenvolvimento, com `DATABASE_URL` apontando para um PostgreSQL acessível:

```bash
npm run db:migrate -- --name descricao_da_mudanca
```