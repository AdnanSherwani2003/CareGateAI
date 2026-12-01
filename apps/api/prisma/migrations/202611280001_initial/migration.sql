-- CreateTable
CREATE TABLE `surgeries` (
    `id` VARCHAR(10) NOT NULL,
    `slug` VARCHAR(80) NOT NULL,
    `name` VARCHAR(160) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `surgeries_slug_key`(`slug`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `staff_users` (
    `id` CHAR(36) NOT NULL,
    `email` VARCHAR(190) NOT NULL,
    `password_hash` VARCHAR(256) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `staff_users_email_key`(`email`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `memberships` (
    `user_id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `role` ENUM('RECEPTIONIST', 'PRACTICE_ADMIN') NOT NULL,

    PRIMARY KEY (`user_id`, `surgery_id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `staff_sessions` (
    `token_hash` CHAR(64) NOT NULL,
    `csrf_hash` CHAR(64) NOT NULL,
    `user_id` CHAR(36) NOT NULL,
    `expires_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `staff_sessions_expires_at_idx`(`expires_at`),
    PRIMARY KEY (`token_hash`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `worker_credentials` (
    `id` CHAR(36) NOT NULL,
    `token_hash` CHAR(64) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `active` BOOLEAN NOT NULL DEFAULT true,
    `expires_at` DATETIME(3) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `worker_credentials_token_hash_key`(`token_hash`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `calls` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `generation_id` CHAR(36) NOT NULL,
    `revision` INTEGER NOT NULL DEFAULT 0,
    `status` ENUM('ACTIVE', 'DROPPED', 'ENDED') NOT NULL DEFAULT 'ACTIVE',
    `escalation_locked` BOOLEAN NOT NULL DEFAULT false,
    `recovery_consent` BOOLEAN NOT NULL DEFAULT false,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `calls_surgery_id_created_at_id_idx`(`surgery_id`, `created_at`, `id`),
    UNIQUE INDEX `calls_surgery_id_id_key`(`surgery_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `intake_requests` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `call_id` CHAR(36) NOT NULL,
    `intent` VARCHAR(32) NOT NULL,
    `fields` JSON NOT NULL,
    `status` ENUM('DRAFT', 'CONFIRMED', 'SUBMITTED', 'REVIEWED') NOT NULL DEFAULT 'DRAFT',
    `confirmed_at` DATETIME(3) NULL,
    `submitted_at` DATETIME(3) NULL,
    `reviewed_at` DATETIME(3) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `intake_requests_surgery_id_status_created_at_id_idx`(`surgery_id`, `status`, `created_at`, `id`),
    UNIQUE INDEX `intake_requests_surgery_id_id_key`(`surgery_id`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `audit_events` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `call_id` CHAR(36) NOT NULL,
    `actor_id` CHAR(36) NOT NULL,
    `actor_type` VARCHAR(10) NOT NULL,
    `event_type` VARCHAR(40) NOT NULL,
    `payload` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `audit_events_surgery_id_call_id_created_at_id_idx`(`surgery_id`, `call_id`, `created_at`, `id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `conversation_turns` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `call_id` CHAR(36) NOT NULL,
    `sequence` INTEGER NOT NULL,
    `generation_id` CHAR(36) NOT NULL,
    `transcript` VARCHAR(2000) NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `conversation_turns_surgery_id_call_id_sequence_key`(`surgery_id`, `call_id`, `sequence`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `operation_receipts` (
    `surgery_id` VARCHAR(10) NOT NULL,
    `key` CHAR(36) NOT NULL,
    `request_hash` CHAR(64) NOT NULL,
    `response` JSON NOT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    PRIMARY KEY (`surgery_id`, `key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `memberships` ADD CONSTRAINT `memberships_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `staff_users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `memberships` ADD CONSTRAINT `memberships_surgery_id_fkey` FOREIGN KEY (`surgery_id`) REFERENCES `surgeries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `staff_sessions` ADD CONSTRAINT `staff_sessions_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `staff_users`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `worker_credentials` ADD CONSTRAINT `worker_credentials_surgery_id_fkey` FOREIGN KEY (`surgery_id`) REFERENCES `surgeries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `calls` ADD CONSTRAINT `calls_surgery_id_fkey` FOREIGN KEY (`surgery_id`) REFERENCES `surgeries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `intake_requests` ADD CONSTRAINT `intake_requests_surgery_id_call_id_fkey` FOREIGN KEY (`surgery_id`, `call_id`) REFERENCES `calls`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `audit_events` ADD CONSTRAINT `audit_events_surgery_id_call_id_fkey` FOREIGN KEY (`surgery_id`, `call_id`) REFERENCES `calls`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `conversation_turns` ADD CONSTRAINT `conversation_turns_surgery_id_call_id_fkey` FOREIGN KEY (`surgery_id`, `call_id`) REFERENCES `calls`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;
