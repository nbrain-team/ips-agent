/**
 * dataAccess — per-user data-source permissions.
 *
 * One permission per database / API. An admin grants them in User
 * management; the agent enforces them in three places:
 *   - tools: a tool is offered and runnable only if the user holds at least
 *     one of the sources it reads (toolAllowed)
 *   - SQL: the tables offered to the SQL writer are filtered, and every base
 *     table a generated statement reads (found by EXPLAIN, so views count as
 *     the tables behind them) must belong to a granted source
 *     (assertStatementAllowed)
 *   - knowledge-base search: transcripts and the rest of the knowledge base
 *     are filtered separately (searchScope)
 *
 * `allowed` is a Set of source keys, or null for "every source" (admins,
 * users with no restriction row, and calls with no user such as the channel
 * API — the behavior before permissions existed).
 */

const SOURCES = [
  { key: 'billing', label: 'IPS Billing platform', group: 'Databases', description: 'Field tickets, invoices, customers, exceptions and crews (ips_cb).', configured: (c) => !!c.billingDbPool },
  { key: 'sap_b1', label: 'SAP Business One', group: 'Databases', description: 'SAP B1 history, 2017 to July 31, 2026: tickets, receivables, payables, payments, general ledger.', configured: () => mod('./sapB1History').isConfigured() },
  { key: 'sap_s4', label: 'SAP S/4HANA', group: 'Databases', description: 'SAP S/4HANA from August 1, 2026 onward.', configured: () => mod('./sapS4Sync').isConfigured() },
  { key: 'fieldvu', label: 'FieldVu', group: 'Business systems', description: 'FieldVu Cloud live API and synced field tickets.', configured: () => mod('./fieldvu').isConfigured() },
  { key: 'paycom', label: 'Paycom', group: 'Business systems', description: 'Employee master (title, department, manager, dates) and time punches.', configured: () => mod('./paycomSync').isConfigured() },
  { key: 'motive', label: 'Motive GPS', group: 'Business systems', description: 'Vehicle GPS, driving periods and vehicle assignments.', configured: (c) => !!c.billingDbPool },
  { key: 'kpa', label: 'KPA Flex', group: 'Business systems', description: 'JSA safety forms.', configured: (c) => !!c.billingDbPool },
  { key: 'fleetio', label: 'Fleetio', group: 'Business systems', description: 'Fleet vehicles, inspections and assignments.', configured: (c) => !!c.billingDbPool },
  { key: 'ramp', label: 'Ramp', group: 'Business systems', description: 'Card spend, vendors, bills and reimbursements.', configured: () => mod('./rampSync').isConfigured() },
  { key: 'email', label: 'Email', group: 'Microsoft 365', description: "The user's own synced mailbox, including attachments.", configured: () => mod('./msGraph').isConfigured() },
  { key: 'calendar', label: 'Calendar', group: 'Microsoft 365', description: "The user's own calendar.", configured: () => mod('./msGraph').isConfigured() },
  { key: 'files', label: 'OneDrive / SharePoint', group: 'Microsoft 365', description: "The user's own OneDrive and the SharePoint files they can open.", configured: () => mod('./msGraph').isConfigured() },
  { key: 'transcripts', label: 'Meeting transcripts', group: 'Knowledge', description: 'Read.ai, Otter and Zoom meetings.', configured: () => true },
  { key: 'knowledge_base', label: 'Knowledge base', group: 'Knowledge', description: 'ipsaecorp.com content, SOPs, safety manuals and uploaded documents.', configured: () => true },
];

const SOURCE_KEYS = new Set(SOURCES.map((s) => s.key));

function mod(path) {
  try {
    return require(path);
  } catch (_e) {
    return { isConfigured: () => false };
  }
}

// Tables only an admin reads through SQL. Mail is reachable for everyone
// else through search_user_emails, which scopes to the user's own mailbox.
const ADMIN_ONLY = '__admin_only__';

