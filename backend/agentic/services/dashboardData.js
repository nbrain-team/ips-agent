/**
 * dashboardData — read-only snapshot queries behind the dashboard pages.
 *
 * One function per dashboard, each returning plain JSON. Results are shared
 * by every viewer (no per-user rows), so each is cached for ten minutes; the
 * route decides who may see which dashboard from their data-source grants.
 *
 * Every section is best-effort: a failing source returns null for that section
 * instead of failing the page.
 *
 * Ledger rules (ipsDomainKnowledge.js, migrations 041-050):
 *   - P&L comes from sap.gl_lines (B1 before Aug 1 2026, S/4 after), closing
 *     entries excluded. Revenue = -SUM(amount) on account_class 'revenue'.
 *   - Profit-center profit = revenue minus expense accounts for that division
 *     and location (rule 041, Brittney's reports); allocation lines are left
 *     out everywhere since they net to zero company-wide.
 *   - Balances (cash, AR, AP) come from S/4 only, including the 07-31
 *     migration postings. Cash = accounts 100000-100299.
 *   - S/4 net billing = F2 - G2, cancelled and TMP documents excluded.
 */
const businessTime = require('../config/businessTime');

const CACHE_MS = 10 * 60000;
const cache = new Map();

const DIVISIONS = {
  100: 'Electrical',
  200: 'Powerline',
  300: 'Midland Overhead',
  400: 'Hydrovac',
  500: 'Division 500',
  600: 'Hobbs Overhead',
  800: 'Automation & Fiber',
  900: 'Corporate',
  2200: 'El Paso Overhead',
};
const LOCATIONS = {
  HOB: 'Hobbs', MID: 'Midland', AND: 'Andrews', LBK: 'Lubbock', ELP: 'El Paso', DAL: 'Dallas', LOV: 'Lovington', CORP: 'Corporate',
};

const n = (v) => (v == null ? null : Number(v));
const round = (v) => (v == null ? null : Math.round(Number(v)));

async function q(pool, sql, params = []) {
  const res = await pool.query(sql, params);
  return res.rows;
}

/** Runs a section; logs and returns null if it fails. */
async function section(name, fn) {
  try {
    return await fn();
  } catch (err) {
    console.error(`[Dashboards] ${name} failed:`, err.message);
    return null;
  }
}

/** Runs queries one after another; the billing database is a small instance shared with the billing platform. */
async function inSequence(tasks) {
  const out = [];
  for (const task of tasks) out.push(await task());
  return out;
}

/**
 * Ten-minute cache. After it expires the last good result is still served
 * while a refresh runs, so only the very first viewer waits on the queries.
 */
function cached(key, fn) {
  const hit = cache.get(key);
  if (hit && hit.expires > Date.now()) return hit.promise;
  const promise = fn().then(
    (value) => {
      cache.set(key, { promise: Promise.resolve(value), value, expires: Date.now() + CACHE_MS });
      return value;
    },
    (err) => {
      if (hit?.value !== undefined) cache.set(key, { promise: Promise.resolve(hit.value), value: hit.value, expires: Date.now() + 60000 });
      else cache.delete(key);
      throw err;
    }
  );
  if (hit?.value !== undefined) {
    cache.set(key, { ...hit, expires: Date.now() + CACHE_MS });
    promise.catch(() => {});
    return Promise.resolve(hit.value);
  }
  cache.set(key, { promise, expires: Date.now() + CACHE_MS });
  return promise;
}

function addMonths(ym, k) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + k, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** Monday-start week keys (YYYY-MM-DD), oldest first, matching date_trunc('week', ...) in UTC. */
function lastWeeks(count, at = new Date()) {
  const monday = new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));
  monday.setUTCDate(monday.getUTCDate() - ((monday.getUTCDay() + 6) % 7));
  const out = [];
  for (let i = count - 1; i >= 0; i -= 1) out.push(new Date(monday.getTime() - i * 7 * 86400000).toISOString().slice(0, 10));
  return out;
}

/** Calendar days ending today (business zone), oldest first. */
function lastDays(count, today) {
  const end = new Date(`${today}T00:00:00Z`);
  const out = [];
  for (let i = count - 1; i >= 0; i -= 1) out.push(new Date(end.getTime() - i * 86400000).toISOString().slice(0, 10));
  return out;
}

function monthRange(from, to) {
  const out = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) out.push(m);
  return out;
}

function divisionName(code) {
  return DIVISIONS[code] || (code ? `Division ${code}` : 'Unassigned');
}

function profitCenterName(division, location) {
  const loc = LOCATIONS[location] || location;
  if (!division) return 'Unassigned';
  if (!loc || location === 'CORP') return divisionName(division);
  return `${divisionName(division)} · ${loc}`;
}

/** A month is probably still being posted when revenue is under 75% of the prior three months' average. */
function looksUnclosed(values, index) {
  const prior = values.slice(Math.max(0, index - 3), index).filter((v) => v != null && v > 0);
  if (!prior.length || values[index] == null) return false;
  const avg = prior.reduce((a, b) => a + b, 0) / prior.length;
  return values[index] < avg * 0.75;
}

