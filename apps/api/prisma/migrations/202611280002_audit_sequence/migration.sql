ALTER TABLE `audit_events` ADD COLUMN `sequence` INTEGER NOT NULL DEFAULT 0;

UPDATE `audit_events` AS target
JOIN (
  SELECT `id`, ROW_NUMBER() OVER (PARTITION BY `surgery_id`, `call_id` ORDER BY `created_at`, `id`) AS position_in_call
  FROM `audit_events`
) AS ordered_events ON target.`id` = ordered_events.`id`
SET target.`sequence` = ordered_events.position_in_call;

ALTER TABLE `audit_events` ALTER COLUMN `sequence` DROP DEFAULT;
CREATE UNIQUE INDEX `audit_events_surgery_id_call_id_sequence_key` ON `audit_events`(`surgery_id`, `call_id`, `sequence`);
