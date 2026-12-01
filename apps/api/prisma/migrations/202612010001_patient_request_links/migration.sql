-- DropForeignKey
ALTER TABLE `demo_appointments` DROP FOREIGN KEY `demo_appointments_surgery_id_request_id_fkey`;

-- DropForeignKey
ALTER TABLE `demo_repeat_requests` DROP FOREIGN KEY `demo_repeat_requests_surgery_id_request_id_fkey`;

-- CreateIndex
CREATE UNIQUE INDEX `intake_requests_surgery_id_patient_id_id_key` ON `intake_requests`(`surgery_id`, `patient_id`, `id`);

-- CreateIndex
CREATE UNIQUE INDEX `demo_appointments_surgery_id_patient_id_request_id_key` ON `demo_appointments`(`surgery_id`, `patient_id`, `request_id`);

-- CreateIndex
CREATE UNIQUE INDEX `demo_repeat_requests_surgery_id_patient_id_request_id_key` ON `demo_repeat_requests`(`surgery_id`, `patient_id`, `request_id`);

-- AddForeignKey
ALTER TABLE `demo_appointments` ADD CONSTRAINT `demo_appointments_surgery_id_patient_id_request_id_fkey` FOREIGN KEY (`surgery_id`, `patient_id`, `request_id`) REFERENCES `intake_requests`(`surgery_id`, `patient_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `demo_repeat_requests` ADD CONSTRAINT `demo_repeat_requests_surgery_id_patient_id_request_id_fkey` FOREIGN KEY (`surgery_id`, `patient_id`, `request_id`) REFERENCES `intake_requests`(`surgery_id`, `patient_id`, `id`) ON DELETE RESTRICT ON UPDATE CASCADE;