// ------------------------------------------------------------------ financials
async function financials(pool) {
  return cached('financials', async () => {
    const today = businessTime.todayISO();
    const current = today.slice(0, 7);
    const first = addMonths(current, -13);
    const months = monthRange(first, current);

    const rows = await q(pool, `
      SELECT to_char(date_trunc('month', posting_date), 'YYYY-MM') AS month,
             division, location,
             -SUM(amount) FILTER (WHERE account_class = 'revenue') AS revenue,
             SUM(amount) FILTER (WHERE account_class = 'expense') AS expenses
        FROM sap.gl_lines
       WHERE NOT is_period_close
         AND account_class IN ('revenue', 'expense')
         AND posting_date >= $1::date AND posting_date <= $2::date
       GROUP BY 1, 2, 3`, [`${first}-01`, today]);

    const company = Object.fromEntries(months.map((m) => [m, { revenue: 0, expenses: 0 }]));
    const centers = {};
    for (const r of rows) {
      const rev = n(r.revenue) || 0;
      const exp = n(r.expenses) || 0;
      if (company[r.month]) {
        company[r.month].revenue += rev;
        company[r.month].expenses += exp;
      }
      if (!r.division) continue;
      const id = `${r.division}${r.location || ''}`;
      centers[id] = centers[id] || { id, division: r.division, location: r.location, name: profitCenterName(r.division, r.location), months: {} };
      const cm = centers[id].months[r.month] || { revenue: 0, expenses: 0 };
      cm.revenue += rev;
      cm.expenses += exp;
      centers[id].months[r.month] = cm;
    }

    const revenueSeries = months.map((m) => company[m].revenue);
    const lastFull = addMonths(current, -1);
    const lastFullIdx = months.indexOf(lastFull);
    const lastFullUnclosed = looksUnclosed(revenueSeries, lastFullIdx);
    const reportMonth = lastFullUnclosed ? addMonths(lastFull, -1) : lastFull;
    const prevMonth = addMonths(reportMonth, -1);

    const trend = months.map((m) => {
      const { revenue, expenses } = company[m];
      return {
        month: m,
        revenue: round(revenue),
        expenses: round(expenses),
        net: round(revenue - expenses),
        margin: revenue ? (revenue - expenses) / revenue : null,
        partial: m === current || (m === lastFull && lastFullUnclosed),
      };
    });

    const trailing = [reportMonth, prevMonth, addMonths(reportMonth, -2)];
    const profitCenters = Object.values(centers)
      .map((c) => {
        const get = (m) => c.months[m] || { revenue: 0, expenses: 0 };
        const cur = get(reportMonth);
        const prev = get(prevMonth);
        const t3 = trailing.map(get).reduce((a, b) => ({ revenue: a.revenue + b.revenue, expenses: a.expenses + b.expenses }), { revenue: 0, expenses: 0 });
        return {
          id: c.id,
          name: c.name,
          division: c.division,
          location: c.location,
          revenue: round(cur.revenue),
          revenue_prev: round(prev.revenue),
          expenses: round(cur.expenses),
          net: round(cur.revenue - cur.expenses),
          margin: cur.revenue ? (cur.revenue - cur.expenses) / cur.revenue : null,
          margin_3mo: t3.revenue ? (t3.revenue - t3.expenses) / t3.revenue : null,
          trend: months.slice(-12).map((m) => (c.months[m] ? round(c.months[m].revenue) : null)),
        };
      })
      .filter((c) => c.revenue || c.expenses)
      .sort((a, b) => (b.revenue || 0) - (a.revenue || 0) || (b.expenses || 0) - (a.expenses || 0));

    const divisions = {};
    for (const c of profitCenters) {
      const d = divisions[c.division] || { division: c.division, name: divisionName(c.division), revenue: 0, expenses: 0 };
      d.revenue += c.revenue || 0;
      d.expenses += c.expenses || 0;
      divisions[c.division] = d;
    }

    const [topExpenses, mtdRow] = await Promise.all([
      section('financials.top_expenses', () => q(pool, `
        SELECT gl_account, MAX(gl_account_name) AS name, SUM(amount) AS amount
          FROM sap.gl_lines
         WHERE account_class = 'expense' AND NOT is_period_close
           AND posting_date >= $1::date AND posting_date < ($1::date + interval '1 month')
         GROUP BY 1 ORDER BY 3 DESC LIMIT 12`, [`${reportMonth}-01`])),
      section('financials.mtd', () => q(pool, `SELECT MAX(posting_date)::text AS through FROM sap.gl_lines WHERE posting_date >= $1::date`, [`${current}-01`])),
    ]);

    const rep = company[reportMonth] || { revenue: 0, expenses: 0 };
    const prev = company[prevMonth] || { revenue: 0, expenses: 0 };
    return {
      months,
      report_month: reportMonth,
      prev_month: prevMonth,
      current_month: current,
      partial_month: lastFullUnclosed ? { month: lastFull, revenue: round(company[lastFull].revenue) } : null,
      kpis: {
        revenue: round(rep.revenue),
        revenue_prev: round(prev.revenue),
        expenses: round(rep.expenses),
        net: round(rep.revenue - rep.expenses),
        margin: rep.revenue ? (rep.revenue - rep.expenses) / rep.revenue : null,
        margin_prev: prev.revenue ? (prev.revenue - prev.expenses) / prev.revenue : null,
        revenue_ytd: round(months.filter((m) => m.startsWith(reportMonth.slice(0, 4)) && m <= reportMonth).reduce((a, m) => a + company[m].revenue, 0)),
        revenue_mtd: round(company[current].revenue),
        mtd_through: mtdRow?.[0]?.through || null,
      },
      trend,
      divisions: Object.values(divisions)
        .map((d) => ({ ...d, revenue: round(d.revenue), expenses: round(d.expenses), net: round(d.revenue - d.expenses), margin: d.revenue ? (d.revenue - d.expenses) / d.revenue : null }))
        .sort((a, b) => b.revenue - a.revenue),
      profit_centers: profitCenters,
      top_expenses: (topExpenses || []).map((e) => ({ account: e.gl_account, name: e.name, amount: round(e.amount) })),
    };
  });
}

