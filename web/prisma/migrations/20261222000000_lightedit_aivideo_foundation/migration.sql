-- 一期地基：媒体存储、轻加工（导出 / 确认入库 / BGM / 字体 / 字幕 / 人声分离 / 正片）、AI 视频编排、前贴库。
-- 由 prisma migrate diff（旧 schema → 新 schema）生成，只新增表和可空列 / 带默认值的列，不改动已有数据。

-- AlterTable
ALTER TABLE "Drama" ADD COLUMN     "hookEpisode" INTEGER;

-- AlterTable
ALTER TABLE "Material" ADD COLUMN     "appIds" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "channel" TEXT,
ADD COLUMN     "createdById" INTEGER,
ADD COLUMN     "deletedAt" TIMESTAMP(3),
ADD COLUMN     "durationMs" INTEGER,
ADD COLUMN     "exportTaskId" INTEGER,
ADD COLUMN     "fileMd5" TEXT,
ADD COLUMN     "height" INTEGER,
ADD COLUMN     "languageCode" TEXT,
ADD COLUMN     "materialTag" TEXT,
ADD COLUMN     "mediaFileId" TEXT,
ADD COLUMN     "productLines" TEXT[] DEFAULT ARRAY[]::TEXT[],
ADD COLUMN     "remark" TEXT,
ADD COLUMN     "sizeBytes" BIGINT,
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'seed',
ADD COLUMN     "videoUrl" TEXT,
ADD COLUMN     "width" INTEGER;

