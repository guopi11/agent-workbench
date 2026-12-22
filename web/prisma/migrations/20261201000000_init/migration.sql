-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "OptimizerGroup" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "line" TEXT NOT NULL DEFAULT 'putin',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OptimizerGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "User" (
    "id" SERIAL NOT NULL,
    "username" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "nickname" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "permissions" TEXT[],
    "optimizerCode" TEXT,
    "groupId" INTEGER,
    "points" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Drama" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "genre" TEXT NOT NULL,
    "ipName" TEXT,
    "language" TEXT NOT NULL,
    "productLine" TEXT NOT NULL,
    "releaseDate" DATE NOT NULL,
    "episodes" INTEGER NOT NULL DEFAULT 60,
    "synopsis" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Drama_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdDailyReport" (
    "id" BIGSERIAL NOT NULL,
    "statDate" DATE NOT NULL,
    "dramaId" INTEGER NOT NULL,
    "optimizerId" INTEGER NOT NULL,
    "channel" TEXT NOT NULL,
    "country" TEXT NOT NULL,
    "spend" DECIMAL(14,2) NOT NULL,
    "revenue" DECIMAL(14,2) NOT NULL,
    "impressions" INTEGER NOT NULL,
    "clicks" INTEGER NOT NULL,
    "installs" INTEGER NOT NULL,
    "payUsers" INTEGER NOT NULL,

    CONSTRAINT "AdDailyReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Material" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "dramaId" INTEGER NOT NULL,
    "designerId" INTEGER,
    "type" TEXT NOT NULL,
    "durationSec" INTEGER,
    "coverUrl" TEXT,
    "aiAnalysis" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Material_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialDailyReport" (
    "id" BIGSERIAL NOT NULL,
    "statDate" DATE NOT NULL,
    "materialId" INTEGER NOT NULL,
    "spend" DECIMAL(14,2) NOT NULL,
    "revenue" DECIMAL(14,2) NOT NULL,
    "impressions" INTEGER NOT NULL,
    "clicks" INTEGER NOT NULL,
    "installs" INTEGER NOT NULL,

    CONSTRAINT "MaterialDailyReport_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "HighlightPoint" (
    "id" SERIAL NOT NULL,
    "dramaId" INTEGER NOT NULL,
    "episode" INTEGER NOT NULL,
    "startSec" INTEGER NOT NULL,
    "endSec" INTEGER NOT NULL,
    "score" INTEGER NOT NULL,
    "summary" TEXT NOT NULL,

    CONSTRAINT "HighlightPoint_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "KnowledgeDoc" (
    "id" SERIAL NOT NULL,
    "title" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "keywords" TEXT[],
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "KnowledgeDoc_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiConversation" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "deletedAt" TIMESTAMP(3),

    CONSTRAINT "AiConversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiMessage" (
    "id" SERIAL NOT NULL,
    "conversationId" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "reasoning" TEXT,
    "imageUrls" TEXT[],
    "toolTrace" JSONB,
    "querySpecs" JSONB,
    "dataCards" JSONB,
    "followUps" JSONB,
    "status" TEXT NOT NULL DEFAULT 'success',
    "tokenUsage" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiFeedback" (
    "id" SERIAL NOT NULL,
    "messageId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "helpful" INTEGER,
    "reason" TEXT,
    "cardId" TEXT NOT NULL DEFAULT '',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiFeedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiTrackEvent" (
    "id" BIGSERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "event" TEXT NOT NULL,
    "props" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiTrackEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiRunAudit" (
    "id" BIGSERIAL NOT NULL,
    "runId" TEXT NOT NULL,
    "conversationId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "clientRequestId" TEXT,
    "model" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "steps" INTEGER NOT NULL,
    "toolCalls" INTEGER NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "tokenUsage" JSONB,
    "groundingIssues" JSONB,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiRunAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RecreateProject" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "dramaId" INTEGER,
    "description" TEXT,
    "canvas" JSONB NOT NULL,
    "canvasVersion" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "RecreateProject_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CanvasChange" (
    "id" BIGSERIAL NOT NULL,
    "projectId" INTEGER NOT NULL,
    "fromVersion" INTEGER NOT NULL,
    "toVersion" INTEGER NOT NULL,
    "opType" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CanvasChange_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonalAsset" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "cover" TEXT,
    "durationSec" INTEGER,
    "source" TEXT NOT NULL DEFAULT 'upload',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PersonalAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PersonAsset" (
    "id" SERIAL NOT NULL,
    "actorCode" TEXT NOT NULL,
    "roleName" TEXT NOT NULL,
    "dramaId" INTEGER NOT NULL,
    "images" JSONB NOT NULL,

    CONSTRAINT "PersonAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerateModel" (
    "code" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "pointsPerUnit" INTEGER NOT NULL,
    "maxCount" INTEGER NOT NULL,
    "ratios" TEXT[],
    "resolutions" TEXT[],
    "durations" INTEGER[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "GenerateModel_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "GenerateTask" (
    "id" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "projectId" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "params" JSONB NOT NULL,
    "source" INTEGER NOT NULL DEFAULT 1,
    "purpose" TEXT,
    "materialNodeId" TEXT,
    "draftNodeId" TEXT,
    "pointsFrozen" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GenerateTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GenerateResult" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "nodeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "url" TEXT,
    "cover" TEXT,
    "failReason" TEXT,
    "assetId" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "placed" BOOLEAN NOT NULL DEFAULT false,
    "startedAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "GenerateResult_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PointsLedger" (
    "id" BIGSERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "change" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "taskId" TEXT,
    "balanceAfter" INTEGER NOT NULL,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PointsLedger_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantSkill" (
    "slug" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "icon" TEXT,
    "instruction" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "AssistantSkill_pkey" PRIMARY KEY ("slug")
);

-- CreateTable
CREATE TABLE "AssistantThread" (
    "id" TEXT NOT NULL,
    "projectId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "title" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "taskPlan" JSONB,
    "lastMessageAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantThread_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantMessage" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "seq" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "blocks" JSONB NOT NULL DEFAULT '[]',
    "mentions" JSONB NOT NULL DEFAULT '[]',
    "skill" JSONB,
    "status" TEXT NOT NULL DEFAULT 'complete',
    "runId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantMessage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantRun" (
    "id" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "userId" INTEGER NOT NULL,
    "clientMessageId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'queued',
    "parentRunId" TEXT,
    "rootRunId" TEXT,
    "cancelRequested" BOOLEAN NOT NULL DEFAULT false,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,
    "error" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "AssistantRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AssistantInteraction" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "threadId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "draft" JSONB,
    "currentIndex" INTEGER NOT NULL DEFAULT 0,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "results" JSONB,
    "resumeRunId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AssistantInteraction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "OptimizerGroup_name_key" ON "OptimizerGroup"("name");

-- CreateIndex
CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

-- CreateIndex
CREATE UNIQUE INDEX "User_optimizerCode_key" ON "User"("optimizerCode");

-- CreateIndex
CREATE UNIQUE INDEX "Drama_code_key" ON "Drama"("code");

-- CreateIndex
CREATE INDEX "AdDailyReport_statDate_idx" ON "AdDailyReport"("statDate");

-- CreateIndex
CREATE INDEX "AdDailyReport_dramaId_statDate_idx" ON "AdDailyReport"("dramaId", "statDate");

-- CreateIndex
CREATE INDEX "AdDailyReport_optimizerId_statDate_idx" ON "AdDailyReport"("optimizerId", "statDate");

-- CreateIndex
CREATE UNIQUE INDEX "Material_code_key" ON "Material"("code");

-- CreateIndex
CREATE INDEX "MaterialDailyReport_materialId_statDate_idx" ON "MaterialDailyReport"("materialId", "statDate");

-- CreateIndex
CREATE INDEX "AiConversation_userId_updatedAt_idx" ON "AiConversation"("userId", "updatedAt");

-- CreateIndex
CREATE INDEX "AiMessage_conversationId_id_idx" ON "AiMessage"("conversationId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "AiFeedback_messageId_userId_cardId_key" ON "AiFeedback"("messageId", "userId", "cardId");

-- CreateIndex
CREATE INDEX "AiTrackEvent_event_createdAt_idx" ON "AiTrackEvent"("event", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "AiRunAudit_runId_key" ON "AiRunAudit"("runId");

-- CreateIndex
CREATE INDEX "CanvasChange_projectId_toVersion_idx" ON "CanvasChange"("projectId", "toVersion");

-- CreateIndex
CREATE UNIQUE INDEX "PersonAsset_actorCode_key" ON "PersonAsset"("actorCode");

-- CreateIndex
CREATE UNIQUE INDEX "GenerateResult_nodeId_key" ON "GenerateResult"("nodeId");

-- CreateIndex
CREATE INDEX "GenerateResult_status_idx" ON "GenerateResult"("status");

-- CreateIndex
CREATE INDEX "PointsLedger_userId_createdAt_idx" ON "PointsLedger"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "AssistantThread_projectId_userId_status_idx" ON "AssistantThread"("projectId", "userId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantMessage_threadId_seq_key" ON "AssistantMessage"("threadId", "seq");

-- CreateIndex
CREATE UNIQUE INDEX "AssistantRun_threadId_clientMessageId_key" ON "AssistantRun"("threadId", "clientMessageId");

-- AddForeignKey
ALTER TABLE "User" ADD CONSTRAINT "User_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "OptimizerGroup"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdDailyReport" ADD CONSTRAINT "AdDailyReport_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AdDailyReport" ADD CONSTRAINT "AdDailyReport_optimizerId_fkey" FOREIGN KEY ("optimizerId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Material" ADD CONSTRAINT "Material_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Material" ADD CONSTRAINT "Material_designerId_fkey" FOREIGN KEY ("designerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialDailyReport" ADD CONSTRAINT "MaterialDailyReport_materialId_fkey" FOREIGN KEY ("materialId") REFERENCES "Material"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "HighlightPoint" ADD CONSTRAINT "HighlightPoint_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiConversation" ADD CONSTRAINT "AiConversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiMessage" ADD CONSTRAINT "AiMessage_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "AiConversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiFeedback" ADD CONSTRAINT "AiFeedback_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "AiMessage"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecreateProject" ADD CONSTRAINT "RecreateProject_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "RecreateProject" ADD CONSTRAINT "RecreateProject_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CanvasChange" ADD CONSTRAINT "CanvasChange_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "RecreateProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonalAsset" ADD CONSTRAINT "PersonalAsset_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PersonAsset" ADD CONSTRAINT "PersonAsset_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerateTask" ADD CONSTRAINT "GenerateTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerateTask" ADD CONSTRAINT "GenerateTask_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "RecreateProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GenerateResult" ADD CONSTRAINT "GenerateResult_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "GenerateTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PointsLedger" ADD CONSTRAINT "PointsLedger_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantThread" ADD CONSTRAINT "AssistantThread_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "RecreateProject"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantThread" ADD CONSTRAINT "AssistantThread_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantMessage" ADD CONSTRAINT "AssistantMessage_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "AssistantThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantRun" ADD CONSTRAINT "AssistantRun_threadId_fkey" FOREIGN KEY ("threadId") REFERENCES "AssistantThread"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AssistantInteraction" ADD CONSTRAINT "AssistantInteraction_runId_fkey" FOREIGN KEY ("runId") REFERENCES "AssistantRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