// Tool → sources it reads. A tool is usable with ANY one of them; the SQL and
// search layers then narrow to the granted ones. Tools not listed read no
// business data (create_document, create_task, list_data_sources, ...).
const TOOL_SOURCES = {
  query_operational_database: ['sap_b1', 'sap_s4', 'fieldvu', 'ramp', 'paycom', 'transcripts'],
  query_billing_database: ['billing', 'motive', 'kpa', 'paycom', 'fleetio'],
  export_query_result: ['sap_b1', 'sap_s4', 'fieldvu', 'ramp', 'paycom', 'transcripts', 'billing', 'motive', 'kpa', 'fleetio'],
  query_fieldvu: ['fieldvu'],
  search_user_emails: ['email'],
  search_calendar: ['calendar'],
  search_files: ['files'],
  hybrid_search: ['knowledge_base', 'transcripts'],
  vector_search: ['knowledge_base', 'transcripts'],
};

// Mail and other people's chats: closed to every generated statement, admins
// and the Ingram Brain included. search_user_emails applies the mailbox rules.
const NEVER_IN_SQL = new Set([
  'ms_emails', 'ms_email_attachments', 'agent_chat_messages', 'agent_chat_sessions',
  'agent_traces', 'agent_memories', 'agent_artifacts', 'agent_feedback',
]);

const BILLING_TABLE_SOURCES = {
  gps_snapshots: 'motive',
  motive_driving_periods: 'motive',
  motive_driver_writebacks: 'motive',
  motive_writeback_groups: 'motive',
  employee_vehicle_map: 'motive',
  vehicle_home_anchors: 'motive',
  gps_exempt_employees: 'motive',
  gps_backfill_log: 'motive',
  jsa_records: 'kpa',
  paycom_time_entries: 'paycom',
  payroll_truth: 'paycom',
  payroll_dsr_truth: 'paycom',
  payroll_day_timelines: 'paycom',
  fleetio_vehicles: 'fleetio',
  fleetio_inspections: 'fleetio',
  fleetio_vehicle_assignments: 'fleetio',
  user_roles: ADMIN_ONLY,
};

const PRIMARY_SCHEMA_SOURCES = {
  sap_b1: ['sap_b1'],
  sap_s4: ['sap_s4'],
  // sap.* views union B1 and S/4 rows.
  sap: ['sap_b1', 'sap_s4'],
  fieldvu: ['fieldvu'],
  ramp: ['ramp'],
  paycom: ['paycom'],
};

const PRIMARY_PUBLIC_SOURCES = {
  meeting_transcripts: ['transcripts'],
  website_content: ['knowledge_base', 'transcripts'],
  ms_emails: [ADMIN_ONLY],
  ms_mailboxes: [ADMIN_ONLY],
  ms_email_attachments: [ADMIN_ONLY],
};

/**
 * Sources a table belongs to; the user needs ALL of them. An empty list
 * means the table is not business data governed by a permission.
 */
function tableSources(sourceTag, schema, table) {
  if (/auth/i.test(schema)) return [ADMIN_ONLY];
  if (sourceTag === 'billing') {
    return [BILLING_TABLE_SOURCES[table] || 'billing'];
  }
  if (PRIMARY_SCHEMA_SOURCES[schema]) return PRIMARY_SCHEMA_SOURCES[schema];
  if (schema === 'public' && PRIMARY_PUBLIC_SOURCES[table]) return PRIMARY_PUBLIC_SOURCES[table];
  return [];
}

