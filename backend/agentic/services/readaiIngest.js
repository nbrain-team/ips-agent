/**
 * readaiIngest — turns a Read.ai meeting-end webhook payload into agent
 * knowledge: stores the full meeting in meeting_transcripts, then chunks and
 * embeds the transcript into website_content (category 'meeting_transcript')
 * so vector_search / hybrid_search surface it immediately.
 *
 * Idempotent on Read.ai session_id: a re-delivered webhook replaces the
 * meeting's previous chunks instead of duplicating them.
 */
const crypto = require('crypto');
const { embedText, toVectorLiteral } = require('../utils/embeddings');
const { resolveFailures } = require('./ingestFailures');

const CHUNK_CHARS = 2200;

// The shared Ingram Otter account records every Ingram business (and personal
// calls); only IPS meetings may reach IPS users. Titles naming another business
// are refused from any source, and Otter meetings must also look like IPS
// business. Migrations 054 and 055 apply the same rules to past meetings —
// keep the patterns in step with them.
const OTHER_BUSINESS_TITLES = [
  /studio\s*golf/i, /^SG\b/, /tea\s*2\s*go/i, /get\s*your\s*hustle/i, /\bGYH\b/, /mia.?s place/i, /limitless/i,
  /anjuella/i, /coinroll/i, /pet insurance/i, /wishbone/i, /founders group/i, /subrogation/i, /\bNHF\b/, /\bPSD\b/,
];
const IPS_OTTER_TITLES = [
  /\bIPS\b/i, /exxon/i, /\bxto\b/i, /petra/i, /\bL6\b/i, /executive alignment/i, /huddle/i, /financial review/i,
  /business and development/i, /billing platform/i, /train the brain/i, /customer relationship/i, /storage process/i,
  /sharepoint/i, /field app requirements/i, /rachel.?s meeting notes/i, /ingram businesses/i,
  /rachel (&|and) philip/i, /philip (&|and) rachel/i, /brittney (&|and) rachel/i, /phil and danny/i,
];

function otherBusiness(title, source) {
  const t = String(title || '').trim();
  if (OTHER_BUSINESS_TITLES.some((re) => re.test(t))) return true;
  return source === 'otter.ai' && !IPS_OTTER_TITLES.some((re) => re.test(t));
}

function textOf(list) {
  return (list || [])
    .map((item) => (typeof item === 'string' ? item : item?.text || ''))
    .filter(Boolean);
}

/** Liberal parse of Read.ai's meeting-end payload shape. */
function parsePayload(payload) {
  const p = payload || {};
  const transcriptBlocks = p.transcript?.speaker_blocks || [];
  // Otter arrivals carry pre-formatted flat text (speaker labels inline) rather
  // than Read.ai's speaker_blocks — take it verbatim when present.
  const transcriptText = transcriptBlocks.length
    ? transcriptBlocks
        .map((b) => `${b.speaker?.name || 'Speaker'}: ${b.words || ''}`)
        .filter((l) => l.length > 2)
        .join('\n')
    : String(p.transcript_text || '');

  return {
    sessionId: String(p.session_id || p.id || crypto.createHash('sha256').update(JSON.stringify(p)).digest('hex').slice(0, 24)),
    source: p.source || 'read.ai',
    sourceAccount: p.source_account || null,
    sourceAccountName: p.source_account_name || null,
    trigger: p.trigger || null,
    title: p.title || 'Untitled meeting',
    start: p.start_time || null,
    end: p.end_time || null,
    ownerEmail: (p.owner?.email || '').toLowerCase() || null,
    participants: (p.participants || []).map((x) => ({ name: x.name || null, email: (x.email || '').toLowerCase() || null })),
    summary: p.summary || '',
    actionItems: textOf(p.action_items),
    keyQuestions: textOf(p.key_questions),
    topics: textOf(p.topics),
    reportUrl: p.report_url || null,
    transcriptText,
  };
}

