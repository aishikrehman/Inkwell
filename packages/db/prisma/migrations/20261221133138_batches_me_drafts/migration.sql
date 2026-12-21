-- CreateTable
CREATE TABLE `BatchRun` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `tool` VARCHAR(16) NOT NULL,
    `wiki` VARCHAR(64) NOT NULL,
    `clientKey` VARCHAR(64) NULL,
    `label` VARCHAR(500) NOT NULL DEFAULT '',
    `status` VARCHAR(16) NOT NULL DEFAULT 'recorded',
    `total` INTEGER NOT NULL DEFAULT 0,
    `delayMs` INTEGER NOT NULL DEFAULT 2000,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `BatchRun_userId_updatedAt_idx`(`userId`, `updatedAt`),
    INDEX `BatchRun_userId_clientKey_idx`(`userId`, `clientKey`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `BatchItem` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `runId` INTEGER NOT NULL,
    `pos` INTEGER NOT NULL,
    `op` VARCHAR(16) NOT NULL,
    `title` VARCHAR(512) NOT NULL,
    `target` VARCHAR(512) NULL,
    `baseRevid` INTEGER NULL,
    `revid` INTEGER NULL,
    `existed` BOOLEAN NOT NULL DEFAULT true,
    `created` BOOLEAN NOT NULL DEFAULT false,
    `deleted` BOOLEAN NOT NULL DEFAULT false,
    `protection` TEXT NOT NULL DEFAULT '[]',
    `applied` TEXT NOT NULL DEFAULT '[]',
    `summary` TEXT NOT NULL,
    `rollback` VARCHAR(16) NULL,
    `rollbackNote` VARCHAR(255) NULL,
    `rollbackRevid` INTEGER NULL,
    `at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `rolledAt` DATETIME(3) NULL,

    INDEX `BatchItem_runId_pos_idx`(`runId`, `pos`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `MeSettings` (
    `userId` INTEGER NOT NULL,
    `dailyGoal` INTEGER NOT NULL DEFAULT 5,
    `watchWikis` TEXT NOT NULL DEFAULT '[]',
    `updatedAt` DATETIME(3) NOT NULL,

    PRIMARY KEY (`userId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `InboxSnooze` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `key` VARCHAR(191) NOT NULL,
    `until` DATETIME(3) NOT NULL,

    UNIQUE INDEX `InboxSnooze_userId_key_key`(`userId`, `key`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `SavedWorkflow` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `name` VARCHAR(120) NOT NULL,
    `wiki` VARCHAR(64) NOT NULL DEFAULT '',
    `data` MEDIUMTEXT NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `SavedWorkflow_userId_updatedAt_idx`(`userId`, `updatedAt`),
    UNIQUE INDEX `SavedWorkflow_userId_name_key`(`userId`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CloudDraft` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `wiki` VARCHAR(64) NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `text` MEDIUMTEXT NOT NULL,
    `baseRevid` INTEGER NOT NULL DEFAULT 0,
    `editedAt` DATETIME(3) NOT NULL,
    `deleted` BOOLEAN NOT NULL DEFAULT false,
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `CloudDraft_userId_updatedAt_idx`(`userId`, `updatedAt`),
    UNIQUE INDEX `CloudDraft_userId_wiki_title_key`(`userId`, `wiki`, `title`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `BatchRun` ADD CONSTRAINT `BatchRun_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `BatchItem` ADD CONSTRAINT `BatchItem_runId_fkey` FOREIGN KEY (`runId`) REFERENCES `BatchRun`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `MeSettings` ADD CONSTRAINT `MeSettings_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `InboxSnooze` ADD CONSTRAINT `InboxSnooze_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CloudDraft` ADD CONSTRAINT `CloudDraft_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
