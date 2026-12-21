-- CreateTable
CREATE TABLE `TranslationDraft` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `source` VARCHAR(64) NOT NULL,
    `wiki` VARCHAR(64) NOT NULL,
    `sourceTitle` VARCHAR(255) NOT NULL,
    `sourceRevid` INTEGER NOT NULL,
    `title` VARCHAR(255) NOT NULL,
    `progress` INTEGER NOT NULL DEFAULT 0,
    `status` VARCHAR(16) NOT NULL DEFAULT 'draft',
    `state` MEDIUMTEXT NOT NULL,
    `publishedTitle` VARCHAR(512) NULL,
    `publishedRevid` INTEGER NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updatedAt` DATETIME(3) NOT NULL,

    INDEX `TranslationDraft_userId_updatedAt_idx`(`userId`, `updatedAt`),
    UNIQUE INDEX `TranslationDraft_userId_source_wiki_sourceTitle_key`(`userId`, `source`, `wiki`, `sourceTitle`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `TranslationDraft` ADD CONSTRAINT `TranslationDraft_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
