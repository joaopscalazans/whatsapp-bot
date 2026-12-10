-- CreateEnum
CREATE TYPE "ConversationStatus" AS ENUM ('STARTED', 'IN_PROGRESS', 'REDIRECTED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "MessageSender" AS ENUM ('CLIENT', 'CHATBOT', 'ATTENDANT');

-- CreateEnum
CREATE TYPE "MessageType" AS ENUM ('TEXT', 'IMAGE', 'AUDIO', 'OTHER');

-- CreateTable
CREATE TABLE "Conversation" (
    "id" UUID NOT NULL,
    "protocol" TEXT NOT NULL,
    "contactId" TEXT NOT NULL,
    "status" "ConversationStatus" NOT NULL,
    "startedAt" TIMESTAMPTZ(3) NOT NULL,
    "lastInteractionAt" TIMESTAMPTZ(3) NOT NULL,
    "finishedAt" TIMESTAMPTZ(3),
    "context" JSONB NOT NULL,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" UUID NOT NULL,
    "conversationId" UUID NOT NULL,
    "content" TEXT NOT NULL,
    "sender" "MessageSender" NOT NULL,
    "type" "MessageType" NOT NULL,
    "sentAt" TIMESTAMPTZ(3) NOT NULL,
    "externalId" TEXT,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "Conversation_protocol_key" ON "Conversation"("protocol");

-- CreateIndex
CREATE INDEX "Conversation_contactId_status_idx" ON "Conversation"("contactId", "status");

-- CreateIndex
CREATE INDEX "Conversation_status_lastInteractionAt_idx" ON "Conversation"("status", "lastInteractionAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_sentAt_idx" ON "Message"("conversationId", "sentAt");

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;