-- CreateTable
CREATE TABLE "MediaFile" (
    "id" TEXT NOT NULL,
    "ownerId" INTEGER,
    "kind" TEXT NOT NULL,
    "mime" TEXT NOT NULL,
    "ext" VARCHAR(10) NOT NULL,
    "sizeBytes" BIGINT NOT NULL,
    "md5" CHAR(32) NOT NULL,
    "durationMs" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "hasAudio" BOOLEAN NOT NULL DEFAULT false,
    "storageKey" TEXT NOT NULL,
    "originalName" TEXT,
    "source" TEXT NOT NULL,
    "meta" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MediaFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "DramaEpisode" (
    "id" SERIAL NOT NULL,
    "dramaId" INTEGER NOT NULL,
    "episodeNum" INTEGER NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "durationMs" INTEGER NOT NULL,
    "coverUrl" TEXT,
    "width" INTEGER,
    "height" INTEGER,
    "mediaFileId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DramaEpisode_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ExportTask" (
    "id" SERIAL NOT NULL,
    "taskNo" VARCHAR(32) NOT NULL,
    "source" VARCHAR(20) NOT NULL DEFAULT 'recreate',
    "recreateProjectId" INTEGER,
    "dramaId" INTEGER,
    "shortPlayCode" VARCHAR(20) NOT NULL,
    "shortPlayName" TEXT,
    "taskTitle" TEXT,
    "segmentCount" INTEGER NOT NULL DEFAULT 1,
    "status" INTEGER NOT NULL DEFAULT 0,
    "request" JSONB NOT NULL,
    "editorState" JSONB,
    "fontStyleJson" TEXT,
    "outputWidth" INTEGER NOT NULL DEFAULT 1080,
    "outputHeight" INTEGER NOT NULL DEFAULT 1920,
    "clientRequestId" VARCHAR(64),
    "attempt" INTEGER NOT NULL DEFAULT 0,
    "progress" INTEGER NOT NULL DEFAULT 0,
    "renderStage" TEXT,
    "workerId" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "renderStartedAt" TIMESTAMP(3),
    "renderFinishedAt" TIMESTAMP(3),
    "resultVideoUrl" TEXT,
    "resultCoverUrl" TEXT,
    "resultMediaId" TEXT,
    "resultMeta" JSONB,
    "errorMessage" TEXT,
    "materialName" TEXT,
    "materialTag" TEXT,
    "productLines" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "languageCode" TEXT,
    "confirmSnapshot" JSONB,
    "confirmedById" INTEGER,
    "exportTime" TIMESTAMP(3),
    "completeTime" TIMESTAMP(3),
    "returnedAt" TIMESTAMP(3),
    "createBy" TEXT,
    "createById" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ExportTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BgmFile" (
    "id" SERIAL NOT NULL,
    "fileHash" VARCHAR(64) NOT NULL,
    "fileUrl" TEXT NOT NULL,
    "fileKey" TEXT,
    "mediaFileId" TEXT,
    "fileSize" BIGINT,
    "durationMs" INTEGER,
    "format" VARCHAR(10) NOT NULL,
    "originalName" TEXT,
    "fingerprint" JSONB,
    "fingerprintStatus" INTEGER NOT NULL DEFAULT 0,
    "originalBgmFileId" INTEGER,
    "waveform" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BgmFile_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BgmPersonalRecord" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "userName" TEXT,
    "bgmFileId" INTEGER NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "category" TEXT,
    "aiName" TEXT,
    "aiTags" VARCHAR(1000),
    "aiNameStatus" INTEGER NOT NULL DEFAULT 0,
    "version" INTEGER NOT NULL DEFAULT 1,
    "replaceReason" TEXT,
    "similarStatus" INTEGER NOT NULL DEFAULT 0,
    "similarSourceId" INTEGER,
    "isSystem" BOOLEAN NOT NULL DEFAULT false,
    "usageCount" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "BgmPersonalRecord_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "BgmFavorite" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "recordId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "BgmFavorite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FontTemplate" (
    "id" SERIAL NOT NULL,
    "templateName" VARCHAR(100) NOT NULL,
    "fontStyleJson" TEXT NOT NULL,
    "createBy" TEXT,
    "createById" INTEGER NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FontTemplate_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FontFavorite" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "fontFile" VARCHAR(128) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "FontFavorite_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubtitleTask" (
    "id" SERIAL NOT NULL,
    "taskNo" VARCHAR(40) NOT NULL,
    "bizType" VARCHAR(32),
    "bizId" VARCHAR(64),
    "shortPlayCode" VARCHAR(64),
    "creatorId" INTEGER NOT NULL,
    "language" VARCHAR(16),
    "itemCount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'processing',
    "finishTime" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubtitleTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SubtitleItem" (
    "id" SERIAL NOT NULL,
    "taskId" INTEGER NOT NULL,
    "itemKey" VARCHAR(64) NOT NULL,
    "seq" INTEGER NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "startMs" INTEGER NOT NULL,
    "endMs" INTEGER NOT NULL,
    "cacheKey" VARCHAR(64),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMP(3),
    "sentences" JSONB,
    "errorMessage" VARCHAR(255),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SubtitleItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SeparationTask" (
    "id" SERIAL NOT NULL,
    "taskId" VARCHAR(40) NOT NULL,
    "creatorId" INTEGER,
    "inputUrl" TEXT NOT NULL,
    "fileType" VARCHAR(16) NOT NULL,
    "startTime" DOUBLE PRECISION,
    "endTime" DOUBLE PRECISION,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "vocalsUrl" TEXT,
    "bgmUrl" TEXT,
    "vocalsMediaId" TEXT,
    "bgmMediaId" TEXT,
    "vocalsWaveform" JSONB,
    "bgmWaveform" JSONB,
    "error" TEXT,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "leaseUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SeparationTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Language" (
    "code" VARCHAR(16) NOT NULL,
    "name" TEXT NOT NULL,
    "nameEn" TEXT,
    "asrCode" VARCHAR(16),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Language_pkey" PRIMARY KEY ("code")
);

-- CreateTable
CREATE TABLE "ProductLine" (
    "appId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "confirmSelectable" BOOLEAN NOT NULL DEFAULT true,
    "nameToken" TEXT,
    "sort" INTEGER NOT NULL DEFAULT 0,
    "enabled" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "ProductLine_pkey" PRIMARY KEY ("appId")
);

-- CreateTable
CREATE TABLE "AiVideoTask" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "capabilityType" VARCHAR(32) NOT NULL,
    "requestId" VARCHAR(64) NOT NULL,
    "requestHash" CHAR(64) NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "stage" VARCHAR(64) NOT NULL DEFAULT 'CREATED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "requestParams" JSONB NOT NULL,
    "resultSummary" JSONB,
    "promptVersion" TEXT,
    "requestModel" TEXT,
    "actualModel" TEXT,
    "nextPollTime" TIMESTAMP(3) NOT NULL,
    "pollCount" INTEGER NOT NULL DEFAULT 0,
    "processingUntil" TIMESTAMP(3),
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "finishTime" TIMESTAMP(3),
    "cancelStatusBefore" TEXT,
    "cancelQuotaConsumed" BOOLEAN,
    "cancelResult" JSONB,
    "quotaRefundStatus" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiVideoTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiVideoTaskItem" (
    "id" SERIAL NOT NULL,
    "taskId" INTEGER NOT NULL,
    "itemType" VARCHAR(32) NOT NULL,
    "itemIndex" INTEGER NOT NULL,
    "status" VARCHAR(32) NOT NULL,
    "contentJson" JSONB,
    "startMs" INTEGER,
    "endMs" INTEGER,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiVideoTaskItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiVideoProviderAttempt" (
    "id" SERIAL NOT NULL,
    "taskId" INTEGER NOT NULL,
    "itemId" INTEGER,
    "provider" VARCHAR(32) NOT NULL,
    "operation" VARCHAR(32) NOT NULL,
    "attemptNo" INTEGER NOT NULL,
    "callMode" VARCHAR(16) NOT NULL,
    "submitIntentKey" TEXT NOT NULL,
    "providerTaskId" TEXT,
    "status" VARCHAR(32) NOT NULL,
    "requestSummary" JSONB,
    "responseSummary" JSONB,
    "providerRequestId" TEXT,
    "usageJson" JSONB,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "submitTime" TIMESTAMP(3),
    "dueAt" TIMESTAMP(3),
    "finishTime" TIMESTAMP(3),
    "providerCancelStatus" TEXT,
    "providerCancelTime" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiVideoProviderAttempt_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiVideoAsset" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "taskId" INTEGER,
    "itemId" INTEGER,
    "direction" VARCHAR(8) NOT NULL,
    "assetRole" VARCHAR(32) NOT NULL,
    "storageType" VARCHAR(8) NOT NULL,
    "url" TEXT NOT NULL,
    "mediaFileId" TEXT,
    "mediaType" VARCHAR(8) NOT NULL,
    "format" VARCHAR(16) NOT NULL,
    "sizeBytes" BIGINT,
    "durationMs" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "sha256" CHAR(64),
    "sourceAssetId" INTEGER,
    "status" VARCHAR(16) NOT NULL DEFAULT 'VERIFIED',
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiVideoAsset_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiVideoVirtualPortrait" (
    "id" SERIAL NOT NULL,
    "userId" INTEGER NOT NULL,
    "sourceAssetId" INTEGER,
    "sourceUrl" TEXT,
    "name" VARCHAR(128),
    "provider" VARCHAR(32) NOT NULL DEFAULT 'MOCK_MEDIA',
    "providerGroupId" TEXT,
    "providerAssetId" TEXT,
    "assetType" VARCHAR(8) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "errorCode" TEXT,
    "errorMessage" TEXT,
    "durationMs" INTEGER,
    "width" INTEGER,
    "height" INTEGER,
    "previewUrl" TEXT NOT NULL,
    "coverUrl" TEXT,
    "nextPollTime" TIMESTAMP(3),
    "pollCount" INTEGER NOT NULL DEFAULT 0,
    "processingUntil" TIMESTAMP(3),
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "AiVideoVirtualPortrait_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AiVideoVirtualPortraitUsage" (
    "id" SERIAL NOT NULL,
    "portraitId" INTEGER NOT NULL,
    "taskId" INTEGER NOT NULL,
    "userId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AiVideoVirtualPortraitUsage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialPreroll" (
    "id" SERIAL NOT NULL,
    "patchCode" TEXT,
    "prerollName" VARCHAR(200) NOT NULL,
    "patchCopy" TEXT,
    "usageLevel" VARCHAR(16),
    "usageNotice" VARCHAR(500),
    "prerollType" INTEGER NOT NULL DEFAULT 1,
    "patchType" INTEGER NOT NULL DEFAULT 1,
    "patchContentType" INTEGER,
    "patchStartMs" INTEGER,
    "patchEndMs" INTEGER,
    "productLine" TEXT,
    "languageCode" TEXT,
    "dramaId" INTEGER,
    "sourceTaskId" INTEGER,
    "videoUrl" TEXT NOT NULL,
    "mediaFileId" TEXT,
    "coverUrl" TEXT,
    "videoDuration" DOUBLE PRECISION,
    "videoSize" BIGINT,
    "fileMd5" VARCHAR(64) NOT NULL,
    "useCount" INTEGER NOT NULL DEFAULT 0,
    "uploadBy" TEXT,
    "uploadById" INTEGER NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaterialPreroll_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PatchTag" (
    "id" SERIAL NOT NULL,
    "tagName" VARCHAR(7) NOT NULL,
    "createdById" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PatchTag_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialPrerollTag" (
    "prerollId" INTEGER NOT NULL,
    "tagId" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaterialPrerollTag_pkey" PRIMARY KEY ("prerollId","tagId")
);

-- CreateTable
CREATE TABLE "MaterialPrerollAiVideoGroup" (
    "id" SERIAL NOT NULL,
    "prerollId" INTEGER NOT NULL,
    "groupName" VARCHAR(200) NOT NULL,
    "aiPrompt" TEXT,
    "uploadBy" TEXT,
    "uploadById" INTEGER NOT NULL,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "MaterialPrerollAiVideoGroup_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MaterialPrerollAiVideo" (
    "id" SERIAL NOT NULL,
    "groupId" INTEGER NOT NULL,
    "prerollId" INTEGER NOT NULL,
    "videoUrl" TEXT NOT NULL,
    "mediaFileId" TEXT,
    "firstFrameUrl" TEXT,
    "videoDuration" DOUBLE PRECISION,
    "videoSize" BIGINT,
    "fileMd5" VARCHAR(64),
    "sort" INTEGER NOT NULL DEFAULT 0,
    "deletedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MaterialPrerollAiVideo_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MediaFile_storageKey_idx" ON "MediaFile"("storageKey");

-- CreateIndex
CREATE INDEX "MediaFile_md5_idx" ON "MediaFile"("md5");

-- CreateIndex
CREATE INDEX "MediaFile_ownerId_createdAt_idx" ON "MediaFile"("ownerId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "DramaEpisode_dramaId_episodeNum_key" ON "DramaEpisode"("dramaId", "episodeNum");

-- CreateIndex
CREATE UNIQUE INDEX "ExportTask_taskNo_key" ON "ExportTask"("taskNo");

-- CreateIndex
CREATE INDEX "ExportTask_source_status_createdAt_idx" ON "ExportTask"("source", "status", "createdAt");

-- CreateIndex
CREATE INDEX "ExportTask_createById_createdAt_idx" ON "ExportTask"("createById", "createdAt");

-- CreateIndex
CREATE INDEX "ExportTask_recreateProjectId_idx" ON "ExportTask"("recreateProjectId");

-- CreateIndex
CREATE INDEX "ExportTask_status_leaseUntil_idx" ON "ExportTask"("status", "leaseUntil");

-- CreateIndex
CREATE INDEX "ExportTask_materialName_idx" ON "ExportTask"("materialName");

-- CreateIndex
CREATE UNIQUE INDEX "ExportTask_createById_clientRequestId_key" ON "ExportTask"("createById", "clientRequestId");

-- CreateIndex
CREATE UNIQUE INDEX "BgmFile_fileHash_key" ON "BgmFile"("fileHash");

-- CreateIndex
CREATE INDEX "BgmPersonalRecord_userId_idx" ON "BgmPersonalRecord"("userId");

-- CreateIndex
CREATE INDEX "BgmPersonalRecord_bgmFileId_idx" ON "BgmPersonalRecord"("bgmFileId");

-- CreateIndex
CREATE INDEX "BgmPersonalRecord_userId_bgmFileId_deletedAt_idx" ON "BgmPersonalRecord"("userId", "bgmFileId", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "BgmFavorite_userId_recordId_key" ON "BgmFavorite"("userId", "recordId");

-- CreateIndex
CREATE INDEX "FontTemplate_createById_deletedAt_idx" ON "FontTemplate"("createById", "deletedAt");

-- CreateIndex
CREATE UNIQUE INDEX "FontFavorite_userId_fontFile_key" ON "FontFavorite"("userId", "fontFile");

-- CreateIndex
CREATE UNIQUE INDEX "SubtitleTask_taskNo_key" ON "SubtitleTask"("taskNo");

-- CreateIndex
CREATE INDEX "SubtitleTask_creatorId_createdAt_idx" ON "SubtitleTask"("creatorId", "createdAt");

-- CreateIndex
CREATE INDEX "SubtitleItem_status_updatedAt_idx" ON "SubtitleItem"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "SubtitleItem_cacheKey_idx" ON "SubtitleItem"("cacheKey");

-- CreateIndex
CREATE UNIQUE INDEX "SubtitleItem_taskId_itemKey_key" ON "SubtitleItem"("taskId", "itemKey");

-- CreateIndex
CREATE UNIQUE INDEX "SeparationTask_taskId_key" ON "SeparationTask"("taskId");

-- CreateIndex
CREATE INDEX "SeparationTask_status_updatedAt_idx" ON "SeparationTask"("status", "updatedAt");

-- CreateIndex
CREATE UNIQUE INDEX "ProductLine_code_key" ON "ProductLine"("code");

-- CreateIndex
CREATE INDEX "AiVideoTask_userId_createdAt_id_idx" ON "AiVideoTask"("userId", "createdAt", "id");

-- CreateIndex
CREATE INDEX "AiVideoTask_status_nextPollTime_idx" ON "AiVideoTask"("status", "nextPollTime");

-- CreateIndex
CREATE UNIQUE INDEX "AiVideoTask_userId_capabilityType_requestId_key" ON "AiVideoTask"("userId", "capabilityType", "requestId");

-- CreateIndex
CREATE UNIQUE INDEX "AiVideoTaskItem_taskId_itemType_itemIndex_key" ON "AiVideoTaskItem"("taskId", "itemType", "itemIndex");

-- CreateIndex
CREATE UNIQUE INDEX "AiVideoProviderAttempt_submitIntentKey_key" ON "AiVideoProviderAttempt"("submitIntentKey");

-- CreateIndex
CREATE INDEX "AiVideoProviderAttempt_taskId_itemId_idx" ON "AiVideoProviderAttempt"("taskId", "itemId");

-- CreateIndex
CREATE INDEX "AiVideoProviderAttempt_status_dueAt_idx" ON "AiVideoProviderAttempt"("status", "dueAt");

-- CreateIndex
CREATE INDEX "AiVideoAsset_userId_taskId_idx" ON "AiVideoAsset"("userId", "taskId");

-- CreateIndex
CREATE INDEX "AiVideoAsset_taskId_itemId_idx" ON "AiVideoAsset"("taskId", "itemId");

-- CreateIndex
CREATE INDEX "AiVideoVirtualPortrait_userId_status_createdAt_idx" ON "AiVideoVirtualPortrait"("userId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "AiVideoVirtualPortraitUsage_taskId_idx" ON "AiVideoVirtualPortraitUsage"("taskId");

-- CreateIndex
CREATE UNIQUE INDEX "AiVideoVirtualPortraitUsage_portraitId_taskId_key" ON "AiVideoVirtualPortraitUsage"("portraitId", "taskId");

-- CreateIndex
CREATE UNIQUE INDEX "MaterialPreroll_patchCode_key" ON "MaterialPreroll"("patchCode");

-- CreateIndex
CREATE INDEX "MaterialPreroll_fileMd5_patchType_productLine_idx" ON "MaterialPreroll"("fileMd5", "patchType", "productLine");

-- CreateIndex
CREATE INDEX "MaterialPreroll_dramaId_idx" ON "MaterialPreroll"("dramaId");

-- CreateIndex
CREATE INDEX "MaterialPreroll_uploadById_createdAt_idx" ON "MaterialPreroll"("uploadById", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PatchTag_tagName_key" ON "PatchTag"("tagName");

-- CreateIndex
CREATE INDEX "MaterialPrerollTag_tagId_idx" ON "MaterialPrerollTag"("tagId");

-- CreateIndex
CREATE INDEX "MaterialPrerollAiVideoGroup_prerollId_idx" ON "MaterialPrerollAiVideoGroup"("prerollId");

-- CreateIndex
CREATE INDEX "MaterialPrerollAiVideo_groupId_sort_idx" ON "MaterialPrerollAiVideo"("groupId", "sort");

-- CreateIndex
CREATE INDEX "MaterialPrerollAiVideo_prerollId_idx" ON "MaterialPrerollAiVideo"("prerollId");

-- CreateIndex
CREATE INDEX "Material_dramaId_source_idx" ON "Material"("dramaId", "source");

-- CreateIndex
CREATE INDEX "Material_exportTaskId_idx" ON "Material"("exportTaskId");

-- CreateIndex
CREATE INDEX "Material_name_idx" ON "Material"("name");

-- AddForeignKey
ALTER TABLE "Material" ADD CONSTRAINT "Material_mediaFileId_fkey" FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Material" ADD CONSTRAINT "Material_exportTaskId_fkey" FOREIGN KEY ("exportTaskId") REFERENCES "ExportTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MediaFile" ADD CONSTRAINT "MediaFile_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DramaEpisode" ADD CONSTRAINT "DramaEpisode_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "DramaEpisode" ADD CONSTRAINT "DramaEpisode_mediaFileId_fkey" FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportTask" ADD CONSTRAINT "ExportTask_recreateProjectId_fkey" FOREIGN KEY ("recreateProjectId") REFERENCES "RecreateProject"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportTask" ADD CONSTRAINT "ExportTask_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportTask" ADD CONSTRAINT "ExportTask_resultMediaId_fkey" FOREIGN KEY ("resultMediaId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ExportTask" ADD CONSTRAINT "ExportTask_createById_fkey" FOREIGN KEY ("createById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BgmFile" ADD CONSTRAINT "BgmFile_mediaFileId_fkey" FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BgmPersonalRecord" ADD CONSTRAINT "BgmPersonalRecord_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BgmPersonalRecord" ADD CONSTRAINT "BgmPersonalRecord_bgmFileId_fkey" FOREIGN KEY ("bgmFileId") REFERENCES "BgmFile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "BgmFavorite" ADD CONSTRAINT "BgmFavorite_recordId_fkey" FOREIGN KEY ("recordId") REFERENCES "BgmPersonalRecord"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SubtitleItem" ADD CONSTRAINT "SubtitleItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "SubtitleTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoTask" ADD CONSTRAINT "AiVideoTask_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoTaskItem" ADD CONSTRAINT "AiVideoTaskItem_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AiVideoTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoProviderAttempt" ADD CONSTRAINT "AiVideoProviderAttempt_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AiVideoTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoProviderAttempt" ADD CONSTRAINT "AiVideoProviderAttempt_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "AiVideoTaskItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoAsset" ADD CONSTRAINT "AiVideoAsset_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AiVideoTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoAsset" ADD CONSTRAINT "AiVideoAsset_itemId_fkey" FOREIGN KEY ("itemId") REFERENCES "AiVideoTaskItem"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoAsset" ADD CONSTRAINT "AiVideoAsset_mediaFileId_fkey" FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoVirtualPortrait" ADD CONSTRAINT "AiVideoVirtualPortrait_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoVirtualPortrait" ADD CONSTRAINT "AiVideoVirtualPortrait_sourceAssetId_fkey" FOREIGN KEY ("sourceAssetId") REFERENCES "AiVideoAsset"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoVirtualPortraitUsage" ADD CONSTRAINT "AiVideoVirtualPortraitUsage_portraitId_fkey" FOREIGN KEY ("portraitId") REFERENCES "AiVideoVirtualPortrait"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AiVideoVirtualPortraitUsage" ADD CONSTRAINT "AiVideoVirtualPortraitUsage_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "AiVideoTask"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPreroll" ADD CONSTRAINT "MaterialPreroll_dramaId_fkey" FOREIGN KEY ("dramaId") REFERENCES "Drama"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPreroll" ADD CONSTRAINT "MaterialPreroll_sourceTaskId_fkey" FOREIGN KEY ("sourceTaskId") REFERENCES "AiVideoTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPreroll" ADD CONSTRAINT "MaterialPreroll_mediaFileId_fkey" FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPreroll" ADD CONSTRAINT "MaterialPreroll_uploadById_fkey" FOREIGN KEY ("uploadById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPrerollTag" ADD CONSTRAINT "MaterialPrerollTag_prerollId_fkey" FOREIGN KEY ("prerollId") REFERENCES "MaterialPreroll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPrerollTag" ADD CONSTRAINT "MaterialPrerollTag_tagId_fkey" FOREIGN KEY ("tagId") REFERENCES "PatchTag"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPrerollAiVideoGroup" ADD CONSTRAINT "MaterialPrerollAiVideoGroup_prerollId_fkey" FOREIGN KEY ("prerollId") REFERENCES "MaterialPreroll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPrerollAiVideo" ADD CONSTRAINT "MaterialPrerollAiVideo_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "MaterialPrerollAiVideoGroup"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPrerollAiVideo" ADD CONSTRAINT "MaterialPrerollAiVideo_prerollId_fkey" FOREIGN KEY ("prerollId") REFERENCES "MaterialPreroll"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MaterialPrerollAiVideo" ADD CONSTRAINT "MaterialPrerollAiVideo_mediaFileId_fkey" FOREIGN KEY ("mediaFileId") REFERENCES "MediaFile"("id") ON DELETE SET NULL ON UPDATE CASCADE;
