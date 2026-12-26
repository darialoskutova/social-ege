-- The second part may be handed in as a Word document: widens the two checks of
-- homework_submission_files (migration 014). No rows are changed.

ALTER TABLE homework_submission_files
    DROP CONSTRAINT IF EXISTS homework_submission_files_object_key_check,
    DROP CONSTRAINT IF EXISTS homework_submission_files_mime_type_check;

ALTER TABLE homework_submission_files
    ADD CONSTRAINT homework_submission_files_object_key_check
        CHECK (object_key ~ '^[0-9a-f-]{36}\.(pdf|docx|jpg|png)$'),
    ADD CONSTRAINT homework_submission_files_mime_type_check
        CHECK (mime_type IN (
            'application/pdf',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'image/jpeg',
            'image/png'
        ));