// ------------------------------------------------------------------ cash, receivables, payables (S/4)
async function receivables(pool) {
  return cached('receivables', async () => {
    const today = businessTime.todayISO();
    const current = today.slice(0, 7);
    const s4Months = monthRange('2026-08', current);
    const monthEnds = s4Months.map((m) => (m === current ? today : lastDay(m)));

    const [aging, topAr, topAp, arTrend, cash, billing, billed90, sync] = await Promise.all([
      section('receivables.aging', () => q(pool, `
        SELECT side, COUNT(*)::int AS items, SUM(amount) AS total,
               SUM(amount) FILTER (WHERE $1::date - document_date <= 30) AS d0_30,
               SUM(amount) FILTER (WHERE $1::date - document_date BETWEEN 31 AND 60) AS d31_60,
               SUM(amount) FILTER (WHERE $1::date - document_date BETWEEN 61 AND 90) AS d61_90,
               SUM(amount) FILTER (WHERE $1::date - document_date BETWEEN 91 AND 120) AS d91_120,
               SUM(amount) FILTER (WHERE $1::date - document_date > 120) AS d120
          FROM sap.ar_ap_items WHERE is_open GROUP BY side`, [today])),
      section('receivables.top_ar', () => q(pool, `
        SELECT business_partner, MAX(partner_name) AS name, SUM(amount) AS total,
               SUM(amount) FILTER (WHERE $1::date - document_date > 90) AS over_90,
               COUNT(*)::int AS items, MIN(document_date)::text AS oldest
          FROM sap.ar_ap_items WHERE is_open AND side = 'AR'
         GROUP BY 1 HAVING SUM(amount) > 0 ORDER BY 3 DESC LIMIT 15`, [today])),
      section('receivables.top_ap', () => q(pool, `
        SELECT business_partner, MAX(partner_name) AS name, SUM(amount) AS total,
               SUM(amount) FILTER (WHERE $1::date - document_date > 60) AS over_60,
               COUNT(*)::int AS items
          FROM sap.ar_ap_items WHERE is_open AND side = 'AP'
         GROUP BY 1 HAVING SUM(amount) > 0 ORDER BY 3 DESC LIMIT 12`, [today])),
      section('receivables.ar_trend', () => q(pool, `
        SELECT d::text AS as_of,
               (SELECT SUM(amount) FROM sap.ar_ap_items
                 WHERE side = 'AR' AND posting_date <= d AND (clearing_date IS NULL OR clearing_date > d)) AS ar,
               (SELECT SUM(amount) FROM sap.ar_ap_items
                 WHERE side = 'AP' AND posting_date <= d AND (clearing_date IS NULL OR clearing_date > d)) AS ap
          FROM unnest($1::date[]) AS d`, [monthEnds])),
      section('receivables.cash', () => q(pool, `
        SELECT d::text AS as_of,
               (SELECT SUM(amount_in_company_code_currency) FROM sap_s4.journal_entry_items j
                 WHERE j.ledger = '0L' AND j.company_code = '1710'
                   AND j.gl_account BETWEEN '100000' AND '100299' AND j.posting_date <= d) AS cash
          FROM unnest($1::date[]) AS d
         WHERE EXISTS (SELECT 1 FROM sap_s4.tenant t WHERE t.id AND t.environment = 'production')`, [['2026-07-31', ...monthEnds]])),
      section('receivables.billing', () => q(pool, `
        SELECT to_char(date_trunc('month', billing_document_date), 'YYYY-MM') AS month,
               SUM(net_amount) FILTER (WHERE billing_document_type = 'F2') AS invoiced,
               SUM(net_amount) FILTER (WHERE billing_document_type = 'G2') AS credited,
               COUNT(DISTINCT billing_document) FILTER (WHERE billing_document_type = 'F2')::int AS invoices
          FROM sap_s4.billing_document_items
         WHERE NOT billing_document_is_cancelled AND billing_document NOT LIKE 'TMP%'
           AND billing_document_type IN ('F2', 'G2') AND billing_document_date >= DATE '2026-08-01'
         GROUP BY 1 ORDER BY 1`)),
      section('receivables.billed_90', () => q(pool, `
        SELECT b.sold_to_party AS customer, MAX(c.customer_name) AS name,
               SUM(CASE WHEN b.billing_document_type = 'G2' THEN -b.net_amount ELSE b.net_amount END) AS net,
               SUM(CASE WHEN b.billing_document_type = 'G2' THEN -b.gross_amount ELSE b.gross_amount END) AS gross
          FROM sap_s4.billing_document_items b
          LEFT JOIN sap_s4.customers c ON c.customer = b.sold_to_party
         WHERE NOT b.billing_document_is_cancelled AND b.billing_document NOT LIKE 'TMP%'
           AND b.billing_document_type IN ('F2', 'G2')
           AND b.billing_document_date > $1::date - 90 AND b.billing_document_date <= $1::date
         GROUP BY 1 ORDER BY 3 DESC`, [today])),
      section('receivables.sync', () => q(pool, `SELECT MAX(last_run_at) AS last_run FROM sap_s4.sync_state`)),
    ]);

    const side = (s) => (aging || []).find((r) => r.side === s) || null;
    const shapeAging = (r) => (r ? {
      items: r.items,
      total: round(r.total),
      buckets: [
        { label: '0–30 days', amount: round(r.d0_30) || 0 },
        { label: '31–60 days', amount: round(r.d31_60) || 0 },
        { label: '61–90 days', amount: round(r.d61_90) || 0 },
        { label: '91–120 days', amount: round(r.d91_120) || 0 },
        { label: '120+ days', amount: round(r.d120) || 0 },
      ],
    } : null);

    const ar = shapeAging(side('AR'));
    const gross90 = (billed90 || []).reduce((a, r) => a + (n(r.gross) || 0), 0);
    return {
      as_of: today,
      synced_at: sync?.[0]?.last_run || null,
      ar,
      ap: shapeAging(side('AP')),
      dso: ar && gross90 ? Math.round((ar.total / gross90) * 90) : null,
      cash: (cash || []).map((r) => ({ as_of: r.as_of, cash: round(r.cash) })),
      balances: (arTrend || []).map((r) => ({ as_of: r.as_of, ar: round(r.ar), ap: round(r.ap) })),
      top_ar: (topAr || []).map((r) => ({ id: r.business_partner, name: r.name || r.business_partner, total: round(r.total), over_90: round(r.over_90) || 0, items: r.items, oldest: r.oldest })),
      top_ap: (topAp || []).map((r) => ({ id: r.business_partner, name: r.name || r.business_partner, total: round(r.total), over_60: round(r.over_60) || 0, items: r.items })),
      billing: (billing || []).map((r) => ({ month: r.month, net: round((n(r.invoiced) || 0) - (n(r.credited) || 0)), credited: round(r.credited) || 0, invoices: r.invoices })),
      top_billed: (billed90 || []).slice(0, 10).map((r) => ({ id: r.customer, name: r.name || r.customer, net: round(r.net) })),
      billed_90: round((billed90 || []).reduce((a, r) => a + (n(r.net) || 0), 0)),
    };
  });
}

