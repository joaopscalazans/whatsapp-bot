# Arquitetura e responsabilidades das camadas — SintonIA — WhatsApp Bot

## 1. Objetivo

Organizar o whatsapp bot do SintonIA utilizando uma arquitetura em camadas, mantendo as responsabilidades separadas e facilitando a manutenção e evolução do projeto.

A arquitetura inicial será composta por três camadas principais:

- Domain
- Application
- Infra

O arquivo `index.ts` será responsável pelo ponto de entrada da aplicação.

A implementação deve ser simples e proporcional ao tamanho atual do projeto, evitando abstrações e complexidade desnecessárias.

---

## 2. Domain

**Responsabilidade:** representar o domínio do sistema e concentrar suas regras de negócio.

Essa camada não deve depender de tecnologias externas, como Baileys, PostgreSQL ou bibliotecas de infraestrutura.

### Responsabilidades
- Definir entidades do sistema.
- Definir enums e tipos relacionados ao domínio.
- Implementar regras e validações de negócio.
- Controlar comportamentos e transições de estado das entidades.

### Exemplos
- `Conversation`: representa uma conversa com um cliente.
- `Message`: representa uma mensagem dentro de uma conversa.
- Status de uma conversa.
- Regras para encerramento de conversas.
- Regras relacionadas ao ciclo de vida de uma conversa.

### Restrições
- Não acessar diretamente o banco de dados.
- Não realizar comunicação com o WhatsApp.
- Não depender de bibliotecas externas de infraestrutura.

---

## 3. Application

**Responsabilidade:** implementar e coordenar os casos de uso do sistema.

Essa camada representa as operações que o sistema precisa executar. Ela utiliza o Domain para aplicar as regras de negócio e define quando os recursos de infraestrutura devem ser utilizados.

### Responsabilidades
- Coordenar os fluxos de execução.
- Implementar os casos de uso.
- Organizar a comunicação entre as camadas.
- Definir interfaces (contratos) necessárias para recursos externos.
- Controlar a sequência de operações de negócio.

### Exemplos de casos de uso
- `StartConversation`: iniciar uma nova conversa.
- `ProcessMessage`: processar uma mensagem recebida.
- `FinishConversation`: encerrar uma conversa.
- `GetConversation`: consultar uma conversa.
- `HandleInactivity`: executar o fluxo de tratamento de inatividade.

### Organização sugerida

Os casos de uso podem ser organizados em arquivos ou serviços dentro da Application.

Exemplo:

```text
Application/
├── UseCases/
│   ├── StartConversation.ts
│   ├── ProcessMessage.ts
│   ├── FinishConversation.ts
│   └── HandleInactivity.ts
│
└── Interfaces/
    ├── IConversationRepository.ts
    ├── IMessageRepository.ts
    └── IFaqRepository.ts
```

A Application não deve conhecer detalhes de implementação do PostgreSQL ou do Baileys.

---

## 4. Infra

**Responsabilidade:** implementar os recursos técnicos necessários para o funcionamento do sistema.

Essa camada concentra as integrações com tecnologias externas e os detalhes de persistência.

### Responsabilidades
- Configurar a conexão com PostgreSQL.
- Implementar os repositórios definidos pela Application.
- Realizar operações de persistência.
- Consultar a FAQ estática por meio de `JsonFaqRepository`, sem alterar o arquivo.
- Gerenciar a conexão e comunicação com o WhatsApp utilizando Baileys.
- Implementar integrações com serviços externos.

### Organização sugerida

```text
Infra/
├── Database/
│   ├── connection.ts
│   └── FAQ.json
│
├── Repositories/
│   ├── ConversationRepository.ts
│   ├── MessageRepository.ts
│   └── JsonFaqRepository.ts
│
└── WhatsApp/
    └── WhatsAppClient.ts
```

A implementação dos repositórios deve respeitar os contratos definidos pela Application.
O `JsonFaqRepository` realiza somente consultas à FAQ, como a busca de faturas pendentes e de informações contratuais por CPF.

---

## 5. index.ts — Ponto de entrada

**Responsabilidade:** inicializar e conectar os componentes da aplicação.

O `index.ts` não representa uma camada de negócio e não deve concentrar regras ou casos de uso.

### Responsabilidades
- Inicializar as configurações.
- Estabelecer a conexão com o banco de dados.
- Inicializar o cliente WhatsApp.
- Configurar as dependências necessárias.
- Conectar os componentes da aplicação.
- Iniciar a execução do sistema.

---

## 6. Comunicação entre as camadas

A comunicação deve respeitar a separação de responsabilidades.

Fluxo simplificado de recebimento de mensagem:

```text
        WhatsApp
           |
           v
      Baileys (Infra)
           |
           v
   Application
    ProcessMessage
           |
           v
        Domain
   Regras de negócio
           |
           v
        Application
           |
           v
      Repository
         (Infra)
           |
           v
       PostgreSQL
```

Exemplo de funcionamento:

1. O Baileys recebe uma mensagem do cliente.
2. A camada de infraestrutura encaminha os dados para o caso de uso `ProcessMessage`.
3. A Application identifica a operação necessária.
4. O Domain aplica as regras de negócio pertinentes.
5. A Application utiliza os repositórios para consultar ou persistir informações.
6. Caso necessário, a Application solicita uma resposta através da integração com o WhatsApp.

---

## 7. Regras arquiteturais

Durante a implementação, seguir estas diretrizes:

1. Manter as responsabilidades de cada camada separadas.
2. Evitar acesso direto ao banco de dados fora da Infra.
3. Evitar regras de negócio dentro dos componentes de infraestrutura.
4. Não colocar toda a lógica do sistema dentro do `index.ts`.
5. A Application deve depender de contratos, não de implementações concretas da Infra.
6. O Domain deve permanecer independente das tecnologias utilizadas.
7. Evitar criar interfaces, classes ou abstrações sem necessidade real.
8. Não criar uma camada adicional de Services apenas para separar nomes: serviços de aplicação podem ficar dentro da própria Application.
9. Manter a implementação simples e evoluir a arquitetura conforme surgirem novas necessidades.

---

## 8. Estrutura inicial esperada

```text
src/
├── Domain/
│   ├── Entities/
│   ├── Enums/
│   └── ...
│
├── Application/
│   ├── UseCases/
│   ├── Interfaces/
│   └── ...
│
├── Infra/
│   ├── Database/
│   ├── Repositories/
│   ├── WhatsApp/
│   └── ...
│
└── index.ts
```

Essa estrutura é uma referência inicial, não uma exigência de que todas as pastas sejam criadas imediatamente.

Criar arquivos e diretórios conforme a implementação exigir.

---

## 9. Orientação final para implementação

Priorizar o funcionamento correto dos fluxos principais do chatbot.

Não antecipar funcionalidades ou padrões arquiteturais que ainda não possuem necessidade prática.

Antes de implementar novos componentes, verificar se a responsabilidade já pertence a alguma das camadas existentes.

O objetivo é construir um backend organizado, compreensível e evolutivo, sem transformar um protótipo em uma arquitetura excessivamente complexa.