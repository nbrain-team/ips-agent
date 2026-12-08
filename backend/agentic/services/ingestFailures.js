/**
 * Persistent ingest-failure inbox. Anything that ingests data in the
 * background (Read.ai webhooks, email sync, crawls, vectorization) records
 * failures here instead of only logging to the console, so admins can see and
 * clear them from /admin/ops.
 */
async function recordFailure(dbPool, { source, reference = null, error, detail = null }) {
  try {
    await dbPool.query(
      `INSERT INTO ingest_failures (source, reference, error, detail)
       VALUES ($1, $2, $3, $4)`,
      [source, reference, String(error).slice(0, 2000), detail ? JSON.stringify(detail) : null]
    );
  } catch (e) {
    // Never let failure-recording break the caller
    console.warn('ingest_failures insert failed:', e.message);
  }
}

/** Close open failures for something that has since gone through (a re-ingested meeting, a Zoom account that syncs again). */
async function resolveFailures(dbPool, keys) {
  if (!keys?.source || !keys.references?.length) return 0;
  try {
    const res = await dbPool.query(
      `UPDATE ingest_failures SET resolved = TRUE, resolved_at = NOW()
        WHERE resolved = FALSE AND source = $1 AND reference = ANY($2::text[])`,
      [keys.source, keys.references]
    );
    return res.rowCount;
  } catch (e) {
    console.warn('ingest_failures resolve failed:', e.message);
    return 0;
  }
}

module.exports = { recordFailure, resolveFailures };