function lastDay(ym) {
  const [y, m] = ym.split('-').map(Number);
  return new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
}

// ------------------------------------------------------------------ field tickets (FieldVu + billing platform)
const FV_LIVE = `status NOT IN ('Deleted', 'Reversal', 'Reversed')`;

async function fieldvuTickets(pool) {
  return cached('fieldvu', async () => {
    const today = businessTime.todayISO();
    const [status, daily, awaiting, customers, sync] = await Promise.all([
      q(pool, `
        SELECT status, COUNT(*)::int AS tickets, SUM(ticket_total) AS value
          FROM fieldvu.field_tickets WHERE ticket_date > $1::date - 30 AND ticket_date <= $1::date
         GROUP BY 1 ORDER BY 2 DESC`, [today]),
      q(pool, `
        SELECT d::date::text AS day, COUNT(t.doc_num)::int AS tickets, COALESCE(SUM(t.ticket_total), 0) AS value
          FROM generate_series($1::date - 59, $1::date, interval '1 day') d
          LEFT JOIN fieldvu.field_tickets t ON t.ticket_date = d::date AND t.${FV_LIVE}
         GROUP BY 1 ORDER BY 1`, [today]),
      q(pool, `
        SELECT CASE WHEN $1::date - ticket_date <= 7 THEN '0–7 days'
                    WHEN $1::date - ticket_date <= 14 THEN '8–14 days'
                    WHEN $1::date - ticket_date <= 30 THEN '15–30 days'
                    ELSE '30+ days' END AS bucket,
               status, COUNT(*)::int AS tickets, SUM(ticket_total) AS value
          FROM fieldvu.field_tickets WHERE status IN ('Submitted', 'Unsubmitted', 'Approving')
         GROUP BY 1, 2`, [today]),
      q(pool, `
        SELECT customer_name AS name, COUNT(*)::int AS tickets, SUM(ticket_total) AS value,
               COUNT(*) FILTER (WHERE status <> 'Approved')::int AS not_approved
          FROM fieldvu.field_tickets
         WHERE ticket_date > $1::date - 30 AND ticket_date <= $1::date AND ${FV_LIVE}
         GROUP BY 1 ORDER BY 3 DESC NULLS LAST LIMIT 12`, [today]),
      q(pool, `SELECT MAX(synced_at) AS synced FROM fieldvu.field_tickets`),
    ]);
    const live = status.filter((s) => !['Deleted', 'Reversal', 'Reversed'].includes(s.status));
    const order = ['0–7 days', '8–14 days', '15–30 days', '30+ days'];
    return {
      synced_at: sync[0]?.synced || null,
      tickets_30d: live.reduce((a, s) => a + s.tickets, 0),
      value_30d: round(live.reduce((a, s) => a + (n(s.value) || 0), 0)),
      approved_30d: live.find((s) => s.status === 'Approved')?.tickets || 0,
      status: status.map((s) => ({ status: s.status, tickets: s.tickets, value: round(s.value) })),
      daily: daily.map((d) => ({ day: d.day, tickets: d.tickets, value: round(d.value) })),
      awaiting: order.map((bucket) => {
        const rows = awaiting.filter((a) => a.bucket === bucket);
        const get = (s) => rows.find((r) => r.status === s) || { tickets: 0, value: 0 };
        return {
          bucket,
          submitted: get('Submitted').tickets + get('Approving').tickets,
          unsubmitted: get('Unsubmitted').tickets,
          value: round(rows.reduce((a, r) => a + (n(r.value) || 0), 0)),
        };
      }),
      customers: customers.map((c) => ({ name: c.name || 'Unknown', tickets: c.tickets, value: round(c.value), not_approved: c.not_approved })),
    };
  });
}

