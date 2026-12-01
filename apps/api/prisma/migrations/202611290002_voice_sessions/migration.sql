CREATE TABLE `voice_sessions` (
  `id` CHAR(36) NOT NULL,
  `surgery_id` VARCHAR(10) NOT NULL,
  `call_id` CHAR(36) NOT NULL,
  `proof_hash` CHAR(64) NOT NULL,
  `limits` JSON NOT NULL,
  `expires_at` DATETIME(3) NOT NULL,
  `ended_reason` VARCHAR(32) NULL,
  `worker_job_id` VARCHAR(100) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  UNIQUE INDEX `voice_sessions_call_id_key` (`call_id`),
  UNIQUE INDEX `voice_sessions_surgery_id_call_id_key` (`surgery_id`, `call_id`),
  INDEX `voice_sessions_expires_at_idx` (`expires_at`),
  CONSTRAINT `voice_sessions_surgery_id_call_id_fkey` FOREIGN KEY (`surgery_id`, `call_id`)
    REFERENCES `calls` (`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
