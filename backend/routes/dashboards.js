/**
 * /api/dashboards — read-only snapshot dashboards, one endpoint per page.
 *   GET /api/dashboards              which dashboards this user can open
 *   GET /api/dashboards/overview     cross-source snapshot, limited to the user's sources
 *   GET /api/dashboards/financials   P&L by month and profit center (SAP B1 + S/4)
 *   GET /api/dashboards/receivables  cash, AR/AP aging, billing (S/4)
 *   GET /api/dashboards/field-ops    FieldVu tickets + billing-platform checks
 *   GET /api/dashboards/workforce    Paycom headcount, hires/terms, hours
 *   GET /api/dashboards/fleet        Fleetio, Motive, KPA
 *   GET /api/dashboards/spend        Ramp card spend
 *   GET /api/dashboards/meetings     meeting transcripts (admins only)
 *
 * Access follows the same data-source grants the agent enforces
 * (dataAccess.js): a dashboard is offered only when the user holds its
 * sources, and each section inside it is dropped when its source is missing.
 */
const express = require('express');
const requireAuthFactory = require('../middleware/requireAuth');
const dataAccess = require('../agentic/services/dataAccess');
const d = require('../agentic/services/dashboardData');

// all: every source required; any: at least one; admin: admins only.
const DASHBOARDS = [
  { id: 'overview', label: 'Overview' },
  { id: 'financials', label: 'Financials', all: ['sap_b1', 'sap_s4'] },
  { id: 'receivables', label: 'Cash & Receivables', all: ['sap_s4'] },
  { id: 'field-ops', label: 'Field Tickets & Billing', any: ['fieldvu', 'billing'] },
  { id: 'workforce', label: 'Workforce', all: ['paycom'] },
  { id: 'fleet', label: 'Fleet & Safety', any: ['fleetio', 'motive', 'kpa'] },
  { id: 'spend', label: 'Card Spend', all: ['ramp'] },
  { id: 'meetings', label: 'Meetings', admin: true },
];