async function billingChecks(billingPool) {
  return cached('billing', async () => {
    const today = businessTime.todayISO();
    const [branches, checks, open, weeklyRows] = await inSequence([
      () => q(billingPool, `
        SELECT branch_code, MAX(branch_name) AS branch_name, COUNT(*)::int AS tickets,
               COUNT(*) FILTER (WHERE status IN ('approved', 'verified'))::int AS approved,
               COUNT(*) FILTER (WHERE status IN ('open', 'submitted'))::int AS pending,
               COUNT(*) FILTER (WHERE status = 'exception')::int AS exception
          FROM ips_cb.field_tickets
         WHERE ticket_date > $1::date - 30 AND ticket_date <= $1::date AND status <> 'cancelled'
         GROUP BY 1 ORDER BY 3 DESC`, [today]),
      () => q(billingPool, `
        SELECT check_type, status, COUNT(*)::int AS n
          FROM ips_cb.field_ticket_verifications
         WHERE ran_at >= now() - interval '30 days'
           AND check_type IN ('gps_match', 'time_card_match', 'jsa_present')
         GROUP BY 1, 2`),
      () => q(billingPool, `
        SELECT e.exception_type, e.priority, COALESCE(t.branch_code, 'Unknown') AS branch_code,
               MAX(t.branch_name) AS branch_name, COUNT(*)::int AS n,
               COUNT(*) FILTER (WHERE e.created_at < now() - interval '14 days')::int AS older_14d
          FROM ips_cb.exceptions e
          LEFT JOIN ips_cb.field_tickets t ON t.id = e.field_ticket_id
         WHERE e.status = 'open'
         GROUP BY 1, 2, 3`),
      () => q(billingPool, `
        SELECT 'opened' AS kind, to_char(date_trunc('week', created_at), 'YYYY-MM-DD') AS week, COUNT(*)::int AS n
          FROM ips_cb.exceptions WHERE created_at >= date_trunc('week', now()) - interval '11 weeks' GROUP BY 2
        UNION ALL
        SELECT 'resolved', to_char(date_trunc('week', resolved_at), 'YYYY-MM-DD'), COUNT(*)::int
          FROM ips_cb.exceptions WHERE resolved_at >= date_trunc('week', now()) - interval '11 weeks' GROUP BY 2`),
    ]);
    const weekly = lastWeeks(12).map((week) => ({
      week,
      opened: weeklyRows.find((r) => r.kind === 'opened' && r.week === week)?.n || 0,
      resolved: weeklyRows.find((r) => r.kind === 'resolved' && r.week === week)?.n || 0,
    }));

    const LABELS = { gps_match: 'GPS matches the job site', time_card_match: 'Time card matches the ticket', jsa_present: 'JSA on file' };
    const checkRows = Object.keys(LABELS).map((type) => {
      const get = (s) => checks.find((c) => c.check_type === type && c.status === s)?.n || 0;
      const pass = get('pass');
      const warning = get('warning');
      const fail = get('fail');
      const checked = pass + warning + fail;
      return { check: type, label: LABELS[type], pass, warning, fail, skipped: get('skipped'), pass_rate: checked ? pass / checked : null };
    });

    const byType = {};
    const byBranch = {};
    for (const r of open) {
      byType[r.exception_type] = byType[r.exception_type] || { type: r.exception_type, label: LABELS[r.exception_type] || r.exception_type, priority: r.priority, open: 0, older_14d: 0 };
      byType[r.exception_type].open += r.n;
      byType[r.exception_type].older_14d += r.older_14d;
      byBranch[r.branch_code] = byBranch[r.branch_code] || { branch_code: r.branch_code, name: r.branch_name || r.branch_code, open: 0, high: 0 };
      byBranch[r.branch_code].open += r.n;
      if (r.priority === 'high') byBranch[r.branch_code].high += r.n;
    }

    return {
      branches: branches.map((b) => ({ ...b, name: b.branch_name || b.branch_code })),
      checks: checkRows,
      exceptions_open: open.reduce((a, r) => a + r.n, 0),
      exceptions_high: open.filter((r) => r.priority === 'high').reduce((a, r) => a + r.n, 0),
      exceptions_by_type: Object.values(byType).sort((a, b) => b.open - a.open),
      exceptions_by_branch: Object.values(byBranch).sort((a, b) => b.open - a.open),
      exceptions_weekly: weekly,
    };
  });
}

// ------------------------------------------------------------------ workforce (Paycom)
async function workforce(pool, billingPool, { hours = true } = {}) {
  const base = await cached('workforce', async () => {
    const today = businessTime.todayISO();
    const first = addMonths(today.slice(0, 7), -11);
    const [byDept, flow, tenure, recent, sync] = await Promise.all([
      q(pool, `
        SELECT department_code, MAX(department_description) AS department, location, COUNT(*)::int AS headcount,
               COUNT(*) FILTER (WHERE hourly_or_salary ILIKE 'h%')::int AS hourly
          FROM paycom.employees WHERE employee_status = 'A'
         GROUP BY 1, 3 ORDER BY 4 DESC`),
      q(pool, `
        SELECT to_char(m, 'YYYY-MM') AS month,
               (SELECT COUNT(*) FROM paycom.employees e
                 WHERE COALESCE(e.rehire_date, e.hire_date) >= m AND COALESCE(e.rehire_date, e.hire_date) < m + interval '1 month')::int AS hires,
               (SELECT COUNT(*) FROM paycom.employees e
                 WHERE e.termination_date >= m AND e.termination_date < m + interval '1 month'
                   AND (e.rehire_date IS NULL OR e.rehire_date < e.termination_date))::int AS terms
          FROM generate_series($1::date, $2::date, interval '1 month') m ORDER BY 1`, [`${first}-01`, `${today.slice(0, 7)}-01`]),
      q(pool, `
        SELECT CASE WHEN $1::date - COALESCE(rehire_date, hire_date) < 90 THEN 'Under 90 days'
                    WHEN $1::date - COALESCE(rehire_date, hire_date) < 365 THEN '90 days – 1 year'
                    WHEN $1::date - COALESCE(rehire_date, hire_date) < 1095 THEN '1–3 years'
                    ELSE '3+ years' END AS bucket, COUNT(*)::int AS n
          FROM paycom.employees WHERE employee_status = 'A' AND COALESCE(rehire_date, hire_date) IS NOT NULL
         GROUP BY 1`, [today]),
      q(pool, `
        (SELECT 'hire' AS kind, employee_name AS name, COALESCE(position_title, business_title) AS title,
                department_description AS department, location, COALESCE(rehire_date, hire_date)::text AS date
           FROM paycom.employees
          WHERE employee_status = 'A' AND COALESCE(rehire_date, hire_date) > $1::date - 30)
        UNION ALL
        (SELECT 'term', employee_name, COALESCE(position_title, business_title), department_description, location, termination_date::text
           FROM paycom.employees
          WHERE employee_status = 'T' AND termination_date > $1::date - 30)
        ORDER BY date DESC LIMIT 60`, [today]),
      q(pool, `SELECT MAX(synced_at) AS synced FROM paycom.employees`),
    ]);
    const headcount = byDept.reduce((a, r) => a + r.headcount, 0);
    const terms12 = flow.reduce((a, r) => a + r.terms, 0);
    const divisions = {};
    for (const r of byDept) {
      const d = divisions[r.department_code] || { code: r.department_code, name: r.department || divisionName(r.department_code), headcount: 0 };
      d.headcount += r.headcount;
      divisions[r.department_code] = d;
    }
    const tenureOrder = ['Under 90 days', '90 days – 1 year', '1–3 years', '3+ years'];
    return {
      synced_at: sync[0]?.synced || null,
      headcount,
      hourly: byDept.reduce((a, r) => a + r.hourly, 0),
      hires_90d: flow.slice(-3).reduce((a, r) => a + r.hires, 0),
      terms_90d: flow.slice(-3).reduce((a, r) => a + r.terms, 0),
      turnover_12mo: headcount ? terms12 / headcount : null,
      divisions: Object.values(divisions).sort((a, b) => b.headcount - a.headcount),
      by_department: byDept.map((r) => ({ code: r.department_code, department: r.department, location: r.location, headcount: r.headcount })),
      flow,
      tenure: tenureOrder.map((b) => ({ bucket: b, n: tenure.find((t) => t.bucket === b)?.n || 0 })),
      recent,
    };
  });
  if (!hours || !billingPool) return { ...base, hours: null };
  const hoursData = await section('workforce.hours', () => timeEntries(billingPool));
  return { ...base, hours: hoursData };
}

