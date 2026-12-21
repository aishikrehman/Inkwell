-- CreateTable
CREATE TABLE `Worklist` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `ownerId` INTEGER NOT NULL,
    `wiki` VARCHAR(64) NOT NULL,
    `name` VARCHAR(255) NOT NULL,
    `task` TEXT NOT NULL,
    `tool` VARCHAR(64) NULL,
    `startsAt` DATETIME(3) NULL,
    `endsAt` DATETIME(3) NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'open',
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `Worklist_ownerId_createdAt_idx`(`ownerId`, `createdAt`),
    INDEX `Worklist_status_createdAt_idx`(`status`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `WorklistItem` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `worklistId` INTEGER NOT NULL,
    `pos` INTEGER NOT NULL,
    `title` VARCHAR(512) NOT NULL,
    `status` VARCHAR(16) NOT NULL DEFAULT 'open',
    `claimedBy` INTEGER NULL,
    `claimedAt` DATETIME(3) NULL,
    `doneBy` INTEGER NULL,
    `doneAt` DATETIME(3) NULL,
    `revid` INTEGER NULL,

    INDEX `WorklistItem_worklistId_pos_idx`(`worklistId`, `pos`),
    INDEX `WorklistItem_claimedBy_status_idx`(`claimedBy`, `status`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Worklist` ADD CONSTRAINT `Worklist_ownerId_fkey` FOREIGN KEY (`ownerId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `WorklistItem` ADD CONSTRAINT `WorklistItem_worklistId_fkey` FOREIGN KEY (`worklistId`) REFERENCES `Worklist`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
