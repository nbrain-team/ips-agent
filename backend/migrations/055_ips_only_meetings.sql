-- 055 — keep only IPS meetings. The shared Ingram Otter account also carried
-- other businesses (Tea2go, GYH, PSD, NHF, Mia's Place, Limitless, ...), nBrain's
-- internal calls and personal calls. Same rules as readaiIngest.otherBusiness:
-- other-business titles from any source, and Otter meetings that don't look like IPS.
CREATE TEMP TABLE non_ips_meetings ON COMMIT DROP AS
SELECT session_id
  FROM meeting_transcripts
 WHERE title ~* '(studio\s*golf|tea\s*2\s*go|get\s*your\s*hustle|mia.?s place|limitless|anjuella|coinroll|pet insurance|wishbone|founders group|subrogation)'
    OR title ~ '(^SG\M|\mGYH\M|\mNHF\M|\mPSD\M)'
    OR (source = 'otter.ai'
        AND title !~* '(\mIPS\M|exxon|\mxto\M|petra|\mL6\M|executive alignment|huddle|financial review|business and development|billing platform|train the brain|customer relationship|storage process|sharepoint|field app requirements|rachel.?s meeting notes|ingram businesses|rachel (&|and) philip|philip (&|and) rachel|brittney (&|and) rachel|phil and danny)');

DELETE FROM website_content WHERE url IN (SELECT 'readai:' || session_id FROM non_ips_meetings);
DELETE FROM meeting_transcripts WHERE session_id IN (SELECT session_id FROM non_ips_meetings);

DELETE FROM ingest_failures
 WHERE reference ~* '(studio\s*golf|tea\s*2\s*go|get\s*your\s*hustle|mia.?s place|limitless|anjuella|coinroll|pet insurance|wishbone|founders group|subrogation)'
    OR reference ~ '(^SG\M|\mGYH\M|\mNHF\M|\mPSD\M)'
    OR (source = 'otter'
        AND reference !~* '(\mIPS\M|exxon|\mxto\M|petra|\mL6\M|executive alignment|huddle|financial review|business and development|billing platform|train the brain|customer relationship|storage process|sharepoint|field app requirements|rachel.?s meeting notes|ingram businesses|rachel (&|and) philip|philip (&|and) rachel|brittney (&|and) rachel|phil and danny)');