function splitName(name) {
  const clean = String(name).replace(/"/g, '');
  const idx = clean.indexOf('.');
  return idx === -1 ? { schema: 'public', table: clean } : { schema: clean.slice(0, idx), table: clean.slice(idx + 1) };
}

function tableAllowed(allowed, sourceTag, qualifiedName) {
  if (!allowed) return true;
  const { schema, table } = splitName(qualifiedName);
  return tableSources(sourceTag, schema, table).every((k) => allowed.has(k));
}

function toolAllowed(allowed, toolName) {
  if (!allowed) return true;
  const needs = TOOL_SOURCES[toolName];
  if (!needs) return true;
  return needs.some((k) => allowed.has(k));
}

function labelOf(key) {
  return SOURCES.find((s) => s.key === key)?.label || key;
}

function deniedLabels(allowed) {
  if (!allowed) return [];
  return SOURCES.filter((s) => !allowed.has(s.key)).map((s) => s.label);
}

/** Normalize an admin-submitted list: null = every source, else known keys only. */
function normalizeSources(input) {
  if (input === null || input === undefined) return null;
  if (!Array.isArray(input)) throw new Error('data_sources must be an array or null');
  const bad = input.filter((k) => !SOURCE_KEYS.has(k));
  if (bad.length) throw new Error(`Unknown data source: ${bad.join(', ')}`);
  return [...new Set(input)];
}

/** The user's grant list as stored: null = every source. Admins always get null. */
async function loadUserSources(dbPool, user) {
  if (!user || user.role === 'admin') return null;
  try {
    const res = await dbPool.query('SELECT sources FROM user_data_access WHERE user_id = $1', [user.id]);
    return res.rowCount ? res.rows[0].sources : null;
  } catch (_e) {
    // Migration 052 not applied yet: keep the pre-permission behavior.
    return null;
  }
}

/** The Set the agent checks against, from req.user (null = every source). */
function allowedSet(user) {
  if (!user || user.role === 'admin') return null;
  return Array.isArray(user.data_sources) ? new Set(user.data_sources) : null;
}

/**
 * Every base table a statement reads, from the planner. Views and CTEs are
 * expanded, so a view over a restricted table counts as that table.
 */
function relationsInPlan(plan) {
  const found = new Set();
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (node['Relation Name']) found.add(`${node.Schema || 'public'}.${node['Relation Name']}`);
    for (const child of node.Plans || []) walk(child);
  };
  walk(plan);
  return [...found];
}

/**
 * Throw when the statement reads a table outside the user's grants. Runs on
 * the caller's client so it shares the READ ONLY transaction.
 */
async function assertStatementAllowed(client, body, sourceTag, allowed) {
  const res = await client.query(`EXPLAIN (VERBOSE, FORMAT JSON) ${body}`);
  const plan = res.rows[0]?.['QUERY PLAN']?.[0]?.Plan;
  const blocked = new Set();
  for (const rel of relationsInPlan(plan)) {
    const { schema, table } = splitName(rel);
    if (sourceTag !== 'billing' && schema === 'public' && NEVER_IN_SQL.has(table)) {
      const err = new Error('Access denied: mail and private chats cannot be read with a database query. Use search_user_emails for email.');
      err.accessDenied = true;
      throw err;
    }
    if (!allowed) continue;
    for (const key of tableSources(sourceTag, schema, table)) {
      if (!allowed.has(key)) blocked.add(key);
    }
  }
  if (blocked.size) {
    const names = [...blocked].map((k) => (k === ADMIN_ONLY ? 'admin-only tables' : labelOf(k)));
    const err = new Error(
      `Access denied: answering this needs ${names.join(', ')}, which this account does not have permission to use. An IPS admin can grant it in User management.`
    );
    err.accessDenied = true;
    throw err;
  }
}

/**
 * Which knowledge-base rows a user may search: website_content holds the
 * knowledge base and the meeting-transcript chunks side by side.
 */
function searchScope(allowed) {
  if (!allowed) return { transcripts: true, knowledgeBase: true };
  return { transcripts: allowed.has('transcripts'), knowledgeBase: allowed.has('knowledge_base') };
}

function catalog(ctx = {}) {
  return SOURCES.map((s) => {
    let configured = false;
    try {
      configured = !!s.configured(ctx);
    } catch (_e) {
      configured = false;
    }
    return { key: s.key, label: s.label, group: s.group, description: s.description, configured };
  });
}

module.exports = {
  SOURCES,
  SOURCE_KEYS,
  TOOL_SOURCES,
  tableSources,
  tableAllowed,
  toolAllowed,
  labelOf,
  deniedLabels,
  normalizeSources,
  loadUserSources,
  allowedSet,
  relationsInPlan,
  assertStatementAllowed,
  searchScope,
  catalog,
};