const OT_CODES = ['O', 'OT1', 'OT5', 'HOT'];

async function timeEntries(billingPool) {
  return cached('time_entries', async () => {
    const today = businessTime.todayISO();
    // One scan of the last twelve weeks, aggregated here, plus a head count per department.
    const [rows, people] = await inSequence([
      () => q(billingPool, `
        SELECT work_date::text AS day, COALESCE(dept_code, '—') AS dept, earn_code, SUM(hours) AS hours, MAX(pulled_at) AS pulled
          FROM public.paycom_time_entries
         WHERE work_date >= date_trunc('week', $1::date) - interval '11 weeks' AND work_date <= $1::date
         GROUP BY 1, 2, 3`, [today]),
      () => q(billingPool, `
        SELECT COALESCE(dept_code, '—') AS dept, COUNT(DISTINCT employee_id)::int AS employees
          FROM public.paycom_time_entries
         WHERE work_date > $1::date - 30 AND work_date <= $1::date GROUP BY 1`, [today]),
    ]);
    const from30 = lastDays(30, today)[0];
    const weeks = lastWeeks(12, new Date(`${today}T12:00:00Z`));
    const depts = {};
    const codes = {};
    const weekly = Object.fromEntries(weeks.map((w) => [w, { week: w, regular: 0, overtime: 0 }]));
    let through = null;
    let pulled = null;
    for (const r of rows) {
      const h = n(r.hours) || 0;
      const kind = r.earn_code === 'R' ? 'regular' : OT_CODES.includes(r.earn_code) ? 'overtime' : null;
      if (!through || r.day > through) through = r.day;
      if (r.pulled && (!pulled || new Date(r.pulled) > pulled)) pulled = new Date(r.pulled);
      const wk = weeks.filter((w) => w <= r.day).pop();
      if (kind && weekly[wk]) weekly[wk][kind] += h;
      if (r.day < from30) continue;
      codes[r.earn_code] = (codes[r.earn_code] || 0) + h;
      if (!kind) continue;
      depts[r.dept] = depts[r.dept] || { dept: r.dept, name: divisionName(r.dept), regular: 0, overtime: 0 };
      depts[r.dept][kind] += h;
    }
    const byDept = Object.values(depts).sort((a, b) => b.regular - a.regular);
    const reg = byDept.reduce((a, r) => a + r.regular, 0);
    const ot = byDept.reduce((a, r) => a + r.overtime, 0);
    return {
      through,
      pulled_at: pulled,
      regular_30d: round(reg),
      overtime_30d: round(ot),
      ot_share: reg + ot ? ot / (reg + ot) : null,
      by_department: byDept
        .filter((r) => r.regular + r.overtime > 0)
        .map((r) => ({
          ...r,
          employees: people.find((p) => p.dept === r.dept)?.employees || 0,
          regular: round(r.regular),
          overtime: round(r.overtime),
          ot_share: r.regular + r.overtime ? r.overtime / (r.regular + r.overtime) : null,
        })),
      weekly: Object.values(weekly).map((w) => ({ week: w.week, regular: round(w.regular), overtime: round(w.overtime) })),
      codes: Object.entries(codes).map(([code, hours]) => ({ code, hours: round(hours) })).filter((c) => c.hours).sort((a, b) => b.hours - a.hours),
    };
  });
}

// ------------------------------------------------------------------ fleet & safety (Fleetio, Motive, KPA)
const DOWN_STATUSES = /^(hard down|missing|in shop|outsourced)/i;

async function fleetio(billingPool) {
  return cached('fleetio', async () => {
    const today = businessTime.todayISO();
    const [vehicles, daily, coverage] = await inSequence([
      () => q(billingPool, `SELECT vehicle_unit, COALESCE(status_name, 'Unknown') AS status, driver_name FROM ips_cb.fleetio_vehicles`),
      () => q(billingPool, `
        SELECT (submitted_at AT TIME ZONE 'America/Chicago')::date::text AS day, COUNT(*)::int AS n
          FROM ips_cb.fleetio_inspections
         WHERE submitted_at >= ($1::date - 29)::timestamp AT TIME ZONE 'America/Chicago'
         GROUP BY 1`, [today]),
      () => q(billingPool, `
        SELECT COUNT(DISTINCT vehicle_unit)::int AS inspected_7d
          FROM ips_cb.fleetio_inspections WHERE submitted_at >= now() - interval '7 days'`),
    ]);
    const counts = {};
    for (const v of vehicles) counts[v.status] = (counts[v.status] || 0) + 1;
    const status = Object.entries(counts).map(([s, c]) => ({ status: s, n: c })).sort((a, b) => b.n - a.n);
    const active = vehicles.filter((v) => !/^disposal/i.test(v.status));
    const inService = counts['In Service'] || 0;
    const rank = (s) => (/^hard down/i.test(s) ? 0 : /^missing/i.test(s) ? 1 : 2);
    const down = vehicles
      .filter((v) => DOWN_STATUSES.test(v.status))
      .sort((a, b) => rank(a.status) - rank(b.status) || a.status.localeCompare(b.status) || String(a.vehicle_unit).localeCompare(String(b.vehicle_unit)))
      .map((v) => ({ vehicle_unit: v.vehicle_unit, status_name: v.status, driver_name: v.driver_name }));
    const inspected = coverage[0]?.inspected_7d || 0;
    return {
      vehicles: active.length,
      in_service: inService,
      availability: active.length ? inService / active.length : null,
      status,
      down,
      inspections_daily: lastDays(30, today).map((day) => ({ day, inspections: daily.find((r) => r.day === day)?.n || 0 })),
      inspected_7d: inspected,
      inspection_coverage: inService ? Math.min(1, inspected / inService) : null,
    };
  });
}

