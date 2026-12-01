ALTER TABLE `voice_sessions`
  ADD COLUMN `consent_version` VARCHAR(60) NULL,
  ADD COLUMN `disconnected_at` DATETIME(3) NULL;
ALTER TABLE `conversation_turns` ADD COLUMN `reply` JSON NULL;
CREATE TABLE `recovery_messages` (
  `id` CHAR(36) NOT NULL, `surgery_id` VARCHAR(10) NOT NULL,
  `call_id` CHAR(36) NOT NULL, `request_id` CHAR(36) NOT NULL,
  `callback_id` VARCHAR(29) NOT NULL, `template_version` VARCHAR(60) NOT NULL,
  `consent_version` VARCHAR(60) NOT NULL, `message` VARCHAR(500) NOT NULL,
  `status` ENUM('SIMULATED_SENT','NEEDS_REVIEW','OPTED_OUT') NOT NULL DEFAULT 'SIMULATED_SENT',
  `last_reply` VARCHAR(10) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`), UNIQUE INDEX `recovery_messages_call_id_key` (`call_id`),
  UNIQUE INDEX `recovery_messages_surgery_id_call_id_key` (`surgery_id`,`call_id`),
  INDEX `recovery_messages_surgery_id_created_at_id_idx` (`surgery_id`,`created_at`,`id`),
  CONSTRAINT `recovery_messages_call_fkey` FOREIGN KEY (`surgery_id`,`call_id`) REFERENCES `calls` (`surgery_id`,`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT `recovery_messages_request_fkey` FOREIGN KEY (`surgery_id`,`request_id`) REFERENCES `intake_requests` (`surgery_id`,`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `webhook_receipts` (
  `id` VARCHAR(128) NOT NULL, `payload_hash` CHAR(64) NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE TABLE `evaluation_runs` (
  `id` CHAR(36) NOT NULL, `surgery_id` VARCHAR(10) NOT NULL,
  `fixture_version` VARCHAR(80) NOT NULL, `runner_version` VARCHAR(80) NOT NULL,
  `model_id` VARCHAR(160) NOT NULL, `samples` INTEGER NOT NULL, `passed` INTEGER NOT NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (`id`),
  INDEX `evaluation_runs_surgery_id_created_at_id_idx` (`surgery_id`,`created_at`,`id`),
  CONSTRAINT `evaluation_runs_surgery_id_fkey` FOREIGN KEY (`surgery_id`) REFERENCES `surgeries` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
