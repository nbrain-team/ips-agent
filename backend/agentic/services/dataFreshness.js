/**
 * dataFreshness — how current each synced source is, for the system prompt.
 *
 * Oct 20-22, 2026: asked why email looked five days old, the agent said it had
 * no way to see sync status, quoted the newest synced message one turn later,
 * then said it could not verify that date. Every turn now carries the newest
 * record and last successful sync per source, with STALE marked when a sync is
 * overdue, so "is this current?" is answered from facts.
 *
 * Cached for five minutes; every query is best-effort.
 */
const businessTime = require('../config/businessTime');

const CACHE_MS = 5 * 60000;
const HOUR = 3600000;
let cache = { at: 0, facts: [] };

const when = (d) => (d ? businessTime.nowLabel(new Date(d)) : 'never');
const ageMs = (d) => (d ? Date.now() - new Date(d).getTime() : Infinity);
const stale = (d, maxMs) => (ageMs(d) > maxMs ? ' — STALE' : '');
const one = (pool, sql) => pool.query(sql).then((r) => r.rows).catch(() => null);

async function collect(pool) {
  const facts = [];

  const [email] = (await one(pool, `
    SELECT (SELECT MAX(received_at) FROM ms_emails) AS newest,
           MAX(last_synced_at) AS last_sync,
           COUNT(*) FILTER (WHERE sync_status = 'ok')::int AS ok,
           COUNT(*) FILTER (WHERE sync_status = 'error')::int AS failing
      FROM ms_mailboxes`)) || [];
  if (email?.ok) {
    facts.push({
      source: 'email',
      line: `Email (Microsoft 365, synced hourly): newest message ${when(email.newest)}; last sync ${when(email.last_sync)}${stale(email.last_sync, 3 * HOUR)}; ${email.ok} mailboxes syncing${email.failing ? `, ${email.failing} failing` : ''}.`,
    });
  }

  const meetings = await one(pool, `SELECT source, MAX(meeting_start) AS newest FROM meeting_transcripts GROUP BY source ORDER BY source`);
  if (meetings?.length) {
    facts.push({
      source: 'transcripts',
      line: `Meetings: newest ${meetings.map((m) => `${m.source} ${when(m.newest)}`).join('; ')}.`,
    });
  }

  const configured = new Set(require('./zoomSync').configuredAccounts().map((a) => a.label));
  const zoom = (await one(pool, `SELECT account_label, last_success_at, last_error FROM zoom_sync_state ORDER BY account_label`) || [])
    .filter((z) => configured.has(z.account_label));
  if (zoom.length) {
    const parts = zoom.map((z) =>
      z.last_error && ageMs(z.last_success_at) > 2 * HOUR
        ? `${z.account_label} FAILING (${String(z.last_error).slice(0, 80)}; last good sync ${when(z.last_success_at)})`
        : `${z.account_label} ok`
    );
    facts.push({ source: 'transcripts', line: `Zoom accounts (hourly): ${parts.join('; ')}.` });
  }

  const [s4] = (await one(pool, `
    SELECT MAX(last_run_at) AS last_run,
           COUNT(*) FILTER (WHERE last_status IS DISTINCT FROM 'ok')::int AS not_ok,
           (SELECT MAX(posting_date) FROM sap_s4.journal_entry_items) AS newest_posting
      FROM sap_s4.sync_state`)) || [];
  if (s4?.last_run) {
    facts.push({
      source: 'sap_s4',
      line: `SAP S/4HANA (hourly): newest GL posting date ${businessTime.toBusinessDate(s4.newest_posting) || 'none'}; last sync ${when(s4.last_run)}${stale(s4.last_run, 3 * HOUR)}${s4.not_ok ? `; ${s4.not_ok} tables not loading (see sap_s4.sync_state)` : ''}.`,
    });
  }

  const [fv] = (await one(pool, `SELECT MAX(synced_at) AS last_sync FROM fieldvu.field_tickets`)) || [];
  if (fv?.last_sync) {
    facts.push({
      source: 'fieldvu',
      line: `FieldVu: query_fieldvu is live; stored ticket headers (fieldvu.field_tickets) last synced ${when(fv.last_sync)}${stale(fv.last_sync, 3 * HOUR)}.`,
    });
  }

  const [paycom] = (await one(pool, `SELECT MAX(synced_at) AS last_sync FROM paycom.employees`)) || [];
  if (paycom?.last_sync) {
    facts.push({ source: 'paycom', line: `Paycom employee master (nightly): last sync ${when(paycom.last_sync)}${stale(paycom.last_sync, 30 * HOUR)}.` });
  }

  const [ramp] = (await one(pool, `SELECT MAX(synced_at) AS last_sync FROM ramp.business`)) || [];
  if (ramp?.last_sync) {
    facts.push({ source: 'ramp', line: `Ramp (nightly): last sync ${when(ramp.last_sync)}${stale(ramp.last_sync, 30 * HOUR)}.` });
  }

  return facts;
}

/** The DATA FRESHNESS prompt block, limited to the sources this user may use. */
async function promptBlock(pool, access = null) {
  if (Date.now() - cache.at > CACHE_MS) {
    cache = { at: Date.now(), facts: await collect(pool).catch(() => []) };
  }
  const lines = cache.facts.filter((f) => !access || access.has(f.source)).map((f) => `- ${f.line}`);
  if (!lines.length) return '';
  return [
    `=== DATA FRESHNESS (checked ${businessTime.nowLabel(new Date(cache.at))}) ===`,
    ...lines,
    'Use these times whenever a user asks how current a source is, why data looks old, or whether a sync is behind: quote them, never say you cannot see sync status. Before answering from a source marked STALE or FAILING, say so. You cannot run or speed up a sync; when one is behind or failing, offer to tell nBrain with notify_nbrain.',
  ].join('\n');
}

module.exports = { promptBlock, collect };
