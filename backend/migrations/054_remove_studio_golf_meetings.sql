-- 054 — remove Studio Golf meetings imported from the shared Ingram Otter account.
-- They belong to a different business; ingest now skips them (readaiIngest.otherBusiness).
DELETE FROM website_content
 WHERE url IN (SELECT 'readai:' || session_id FROM meeting_transcripts
                WHERE title ILIKE '%studio golf%' OR title ~ '^SG\M');

DELETE FROM meeting_transcripts
 WHERE title ILIKE '%studio golf%' OR title ~ '^SG\M';

DELETE FROM ingest_failures
 WHERE reference ILIKE '%studio golf%' OR reference ~ '^SG\M';
