-- 二创工作台任务列表：项目复制来源。只新增一个可空列，不改动已有数据。

-- AlterTable
ALTER TABLE "RecreateProject" ADD COLUMN "sourceProjectId" INTEGER;