async function motive(billingPool) {
  return cached('motive', async () => {
    const today = businessTime.todayISO();
    const [daily, top, totals] = await inSequence([
      () => q(billingPool, `
        SELECT (start_ts AT TIME ZONE 'America/Chicago')::date::text AS day,
               ROUND(SUM(distance_mi))::int AS miles, COUNT(DISTINCT vehicle_unit)::int AS vehicles,
               ROUND(SUM(EXTRACT(EPOCH FROM (end_ts - start_ts))) / 3600)::int AS drive_hours
          FROM ips_cb.motive_driving_periods
         WHERE start_ts >= ($1::date - 29)::timestamp AT TIME ZONE 'America/Chicago'
         GROUP BY 1`, [today]),
      () => q(billingPool, `
        SELECT vehicle_unit, MAX(driver_name) AS driver, ROUND(SUM(distance_mi))::int AS miles,
               ROUND(SUM(EXTRACT(EPOCH FROM (end_ts - start_ts))) / 3600, 1) AS drive_hours
          FROM ips_cb.motive_driving_periods
         WHERE start_ts >= now() - interval '7 days'
         GROUP BY 1 ORDER BY 3 DESC NULLS LAST LIMIT 10`),
      () => q(billingPool, `
        SELECT MAX(end_ts) AS latest, COUNT(DISTINCT vehicle_unit)::int AS vehicles_30d, COUNT(DISTINCT driver_name)::int AS drivers_30d
          FROM ips_cb.motive_driving_periods
         WHERE start_ts >= ($1::date - 29)::timestamp AT TIME ZONE 'America/Chicago'`, [today]),
    ]);
    const days = lastDays(30, today).map((day) => daily.find((r) => r.day === day) || { day, miles: 0, vehicles: 0, drive_hours: 0 });
    return {
      latest: totals[0]?.latest || null,
      miles_30d: days.reduce((a, x) => a + (x.miles || 0), 0),
      drive_hours_30d: days.reduce((a, x) => a + (x.drive_hours || 0), 0),
      vehicles_30d: totals[0]?.vehicles_30d || 0,
      drivers_30d: totals[0]?.drivers_30d || 0,
      daily: days,
      top_vehicles: top.map((t) => ({ ...t, drive_hours: n(t.drive_hours) })),
    };
  });
}

async function kpa(billingPool) {
  return cached('kpa', async () => {
    const today = businessTime.todayISO();
    const [daily, forms, sites] = await inSequence([
      () => q(billingPool, `
        SELECT jsa_date::text AS day, COUNT(*)::int AS n FROM ips_cb.jsa_records
         WHERE jsa_date > $1::date - 30 AND jsa_date <= $1::date GROUP BY 1`, [today]),
      () => q(billingPool, `
        SELECT form_name, COUNT(*)::int AS n FROM ips_cb.jsa_records
         WHERE jsa_date > $1::date - 30 AND jsa_date <= $1::date GROUP BY 1 ORDER BY 2 DESC LIMIT 8`, [today]),
      () => q(billingPool, `
        SELECT job_site, COUNT(*)::int AS n FROM ips_cb.jsa_records
         WHERE jsa_date > $1::date - 30 AND jsa_date <= $1::date
           AND job_site IS NOT NULL AND btrim(job_site) !~* '^([0-9]+|none|n/?a)?$'
         GROUP BY 1 ORDER BY 2 DESC LIMIT 10`, [today]),
    ]);
    const days = lastDays(30, today).map((day) => ({ day, jsas: daily.find((r) => r.day === day)?.n || 0 }));
    return {
      jsas_30d: days.reduce((a, x) => a + x.jsas, 0),
      jsas_7d: days.slice(-7).reduce((a, x) => a + x.jsas, 0),
      daily: days,
      forms,
      top_sites: sites,
    };
  });
}

