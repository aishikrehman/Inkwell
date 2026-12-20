-- CreateTable
CREATE TABLE `Edit` (
    `id` INTEGER NOT NULL AUTO_INCREMENT,
    `userId` INTEGER NOT NULL,
    `tool` VARCHAR(16) NOT NULL,
    `wiki` VARCHAR(64) NOT NULL,
    `title` VARCHAR(512) NOT NULL,
    `revid` INTEGER NULL,
    `summary` TEXT NOT NULL,
    `changes` INTEGER NOT NULL DEFAULT 0,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Edit_userId_createdAt_idx`(`userId`, `createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `Edit` ADD CONSTRAINT `Edit_userId_fkey` FOREIGN KEY (`userId`) REFERENCES `User`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
