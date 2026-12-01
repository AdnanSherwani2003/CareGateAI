-- AlterTable
ALTER TABLE `intake_requests` ADD COLUMN `patient_id` CHAR(36) NULL;

-- CreateTable
CREATE TABLE `demo_patients` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `patient_code` VARCHAR(32) NOT NULL,
    `full_name` VARCHAR(80) NOT NULL,
    `date_of_birth` DATE NOT NULL,
    `callback_id` VARCHAR(29) NOT NULL,
    `medical_history` JSON NOT NULL,
    `allergies` JSON NOT NULL,
    `synthetic_only` BOOLEAN NOT NULL DEFAULT true,
    `seed_version` VARCHAR(40) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `demo_patients_surgery_id_full_name_idx`(`surgery_id`, `full_name`),
    UNIQUE INDEX `demo_patients_surgery_id_id_key`(`surgery_id`, `id`),
    UNIQUE INDEX `demo_patients_surgery_id_patient_code_key`(`surgery_id`, `patient_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `demo_appointments` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `patient_id` CHAR(36) NOT NULL,
    `request_id` CHAR(36) NULL,
    `appointment_code` VARCHAR(32) NOT NULL,
    `kind` VARCHAR(32) NOT NULL,
    `requested_date` DATE NOT NULL,
    `requested_time` VARCHAR(5) NOT NULL,
    `reason` VARCHAR(160) NOT NULL,
    `status` VARCHAR(32) NOT NULL,
    `synthetic_only` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `demo_appointments_request_id_key`(`request_id`),
    UNIQUE INDEX `demo_appointments_surgery_id_id_key`(`surgery_id`, `id`),
    UNIQUE INDEX `demo_appointments_surgery_id_appointment_code_key`(`surgery_id`, `appointment_code`),
    UNIQUE INDEX `demo_appointments_surgery_id_request_id_key`(`surgery_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `demo_prescriptions` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `patient_id` CHAR(36) NOT NULL,
    `prescription_code` VARCHAR(32) NOT NULL,
    `medication_label` VARCHAR(100) NOT NULL,
    `historical_directions` VARCHAR(160) NOT NULL,
    `recorded_on` DATE NOT NULL,
    `synthetic_only` BOOLEAN NOT NULL DEFAULT true,

    UNIQUE INDEX `demo_prescriptions_surgery_id_patient_id_id_key`(`surgery_id`, `patient_id`, `id`),
    UNIQUE INDEX `demo_prescriptions_surgery_id_prescription_code_key`(`surgery_id`, `prescription_code`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `demo_repeat_requests` (
    `id` CHAR(36) NOT NULL,
    `surgery_id` VARCHAR(10) NOT NULL,
    `patient_id` CHAR(36) NOT NULL,
    `request_id` CHAR(36) NOT NULL,
    `prescription_id` CHAR(36) NOT NULL,
    `status` VARCHAR(32) NOT NULL DEFAULT 'AWAITING_DEMO_REVIEW',
    `synthetic_only` BOOLEAN NOT NULL DEFAULT true,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    UNIQUE INDEX `demo_repeat_requests_request_id_key`(`request_id`),
    UNIQUE INDEX `demo_repeat_requests_surgery_id_request_id_key`(`surgery_id`, `request_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `intake_requests` ADD CONSTRAINT `intake_requests_surgery_id_patient_id_fkey` FOREIGN KEY (`surgery_id`, `patient_id`) REFERENCES `demo_patients`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_patients` ADD CONSTRAINT `demo_patients_surgery_id_fkey` FOREIGN KEY (`surgery_id`) REFERENCES `surgeries`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_appointments` ADD CONSTRAINT `demo_appointments_surgery_id_patient_id_fkey` FOREIGN KEY (`surgery_id`, `patient_id`) REFERENCES `demo_patients`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_appointments` ADD CONSTRAINT `demo_appointments_surgery_id_request_id_fkey` FOREIGN KEY (`surgery_id`, `request_id`) REFERENCES `intake_requests`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_prescriptions` ADD CONSTRAINT `demo_prescriptions_surgery_id_patient_id_fkey` FOREIGN KEY (`surgery_id`, `patient_id`) REFERENCES `demo_patients`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_repeat_requests` ADD CONSTRAINT `demo_repeat_requests_surgery_id_patient_id_fkey` FOREIGN KEY (`surgery_id`, `patient_id`) REFERENCES `demo_patients`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_repeat_requests` ADD CONSTRAINT `demo_repeat_requests_surgery_id_request_id_fkey` FOREIGN KEY (`surgery_id`, `request_id`) REFERENCES `intake_requests`(`surgery_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_repeat_requests` ADD CONSTRAINT `demo_repeat_requests_surgery_id_patient_id_prescription_id_fkey` FOREIGN KEY (`surgery_id`, `patient_id`, `prescription_id`) REFERENCES `demo_prescriptions`(`surgery_id`, `patient_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;


-- Synthetic-only invariants. Prescription history has no approval or mutable dose fields.
ALTER TABLE `demo_patients` ADD CONSTRAINT `demo_patients_synthetic_check` CHECK (`synthetic_only` = TRUE);
ALTER TABLE `demo_appointments` ADD CONSTRAINT `demo_appointments_synthetic_check` CHECK (`synthetic_only` = TRUE);
ALTER TABLE `demo_prescriptions` ADD CONSTRAINT `demo_prescriptions_synthetic_check` CHECK (`synthetic_only` = TRUE);
ALTER TABLE `demo_repeat_requests` ADD CONSTRAINT `demo_repeat_requests_synthetic_check` CHECK (`synthetic_only` = TRUE);
ALTER TABLE `demo_patients` ADD CONSTRAINT `demo_patients_identity_check` CHECK (`patient_code` LIKE 'DEMO-P%' AND `full_name` LIKE 'Demo %');