// ------------------------------------------------------------------ card spend (Ramp)
async function spend(pool) {
  return cached('spend', async () => {
    const today = businessTime.todayISO();
    const current = today.slice(0, 7);
    const first = addMonths(current, -12);
    const dayOfMonth = Number(today.slice(8, 10));
    const [monthly, pace, depts, cats, merchants, holders, receipts, sync] = await Promise.all([
      q(pool, `
        SELECT to_char(date_trunc('month', user_transaction_time), 'YYYY-MM') AS month, SUM(amount) AS amount, COUNT(*)::int AS n
          FROM ramp.transactions WHERE user_transaction_time >= $1::date GROUP BY 1 ORDER BY 1`, [`${first}-01`]),
      q(pool, `
        SELECT SUM(amount) FILTER (WHERE user_transaction_time >= $1::date) AS mtd,
               SUM(amount) FILTER (WHERE user_transaction_time >= ($1::date - interval '1 month')
                                   AND user_transaction_time < ($1::date - interval '1 month') + make_interval(days => $2)) AS prior_mtd
          FROM ramp.transactions WHERE user_transaction_time >= ($1::date - interval '1 month')`, [`${current}-01`, dayOfMonth]),
      q(pool, `
        SELECT COALESCE(card_holder_department_name, 'Unassigned') AS name,
               SUM(amount) FILTER (WHERE user_transaction_time >= $1::date) AS this_month,
               SUM(amount) FILTER (WHERE user_transaction_time < $1::date) AS last_month,
               SUM(amount) AS total
          FROM ramp.transactions WHERE user_transaction_time >= ($1::date - interval '1 month')
         GROUP BY 1 ORDER BY 4 DESC NULLS LAST`, [`${current}-01`]),
      q(pool, `
        SELECT COALESCE(sk_category_name, 'Uncategorized') AS name, SUM(amount) AS amount, COUNT(*)::int AS n
          FROM ramp.transactions WHERE user_transaction_time > $1::date - 90
         GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT 10`, [today]),
      q(pool, `
        SELECT COALESCE(merchant_name, merchant_descriptor, 'Unknown') AS name, SUM(amount) AS amount, COUNT(*)::int AS n
          FROM ramp.transactions WHERE user_transaction_time > $1::date - 90
         GROUP BY 1 ORDER BY 2 DESC NULLS LAST LIMIT 12`, [today]),
      q(pool, `
        SELECT TRIM(COALESCE(card_holder_first_name, '') || ' ' || COALESCE(card_holder_last_name, '')) AS name,
               MAX(card_holder_department_name) AS department, SUM(amount) AS amount, COUNT(*)::int AS n
          FROM ramp.transactions WHERE user_transaction_time > $1::date - 90
         GROUP BY 1 ORDER BY 3 DESC NULLS LAST LIMIT 12`, [today]),
      q(pool, `
        SELECT COUNT(*)::int AS n, SUM(amount) AS amount,
               COALESCE(json_agg(json_build_object(
                 'date', to_char(user_transaction_time, 'YYYY-MM-DD'),
                 'merchant', COALESCE(merchant_name, merchant_descriptor),
                 'holder', TRIM(COALESCE(card_holder_first_name, '') || ' ' || COALESCE(card_holder_last_name, '')),
                 'amount', amount) ORDER BY amount DESC) FILTER (WHERE amount >= 250), '[]') AS largest
          FROM ramp.transactions
         WHERE amount > 0 AND user_transaction_time > $1::date - 60
           AND jsonb_array_length(COALESCE(receipts, '[]'::jsonb)) = 0`, [today]),
      q(pool, `SELECT MAX(synced_at) AS synced, COUNT(*) FILTER (WHERE state = 'PENDING')::int AS pending FROM ramp.transactions`),
    ]);
    const months = monthRange(first, current);
    const byMonth = Object.fromEntries(monthly.map((m) => [m.month, m]));
    const lastFull = addMonths(current, -1);
    return {
      synced_at: sync[0]?.synced || null,
      pending: sync[0]?.pending || 0,
      current_month: current,
      last_month: lastFull,
      mtd: round(pace[0]?.mtd) || 0,
      prior_mtd: round(pace[0]?.prior_mtd) || 0,
      last_month_total: round(byMonth[lastFull]?.amount) || 0,
      monthly: months.map((m) => ({ month: m, amount: round(byMonth[m]?.amount) || 0, transactions: byMonth[m]?.n || 0, partial: m === current })),
      departments: depts.map((d) => ({ name: d.name, this_month: round(d.this_month) || 0, last_month: round(d.last_month) || 0 })),
      categories: cats.map((c) => ({ name: c.name, amount: round(c.amount), n: c.n })),
      merchants: merchants.map((c) => ({ name: c.name, amount: round(c.amount), n: c.n })),
      cardholders: holders.map((c) => ({ name: c.name || 'Unknown', department: c.department, amount: round(c.amount), n: c.n })),
      missing_receipts: {
        n: receipts[0]?.n || 0,
        amount: round(receipts[0]?.amount) || 0,
        largest: (receipts[0]?.largest || []).slice(0, 12).map((r) => ({ ...r, amount: round(r.amount) })),
      },
    };
  });
}

// ------------------------------------------------------------------ meetings (transcripts)
async function meetings(pool) {
  return cached('meetings', async () => {
    const [recent, weekly, sources] = await Promise.all([
      q(pool, `
        SELECT id, title, source, source_account, owner_email, meeting_start,
               COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(participants) = 'array' THEN participants END), 0) AS participants,
               COALESCE(jsonb_array_length(CASE WHEN jsonb_typeof(action_items) = 'array' THEN action_items END), 0) AS action_count,
               CASE WHEN jsonb_typeof(action_items) = 'array' THEN action_items END AS action_items,
               CASE WHEN jsonb_typeof(topics) = 'array' THEN topics END AS topics,
               LEFT(summary, 1500) AS summary
          FROM meeting_transcripts
         WHERE meeting_start >= now() - interval '30 days'
         ORDER BY meeting_start DESC LIMIT 120`),
      q(pool, `
        SELECT to_char(w, 'YYYY-MM-DD') AS week,
               (SELECT COUNT(*) FROM meeting_transcripts m WHERE m.meeting_start >= w AND m.meeting_start < w + interval '7 days')::int AS meetings
          FROM generate_series(date_trunc('week', now()) - interval '11 weeks', date_trunc('week', now()), interval '1 week') w ORDER BY 1`),
      q(pool, `
        SELECT COALESCE(source_account, source) AS name, source, COUNT(*)::int AS n, MAX(meeting_start) AS latest
          FROM meeting_transcripts WHERE meeting_start >= now() - interval '90 days'
         GROUP BY 1, 2 ORDER BY 3 DESC`),
    ]);
    const textOf = (a) => (typeof a === 'string' ? a : a?.text || a?.title || a?.description || a?.item || JSON.stringify(a));
    const topics = {};
    for (const m of recent) {
      for (const t of m.topics || []) {
        const label = textOf(t);
        if (!label) continue;
        const key = label.toLowerCase();
        topics[key] = topics[key] || { topic: label, n: 0 };
        topics[key].n += 1;
      }
    }
    return {
      meetings_30d: recent.length,
      actions_30d: recent.reduce((a, m) => a + m.action_count, 0),
      latest: recent[0]?.meeting_start || null,
      weekly,
      sources,
      topics: Object.values(topics).sort((a, b) => b.n - a.n).slice(0, 18),
      recent: recent.map((m) => ({
        id: m.id,
        title: m.title || 'Untitled meeting',
        source: m.source,
        account: m.source_account,
        owner: m.owner_email,
        date: m.meeting_start,
        participants: m.participants,
        action_count: m.action_count,
        action_items: (m.action_items || []).slice(0, 25).map(textOf),
        topics: (m.topics || []).slice(0, 6).map(textOf),
        summary: m.summary,
      })),
    };
  });
}

module.exports = {
  financials,
  receivables,
  fieldvuTickets,
  billingChecks,
  workforce,
  timeEntries,
  fleetio,
  motive,
  kpa,
  spend,
  meetings,
  section,
  divisionName,
};