module.exports = function dashboardRoutes(dbPool, billingDbPool) {
  const router = express.Router();
  router.use(requireAuthFactory(dbPool));

  const access = (req) => {
    const allowed = dataAccess.allowedSet(req.user);
    const has = (key) => allowed === null || allowed.has(key);
    return { has, admin: req.user.role === 'admin' };
  };

  const canOpen = (a, dash) => {
    if (dash.admin) return a.admin;
    if (dash.all) return dash.all.every(a.has);
    if (dash.any) return dash.any.some(a.has);
    return true;
  };

  const gate = (id) => (req, res, next) => {
    const a = access(req);
    req.access = a;
    if (!canOpen(a, DASHBOARDS.find((x) => x.id === id))) {
      return res.status(403).json({ error: 'This dashboard needs a data source you have not been given access to' });
    }
    next();
  };

  const wrap = (fn) => async (req, res) => {
    try {
      res.json(await fn(req));
    } catch (err) {
      console.error(`[Dashboards] ${req.path} failed:`, err);
      res.status(500).json({ error: 'Could not load this dashboard' });
    }
  };

  router.get('/', (req, res) => {
    const a = access(req);
    res.json({ dashboards: DASHBOARDS.filter((x) => canOpen(a, x)).map(({ id, label }) => ({ id, label })) });
  });

  // ------------------------------------------------------------------ overview
  router.get('/overview', gate('overview'), wrap(async (req) => {
    const { has, admin } = req.access;
    const billing = (key) => has(key) && billingDbPool;
    const [fin, bal, fv, bill, wf, fleet, mot, jsa, ramp, mtg] = await Promise.all([
      has('sap_b1') && has('sap_s4') ? d.section('overview.financials', () => d.financials(dbPool)) : null,
      has('sap_s4') ? d.section('overview.receivables', () => d.receivables(dbPool)) : null,
      has('fieldvu') ? d.section('overview.fieldvu', () => d.fieldvuTickets(dbPool)) : null,
      billing('billing') ? d.section('overview.billing', () => d.billingChecks(billingDbPool)) : null,
      has('paycom') ? d.section('overview.workforce', () => d.workforce(dbPool, billingDbPool)) : null,
      billing('fleetio') ? d.section('overview.fleetio', () => d.fleetio(billingDbPool)) : null,
      billing('motive') ? d.section('overview.motive', () => d.motive(billingDbPool)) : null,
      billing('kpa') ? d.section('overview.kpa', () => d.kpa(billingDbPool)) : null,
      has('ramp') ? d.section('overview.spend', () => d.spend(dbPool)) : null,
      admin ? d.section('overview.meetings', () => d.meetings(dbPool)) : null,
    ]);

    const lastCash = bal?.cash?.length ? bal.cash[bal.cash.length - 1] : null;
    const over90 = bal?.ar ? bal.ar.buckets.slice(3).reduce((s, b) => s + b.amount, 0) : null;
    const awaiting = fv?.awaiting?.reduce((s, b) => s + b.submitted + b.unsubmitted, 0) ?? null;
    const awaitingOld = fv?.awaiting?.filter((b) => b.bucket === '15–30 days' || b.bucket === '30+ days')
      .reduce((s, b) => s + b.submitted + b.unsubmitted, 0) ?? null;

    return {
      sources: {
        financials: !!fin, receivables: !!bal, fieldvu: !!fv, billing: !!bill, workforce: !!wf,
        fleetio: !!fleet, motive: !!mot, kpa: !!jsa, spend: !!ramp, meetings: !!mtg,
      },
      financials: fin && {
        report_month: fin.report_month,
        prev_month: fin.prev_month,
        partial_month: fin.partial_month,
        kpis: fin.kpis,
        trend: fin.trend.slice(-12),
        divisions: fin.divisions.filter((x) => x.revenue > 0),
      },
      balances: bal && {
        cash: lastCash?.cash ?? null,
        cash_as_of: lastCash?.as_of ?? null,
        cash_trend: bal.cash,
        ar: bal.ar?.total ?? null,
        ar_over_90: over90,
        ap: bal.ap?.total ?? null,
        dso: bal.dso,
        billing: bal.billing,
      },
      field: fv && {
        tickets_30d: fv.tickets_30d,
        value_30d: fv.value_30d,
        approved_30d: fv.approved_30d,
        awaiting,
        awaiting_over_14d: awaitingOld,
        daily: fv.daily.slice(-30),
      },
      billing: bill && {
        exceptions_open: bill.exceptions_open,
        exceptions_high: bill.exceptions_high,
        checks: bill.checks,
      },
      workforce: wf && {
        headcount: wf.headcount,
        hires_90d: wf.hires_90d,
        terms_90d: wf.terms_90d,
        divisions: wf.divisions,
        ot_share: wf.hours?.ot_share ?? null,
        hours_30d: wf.hours ? wf.hours.regular_30d + wf.hours.overtime_30d : null,
      },
      fleet: fleet && { vehicles: fleet.vehicles, in_service: fleet.in_service, availability: fleet.availability, down: fleet.down.length, inspection_coverage: fleet.inspection_coverage },
      motive: mot && { miles_30d: mot.miles_30d, vehicles_30d: mot.vehicles_30d },
      kpa: jsa && { jsas_7d: jsa.jsas_7d, jsas_30d: jsa.jsas_30d },
      spend: ramp && { mtd: ramp.mtd, prior_mtd: ramp.prior_mtd, last_month_total: ramp.last_month_total, missing_receipts: ramp.missing_receipts.n, current_month: ramp.current_month },
      meetings: mtg && { meetings_30d: mtg.meetings_30d, actions_30d: mtg.actions_30d, recent: mtg.recent.slice(0, 6).map(({ id, title, date, action_count, account }) => ({ id, title, date, action_count, account })) },
      freshness: [
        fin && { label: 'SAP ledger', value: fin.kpis.mtd_through, kind: 'date' },
        bal && { label: 'S/4 sync', value: bal.synced_at, kind: 'time' },
        fv && { label: 'FieldVu', value: fv.synced_at, kind: 'time' },
        wf && { label: 'Paycom', value: wf.synced_at, kind: 'time' },
        ramp && { label: 'Ramp', value: ramp.synced_at, kind: 'time' },
        mtg && { label: 'Meetings', value: mtg.latest, kind: 'time' },
      ].filter(Boolean),
    };
  }));

  // ------------------------------------------------------------------ one page per source
  router.get('/financials', gate('financials'), wrap(() => d.financials(dbPool)));
  router.get('/receivables', gate('receivables'), wrap(() => d.receivables(dbPool)));

  router.get('/field-ops', gate('field-ops'), wrap(async (req) => {
    const { has } = req.access;
    const [fieldvu, billing] = await Promise.all([
      has('fieldvu') ? d.section('field-ops.fieldvu', () => d.fieldvuTickets(dbPool)) : null,
      has('billing') && billingDbPool ? d.section('field-ops.billing', () => d.billingChecks(billingDbPool)) : null,
    ]);
    return { fieldvu, billing, billing_connected: !!billingDbPool };
  }));

  router.get('/workforce', gate('workforce'), wrap(() => d.workforce(dbPool, billingDbPool)));

  router.get('/fleet', gate('fleet'), wrap(async (req) => {
    const { has } = req.access;
    if (!billingDbPool) return { fleetio: null, motive: null, kpa: null, billing_connected: false };
    const [fleetio, motive, kpa] = await Promise.all([
      has('fleetio') ? d.section('fleet.fleetio', () => d.fleetio(billingDbPool)) : null,
      has('motive') ? d.section('fleet.motive', () => d.motive(billingDbPool)) : null,
      has('kpa') ? d.section('fleet.kpa', () => d.kpa(billingDbPool)) : null,
    ]);
    return { fleetio, motive, kpa, billing_connected: true };
  }));

  router.get('/spend', gate('spend'), wrap(() => d.spend(dbPool)));
  router.get('/meetings', gate('meetings'), wrap(() => d.meetings(dbPool)));

  return router;
};