function chunkTranscript(meeting) {
  const dateStr = meeting.start ? new Date(meeting.start).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }) : 'unknown date';
  const who = meeting.participants.map((x) => x.name || x.email).filter(Boolean).join(', ');
  // Every chunk names the account it came from, so a search result says which
  // IPS Zoom account recorded it and "<account> meetings about X" matches.
  const kind = meeting.sourceAccountName ? `Meeting (${meeting.source}, ${meeting.sourceAccountName} account)` : 'Meeting';
  const header = `[${kind}: "${meeting.title}" on ${dateStr}${who ? ` — participants: ${who}` : ''}]`;

  const chunks = [];

  // Chunk 0: the overview (summary + action items + topics) — the highest-value
  // retrieval target for "what did we discuss / decide" questions.
  const overviewParts = [header];
  if (meeting.summary) overviewParts.push(`SUMMARY: ${meeting.summary}`);
  if (meeting.actionItems.length) overviewParts.push(`ACTION ITEMS:\n- ${meeting.actionItems.join('\n- ')}`);
  if (meeting.keyQuestions.length) overviewParts.push(`KEY QUESTIONS:\n- ${meeting.keyQuestions.join('\n- ')}`);
  if (meeting.topics.length) overviewParts.push(`TOPICS: ${meeting.topics.join(', ')}`);
  if (overviewParts.length > 1) chunks.push(overviewParts.join('\n\n'));

  // Transcript chunks, split on line boundaries
  const lines = meeting.transcriptText.split('\n');
  let current = '';
  for (const line of lines) {
    if (current.length + line.length > CHUNK_CHARS && current) {
      chunks.push(`${header}\n\n${current.trim()}`);
      current = '';
    }
    current += line + '\n';
  }
  if (current.trim()) chunks.push(`${header}\n\n${current.trim()}`);

  return chunks;
}

/**
 * Embeddings are computed before anything is written. Nov 7-20, 2026: with the
 * OpenAI key revoked, every re-delivery deleted the meeting's chunks and then
 * failed to embed, so 40 stored meetings dropped out of search; Zoom had also
 * saved its new file_sig, so it never retried them.
 */
