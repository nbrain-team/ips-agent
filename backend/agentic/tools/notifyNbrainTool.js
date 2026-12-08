/**
 * notify_nbrain — tell the nBrain team (who build and run this platform) about
 * a data problem, bug or request, from inside the chat.
 *
 * Oct 22-29, 2026: users asked the agent to "alert nBrain that emails are
 * stale", to refresh a sync and to add a dashboard tab; it could only say it
 * had no way to reach anyone. Every notice is written to the failure inbox on
 * /admin/ops (source 'user_report'), and emailed when a sending mailbox is set:
 * API_MONITOR_FROM_MAILBOX (Graph Mail.Send), to NBRAIN_NOTIFY_EMAILS.
 */
const msGraph = require('../services/msGraph');
const { recordFailure } = require('../services/ingestFailures');

const KINDS = {
  data_issue: 'Data issue',
  bug: 'Bug',
  feature_request: 'Feature request',
  feedback: 'Feedback',
};

const escapeHtml = (s) =>
  String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function recipients() {
  return (process.env.NBRAIN_NOTIFY_EMAILS || 'danny@nbrain.ai')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

module.exports = {
  name: 'notify_nbrain',
  description: `Send a notice to the nBrain team, who build and maintain this AI platform and its data connections.

WHEN TO USE: the user asks you to tell, alert, flag or email nBrain; a sync is stale or failing and the user wants it fixed; a connector is missing data the user needs; something in the platform is broken; or the user asks for a platform change you cannot make (a new tab, a new data source, a new capability).
Confirm what you will send in one line, then send it. Do not use it for questions you can answer yourself.

Write the summary and details for an engineer who was not in the chat: what the user tried, what happened or what is missing, and any dates, sources or record numbers involved.`,
  category: 'actions',
  requiresApproval: false,
  parameters: {
    type: 'object',
    properties: {
      kind: { type: 'string', enum: Object.keys(KINDS), description: 'What this is.' },
      summary: { type: 'string', description: 'One line, under 120 characters.' },
      details: { type: 'string', description: 'What the user needs, what happened, and the dates, sources or records involved.' },
    },
    required: ['kind', 'summary'],
  },
  async execute(params, context) {
    const kind = KINDS[params.kind] ? params.kind : 'feedback';
    const summary = String(params.summary || '').trim().slice(0, 200);
    if (!summary) return { success: false, error: 'summary is required', confidence: 0 };
    const details = String(params.details || '').trim().slice(0, 4000);
    const reporter = context.userEmail || `user #${context.userId || '?'}`;

    await recordFailure(context.dbPool, {
      source: 'user_report',
      reference: `${KINDS[kind]}: ${summary}`,
      error: details || summary,
      detail: { kind, reporter, session_id: context.sessionId || null },
    });

    const from = process.env.API_MONITOR_FROM_MAILBOX;
    const to = recipients();
    let emailed = false;
    let emailNote = '';
    if (!from || !msGraph.isConfigured()) {
      emailNote = 'Email is not set up on this platform yet, so nBrain will see it on the admin Ops page rather than by email.';
    } else {
      try {
        await msGraph.sendMail({
          from,
          to,
          subject: `[IPS AI] ${KINDS[kind]}: ${summary}`,
          html: `<div style="font-family:Segoe UI,Arial,sans-serif;font-size:14px;color:#222;max-width:640px">
            <p><b>${escapeHtml(KINDS[kind])}</b> reported from the IPS AI chat by ${escapeHtml(reporter)}${context.sessionId ? ` (chat #${escapeHtml(context.sessionId)})` : ''}.</p>
            <p style="font-weight:600">${escapeHtml(summary)}</p>
            ${details ? `<p style="white-space:pre-wrap">${escapeHtml(details)}</p>` : ''}
            <p style="color:#777;font-size:12px;margin-top:24px">Also listed under Ops → failures on the IPS AI platform.</p>
          </div>`,
        });
        emailed = true;
      } catch (err) {
        console.warn(`[notify_nbrain] email failed: ${err.message}`);
        emailNote = 'The email could not be sent, so nBrain will see it on the admin Ops page instead.';
      }
    }

    return {
      success: true,
      data: { kind, summary, emailed, recipients: emailed ? to : [], note: emailNote || null },
      summary: emailed ? `Sent to nBrain (${to.join(', ')})` : 'Recorded for nBrain on the admin Ops page',
      confidence: 0.95,
      source_type: 'task_system',
    };
  },
};
