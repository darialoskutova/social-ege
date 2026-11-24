# Student progress hub

All personal state in this module is server-side and owner-scoped. Migration
`015_student_progress_hub.sql` adds only new tables; it does not rewrite existing
attempts, submissions, progress, users, or conversations.

## Course progress formula

Before migration 015, each topic had two binary halves:

- a submitted test contributed 1 point;
- an attached second-part file contributed 1 point;
- course progress was `sum(points) / (topic count * 2) * 100`.

After migration 015 the weights stay the same. The test half remains binary, while
the second-part half is proportional to the latest teacher score for a reviewed
file revision:

`topic = (test submitted ? 1 : 0) + (latest reviewed score / 100)`

`course = sum(topic) / (topic count * 2) * 100`

Example: a submitted test plus a 60% second-part score gives 80% for the topic:
`(1 + 0.6) / 2 * 100 = 80`.

An unreviewed submission contributes zero to the second-part half and is shown as
`На проверке`. A historical accepted submission without a score is shown as
`Процент не выставлен`. A new pending revision does not delete the score history;
the latest reviewed revision remains the current scored result until the new
revision is reviewed.

Self-assessment in the oral review does not affect course progress.

## Oral review sources

`oral-review/data/questions.json` is a one-time, deterministic import of the three
teacher-provided DOCX files. It contains 142 questions across 42 topics. The DOCX
files are served only by the authenticated `/api/learning/progress-hub/oral/files/*`
route for student sessions with `private, no-store`. Include both
`backend/oral-review/data/` and `backend/oral-review/source/` in the private
backend runtime when deploying. Keep the entire backend tree out of the web root.