async function ingestMeeting(dbPool, payload) {
  const meeting = parsePayload(payload);
  if (otherBusiness(meeting.title, meeting.source)) {
    console.log(`🎙️ ${meeting.source} skipped (not IPS): "${meeting.title}"`);
    return { sessionId: meeting.sessionId, title: meeting.title, chunks: 0, skipped: 'not an IPS meeting' };
  }

  const chunks = [];
  for (const chunk of chunkTranscript(meeting)) {
    chunks.push({
      text: chunk,
      hash: crypto.createHash('sha256').update(chunk).digest('hex'),
      embedding: toVectorLiteral(await embedText(chunk)),
    });
  }

  const marker = `readai:${meeting.sessionId}`;
  const client = await dbPool.connect();
  try {
    await client.query('BEGIN');
    await upsertMeeting(client, meeting, payload);
    // Replace any previous chunks for this meeting (webhook re-delivery)
    await client.query(`DELETE FROM website_content WHERE url = $1`, [marker]);
    for (const c of chunks) {
      await client.query(
        `INSERT INTO website_content (url, title, content, category, source, embedding, content_hash)
         VALUES ($1, $2, $3, 'meeting_transcript', $4, $5::vector, $6)
         ON CONFLICT (content_hash) DO NOTHING`,
        [
          marker,
          meeting.title,
          c.text,
          meeting.sourceAccountName ? `${meeting.source} · ${meeting.sourceAccountName}` : meeting.source,
          c.embedding,
          c.hash,
        ]
      );
    }
    await client.query(`UPDATE meeting_transcripts SET chunk_count = $1 WHERE session_id = $2`, [
      chunks.length,
      meeting.sessionId,
    ]);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  await resolveFailures(dbPool, failureKeys(meeting));
  console.log(`🎙️ ${meeting.source} ingested: "${meeting.title}" (${meeting.sessionId}) → ${chunks.length} chunks`);
  return { sessionId: meeting.sessionId, title: meeting.title, chunks: chunks.length };
}

const FAILURE_SOURCE = { 'read.ai': 'readai', 'otter.ai': 'otter', zoom: 'zoom_sync' };

/** The references the webhook routes and the Zoom sync record a failure of this meeting under. */
function failureKeys(meeting) {
  const source = FAILURE_SOURCE[meeting.source];
  if (!source) return null;
  const start = meeting.start ? new Date(meeting.start) : null;
  const valid = start && !Number.isNaN(start.getTime());
  if (source === 'zoom_sync') {
    const at = valid ? start.toISOString().replace('.000Z', 'Z') : 'no date';
    return { source, references: [`${meeting.sourceAccount}: ${meeting.title} (${at})`] };
  }
  return { source, references: [meeting.title, failureReference(meeting.title, meeting.start)] };
}

/** Webhook failures name the meeting and its day, so a recurring title does not clear another week's failure. */
function failureReference(title, start) {
  const d = start ? new Date(start) : null;
  return d && !Number.isNaN(d.getTime()) ? `${title} (${d.toISOString().slice(0, 10)})` : String(title);
}

async function upsertMeeting(db, meeting, payload) {
  await db.query(
    `INSERT INTO meeting_transcripts
       (session_id, source, title, meeting_start, meeting_end, owner_email, participants,
        summary, action_items, key_questions, topics, report_url, transcript_text, raw_payload,
        source_account)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
     ON CONFLICT (session_id) DO UPDATE SET
       source = EXCLUDED.source, source_account = EXCLUDED.source_account,
       title = EXCLUDED.title, meeting_start = EXCLUDED.meeting_start,
       meeting_end = EXCLUDED.meeting_end, owner_email = EXCLUDED.owner_email,
       participants = EXCLUDED.participants, summary = EXCLUDED.summary,
       action_items = EXCLUDED.action_items, key_questions = EXCLUDED.key_questions,
       topics = EXCLUDED.topics, report_url = EXCLUDED.report_url,
       transcript_text = EXCLUDED.transcript_text, raw_payload = EXCLUDED.raw_payload,
       updated_at = NOW()`,
    [
      meeting.sessionId, meeting.source, meeting.title, meeting.start, meeting.end, meeting.ownerEmail,
      JSON.stringify(meeting.participants), meeting.summary, JSON.stringify(meeting.actionItems),
      JSON.stringify(meeting.keyQuestions), JSON.stringify(meeting.topics),
      meeting.reportUrl, meeting.transcriptText.slice(0, 2000000), JSON.stringify(payload).slice(0, 2000000),
      meeting.sourceAccount,
    ]
  );
}

/**
 * Re-ingests stored meetings that have content but no search chunks, from the
 * payload they arrived with. Stops at the first failure: when embeddings are
 * down every meeting would fail the same way.
 */
async function reindexMissingChunks(dbPool, { limit = 20 } = {}) {
  const { rows } = await dbPool.query(
    `SELECT m.session_id, m.title, m.raw_payload
       FROM meeting_transcripts m
      WHERE length(COALESCE(m.transcript_text, '')) + length(COALESCE(m.summary, '')) > 200
        AND m.raw_payload IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM website_content w WHERE w.url = 'readai:' || m.session_id)
      ORDER BY m.meeting_start DESC NULLS LAST
      LIMIT $1`,
    [limit]
  );
  let fixed = 0;
  for (const r of rows) {
    try {
      const payload = typeof r.raw_payload === 'string' ? JSON.parse(r.raw_payload) : r.raw_payload;
      await ingestMeeting(dbPool, payload);
      fixed++;
    } catch (err) {
      console.warn(`[meetings] re-index of "${r.title}" (${r.session_id}) failed: ${err.message}`);
      break;
    }
  }
  if (rows.length) console.log(`🎙️ Meetings missing from search: ${rows.length} found, ${fixed} re-indexed`);
  const cleared = await clearIngestedFailures(dbPool);
  return { missing: rows.length, fixed, cleared };
}

/** Webhook failures whose meeting has since been stored again and is searchable. */
async function clearIngestedFailures(dbPool) {
  const res = await dbPool
    .query(
      `UPDATE ingest_failures f SET resolved = TRUE, resolved_at = NOW()
        WHERE f.resolved = FALSE AND f.source IN ('otter', 'readai')
          AND EXISTS (
            SELECT 1 FROM meeting_transcripts m
             WHERE m.source = CASE f.source WHEN 'otter' THEN 'otter.ai' ELSE 'read.ai' END
               AND (f.reference = m.title
                    OR f.reference = m.title || ' (' || to_char(m.meeting_start AT TIME ZONE 'UTC', 'YYYY-MM-DD') || ')')
               AND COALESCE(m.updated_at, m.created_at) > f.created_at
               AND EXISTS (SELECT 1 FROM website_content w WHERE w.url = 'readai:' || m.session_id))`
    )
    .catch((err) => {
      console.warn('ingest_failures sweep failed:', err.message);
      return { rowCount: 0 };
    });
  return res.rowCount;
}

module.exports = { ingestMeeting, parsePayload, reindexMissingChunks, failureReference };
