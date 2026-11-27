ALTER TABLE student_study_plans
    ADD COLUMN topic_lesson_counts JSONB NOT NULL DEFAULT '{}'::jsonb,
    ADD CONSTRAINT student_study_plans_topic_lesson_counts_object
        CHECK (jsonb_typeof(topic_lesson_counts) = 'object');
