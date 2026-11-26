-- The student cabinet uses the published CMS catalog for homework links.
-- Register the bundled Law assignments independently of the runtime catalog.
INSERT INTO materials (
    legacy_key, title, material_type, scope_type, section_id, topic_id,
    storage_kind, legacy_path, original_filename, mime_type, status, sort_order
)
SELECT
    'topic:law' || topic.lesson || ':homework',
    'Вторая часть · ' || topic.title,
    'homework', 'topic', 'law', 'law' || topic.lesson,
    'legacy', 'hw-law/' || file.name, file.name,
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'published', topic.lesson
FROM (VALUES
    (43, 'Право в системе социальных норм. Источники права'),
    (44, 'Система права. Правоотношения'),
    (45, 'Правонарушения. Юридическая ответственность'),
    (46, 'Конституция. Права и обязанности'),
    (47, 'Гражданство РФ. Воинская служба'),
    (48, 'Правоохранительные органы'),
    (49, 'Судопроизводство'),
    (50, 'Административное и уголовное право'),
    (51, 'Трудовое право'),
    (52, 'Гражданское право №1. Субъекты гражданского права'),
    (53, 'Гражданское право №2. Имущественные и неимущественные права'),
    (54, 'Организационно-правовые формы предприятий'),
    (55, 'Семейное право'),
    (56, 'Экологическое право')
) AS topic(lesson, title)
CROSS JOIN LATERAL (
    SELECT 'ДЗ ' || topic.lesson || '. ' || topic.title || '.docx' AS name
) AS file
WHERE NOT EXISTS (
    SELECT 1 FROM materials AS existing
    WHERE existing.material_type = 'homework'
      AND existing.scope_type = 'topic'
      AND existing.section_id = 'law'
      AND existing.topic_id = 'law' || topic.lesson
)
ON CONFLICT (legacy_key) DO NOTHING;
