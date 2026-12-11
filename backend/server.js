/**
 * IPS AI Platform — backend entry point.
 * Express app: middleware, agentic brain init, routes, sockets, startup.
 */

// MUST run before any network I/O — Node 18+ prefers IPv6 and flaky IPv6
// egress manifests as ERR_STREAM_PREMATURE_CLOSE on LLM API calls.
require('dns').setDefaultResultOrder('ipv4first');
require('dotenv').config();

const express = require('express');
const http = require('http');
const helmet = require('helmet');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const { Pool } = require('pg');

const clientConfig = require('./agentic/config/client-config');
const ToolRegistry = require('./agentic/services/toolRegistry');
const AgenticOrchestrator = require('./agentic/services/orchestrator');
const websocketService = require('./agentic/services/websocket');
const TableMetadataVectorization = require('./agentic/services/TableMetadataVectorization');
const { runBootstrap } = require('./bootstrap/autoMigrate');
const { ensureAdmin } = require('./bootstrap/ensureAdmin');

const app = express();
const server = http.createServer(app);

// URL normalization shim: some proxies emit /socket.io?... which breaks the
// WS handshake — rewrite to /socket.io/?...
app.use((req, res, next) => {
  if (req.url.startsWith('/socket.io?')) {
    req.url = req.url.replace('/socket.io?', '/socket.io/?');
  }
  next();
});

// ---------------------------------------------------------------------------
// Database pools
// ---------------------------------------------------------------------------
const dbPool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  ssl: process.env.DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
});

// Secondary read-only pool: existing IPS Billing platform (Part 11.1, Option B)
// default_transaction_read_only=on makes read-only DB-enforced for every
// connection in this pool, independent of the connection string's role.
let billingDbPool = null;
if (process.env.IPS_BILLING_DATABASE_URL) {
  billingDbPool = new Pool({
    connectionString: process.env.IPS_BILLING_DATABASE_URL,
    max: 10,
    ssl: process.env.IPS_BILLING_DATABASE_SSL === 'true' ? { rejectUnauthorized: false } : false,
    options: '-c default_transaction_read_only=on',
  });
  console.log('💰 Billing DB pool configured (read-only enforced)');
}

app.locals.dbPool = dbPool;
app.locals.billingDbPool = billingDbPool;

// ---------------------------------------------------------------------------
// Global middleware
// ---------------------------------------------------------------------------
app.set('trust proxy', 1);
// API-only backend: a strict CSP is safe (no HTML pages served from here) and
// protects any response a browser might render directly (errors, JSON views).
app.use(
  helmet({
    contentSecurityPolicy: {
      directives: {
        defaultSrc: ["'none'"],
        connectSrc: ["'self'"],
        imgSrc: ["'self'", 'data:'],
        frameAncestors: ["'none'"],
        baseUri: ["'none'"],
        formAction: ["'none'"],
      },
    },
    crossOriginEmbedderPolicy: false,
  })
);

const allowedOrigins = [
  process.env.FRONTEND_URL,
  'http://localhost:3000',
  'http://127.0.0.1:3000',
].filter(Boolean);
app.use(
  cors({
    origin(origin, cb) {
      // Allow same-origin/no-origin (proxied) requests and known frontends
      if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
      return cb(null, false);
    },
    credentials: true,
  })
);
app.use(cookieParser());
app.use(
  express.json({
    limit: '50mb',
    verify: (req, _res, buf) => {
      req.rawBody = buf; // kept for webhook signature verification (Slack etc.)
    },
  })
);
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

app.use((req, _res, next) => {
  if (!req.url.startsWith('/health')) {
    console.log(`${req.method} ${req.url}`);
  }
  next();
});

// Global API rate limit (per IP). Generous ceiling — per-user chat limits are
// stricter and live in the chat routes; this stops brute force / scraping.
const rateLimit = require('express-rate-limit');
app.use(
  '/api/',
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: parseInt(process.env.GLOBAL_RATE_LIMIT_MAX || '600', 10),
    standardHeaders: true,
    legacyHeaders: false,
    // Federation traffic all originates from the master agent's single Render
    // IP, so it would burn the per-IP budget for everyone else. It carries its
    // own shared-secret gate.
    skip: (req) => req.path.startsWith('/webhooks') || req.path.startsWith('/federation'),
  })
);

// ---------------------------------------------------------------------------
// Startup
// ---------------------------------------------------------------------------
let orchestrator = null;
let toolRegistry = null;

async function start() {
  // 1. Boot-time idempotent migrations + admin bootstrap
  try {
    await runBootstrap(dbPool);
    await ensureAdmin(dbPool);
  } catch (err) {
    console.error('❌ Bootstrap failed (continuing — health check will show DB state):', err.message);
  }

  // 2. Agentic brain
  clientConfig.validate();
  toolRegistry = new ToolRegistry();
  toolRegistry.loadToolsFromDirectory(require('path').join(__dirname, 'agentic', 'tools'));
  orchestrator = new AgenticOrchestrator(dbPool, toolRegistry, { billingDbPool });
  app.locals.orchestrator = orchestrator;
  app.locals.toolRegistry = toolRegistry;

  // 3. Realtime
  const { Server } = require('socket.io');
  const io = new Server(server, {
    path: '/socket.io/',
    cors: { origin: allowedOrigins, credentials: true },
  });
  websocketService.initialize(io, dbPool);
  app.locals.io = io;

  // 4. Routes
  app.use('/api/auth', require('./routes/auth')(dbPool));
  app.use('/api/auth', require('./routes/auth-microsoft')(dbPool));
  app.use('/api/admin/users', require('./routes/admin-users')(dbPool, billingDbPool));
  app.use('/api/agent-chat', require('./agentic/routes/index')(dbPool, () => orchestrator));
  app.use('/api/data-inventory', require('./routes/data-inventory')(dbPool, billingDbPool));
  app.use('/api/dashboards', require('./routes/dashboards')(dbPool, billingDbPool));
  app.use('/api/exports', require('./routes/exports')(dbPool));
  app.use('/api/output-templates', require('./routes/output-templates')(dbPool));
  app.use('/api/channels', require('./routes/channels/api')(dbPool, () => orchestrator));
  app.use('/api/webhooks', require('./routes/webhooks')(dbPool));
  app.use('/api/admin/ops', require('./routes/admin-ops')(dbPool, billingDbPool));

  // Agent federation — lets the Ingram Businesses master agent discover and
  // run this agent's tools. Inert unless FEDERATION_KEY is set.
  const { createIpsFederationRouter } = require('./federation/ips');
  app.use(
    '/api/federation',
    createIpsFederationRouter({ dbPool, billingDbPool, getToolRegistry: () => toolRegistry })
  );

  // Health check — run a real SELECT 1 so DB status is accurate
  app.get('/health', async (_req, res) => {
    let db = 'down';
    try {
      await dbPool.query('SELECT 1');
      db = 'up';
    } catch (_e) {
      /* db stays down */
    }
    const ok = db === 'up';
    res.status(ok ? 200 : 503).json({
      status: ok ? 'healthy' : 'degraded',
      client: clientConfig.CLIENT_NAME,
      database: db,
      billing_database: billingDbPool ? 'configured' : 'not configured',
      uptime_s: Math.round(process.uptime()),
    });
  });

  // Admin DB endpoints
  const requireAdmin = require('./middleware/requireAdmin')(dbPool);
  app.post('/api/admin/vectorize', requireAdmin, async (_req, res) => {
    try {
      const vec = new TableMetadataVectorization(dbPool);
      const result = await vec.vectorizeAllTables();
      if (billingDbPool) {
        const bvec = new TableMetadataVectorization(billingDbPool, { sourceTag: 'billing', metadataPool: dbPool });
        result.billing = await bvec.vectorizeAllTables();
      }
      res.json({ success: true, result });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  // Manual email sync trigger + status
  const msGraph = require('./agentic/services/msGraph');
  app.post('/api/admin/sync-emails', requireAdmin, async (_req, res) => {
    try {
      const summary = await msGraph.syncAllMailboxes(dbPool);
      res.json({ success: true, summary });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  app.get('/api/admin/email-sync-status', requireAdmin, async (_req, res) => {
    try {
      const mailboxes = await dbPool.query(
        `SELECT email, display_name, sync_status, sync_error, last_synced_at, message_count
         FROM ms_mailboxes ORDER BY email`
      );
      const totals = await dbPool.query(
        `SELECT COUNT(*)::int AS messages, MAX(received_at) AS latest FROM ms_emails`
      );
      res.json({ configured: msGraph.isConfigured(), mailboxes: mailboxes.rows, ...totals.rows[0] });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  const zoomSync = require('./agentic/services/zoomSync');
  app.post('/api/admin/sync-zoom', requireAdmin, async (_req, res) => {
    try {
      res.json({ success: true, results: await zoomSync.syncAllAccounts(dbPool) });
    } catch (err) {
      res.status(500).json({ success: false, error: err.message });
    }
  });
  app.get('/api/admin/zoom-sync-status', requireAdmin, async (_req, res) => {
    try {
      const accounts = await dbPool.query(
        `SELECT account_label, backfill_completed_at, earliest_recording, last_run_at, last_success_at,
                last_error, recordings_seen, meetings_ingested
         FROM zoom_sync_state ORDER BY account_label`
      );
      const meetings = await dbPool.query(
        `SELECT source_account, COUNT(*)::int AS meetings,
                COUNT(*) FILTER (WHERE COALESCE(transcript_text, '') <> '')::int AS with_transcript,
                MIN(meeting_start) AS earliest, MAX(meeting_start) AS latest
         FROM meeting_transcripts WHERE source = 'zoom' GROUP BY source_account ORDER BY source_account`
      );
      res.json({
        configured_accounts: zoomSync.configuredAccounts().map((a) => a.label),
        accounts: accounts.rows,
        meetings: meetings.rows,
      });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/admin/database-info', requireAdmin, async (_req, res) => {
    try {
      const tables = await dbPool.query(`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY table_name`);
      const vectors = await dbPool
        .query(`SELECT source_tag, COUNT(*)::int AS n FROM agent_metadata.table_vectors GROUP BY source_tag`)
        .catch(() => ({ rows: [] }));
      res.json({ tables: tables.rows.map((r) => r.table_name), table_vectors: vectors.rows });
    } catch (err) {
      res.status(500).json({ error: err.message });
    }
  });

  // 5. Listen
  const port = process.env.PORT || 8080;
  server.listen(port, () => {
    console.log(`🚀 ${clientConfig.CLIENT_NAME} AI Platform backend on :${port}`);
  });

  // 6. Scheduled Microsoft 365 email sync (all tenant users, last 30 days)
  const msGraphSvc = require('./agentic/services/msGraph');
  if (msGraphSvc.isConfigured()) {
    const intervalMin = parseInt(process.env.EMAIL_SYNC_INTERVAL_MIN || '60', 10);
    const { recordFailure } = require('./agentic/services/ingestFailures');
    const runSync = () =>
      msGraphSvc.syncAllMailboxes(dbPool).catch((err) => {
        console.error('[SYNC-HEALTH ALERT] Email sync failed:', err.message);
        recordFailure(dbPool, { source: 'email_sync', reference: 'tenant sync run', error: err.message });
      });
    setTimeout(runSync, 15000); // first sync shortly after boot
    setInterval(runSync, intervalMin * 60000);
    console.log(`📧 M365 email sync scheduled every ${intervalMin} min`);
  } else {
    console.log('📧 M365 email sync disabled (MS_GRAPH_* env vars not set)');
  }

  // 7. Background table-metadata vectorization (best-effort, non-blocking)
  setTimeout(async () => {
    try {
      const vec = new TableMetadataVectorization(dbPool);
      const stale = await vec.needsVectorization();
      if (stale) {
        console.log('🧠 Vectorizing table metadata in background...');
        await vec.vectorizeAllTables();
      }
    } catch (err) {
      console.warn('Table vectorization skipped:', err.message);
    }
  }, 5000);

  // 8. Scheduled data-freshness jobs
  //    - table re-profiling (schema drift, row counts, date ranges): daily
  //    - website re-crawl (site content changes): weekly
  const reprofileHours = parseInt(process.env.TABLE_REPROFILE_INTERVAL_H || '24', 10);
  if (reprofileHours > 0) {
    setInterval(async () => {
      try {
        console.log('🧠 Scheduled table re-profiling...');
        const vec = new TableMetadataVectorization(dbPool);
        await vec.vectorizeAllTables();
        if (billingDbPool) {
          const bvec = new TableMetadataVectorization(billingDbPool, { sourceTag: 'billing', metadataPool: dbPool });
          await bvec.vectorizeAllTables();
        }
        console.log('🧠 Scheduled table re-profiling done');
      } catch (err) {
        console.warn('Scheduled re-profiling failed:', err.message);
        require('./agentic/services/ingestFailures').recordFailure(dbPool, {
          source: 'vectorize',
          reference: 'scheduled re-profiling',
          error: err.message,
        });
      }
    }, reprofileHours * 3600000);
    console.log(`🧠 Table re-profiling scheduled every ${reprofileHours}h`);
  }

  const crawlDays = parseInt(process.env.WEBSITE_RECRAWL_INTERVAL_DAYS || '7', 10);
  if (crawlDays > 0) {
    const { spawn } = require('child_process');
    const runCrawl = () => {
      console.log('🌐 Scheduled website re-crawl starting...');
      const proc = spawn(process.execPath, [require('path').join(__dirname, 'scripts', 'crawl-website.js')], {
        env: process.env,
        stdio: ['ignore', 'inherit', 'inherit'],
      });
      proc.on('close', (code) => {
        console.log(`🌐 Website re-crawl finished (exit ${code})`);
        if (code !== 0) {
          require('./agentic/services/ingestFailures').recordFailure(dbPool, {
            source: 'website_crawl',
            reference: 'scheduled re-crawl',
            error: `crawl-website.js exited with code ${code}`,
          });
        }
      });
      proc.on('error', (err) => console.warn('Website re-crawl failed to start:', err.message));
    };
    setInterval(runCrawl, crawlDays * 86400000);
    console.log(`🌐 Website re-crawl scheduled every ${crawlDays}d`);
  }

  // 9. Ramp (IPS corporate spend): nightly, plus a catch-up after boot when the
  //    last good run is over a day old — the service redeploys several times a
  //    day, and a full Ramp pull on every deploy is wasted API quota.
  const ramp = require('./agentic/services/rampSync');
  if (ramp.isConfigured()) {
    const { recordFailure } = require('./agentic/services/ingestFailures');
    let rampRunning = false;
    const runRamp = async (reason) => {
      if (rampRunning) return;
      rampRunning = true;
      try {
        console.log(`💳 Ramp sync starting (${reason})...`);
        const result = await new ramp.RampSync(dbPool).sync();
        console.log(`💳 Ramp sync done: ${result.records} records, ${result.failed.length} endpoints failed`);
        await new TableMetadataVectorization(dbPool).vectorizeAllTables((t) => t.startsWith('ramp.'));
      } catch (err) {
        console.warn('Ramp sync failed:', err.message);
        recordFailure(dbPool, { source: 'ramp_sync', reference: reason, error: err.message }).catch(() => {});
      } finally {
        rampRunning = false;
      }
    };
    setTimeout(async () => {
      const last = await dbPool
        .query('SELECT MAX(synced_at) AS at FROM ramp.business')
        .then((r) => r.rows[0]?.at)
        .catch(() => null);
      if (!last || Date.now() - new Date(last).getTime() > 20 * 3600000) runRamp('boot catch-up');
    }, 3 * 60000);
    const rampHourUtc = parseInt(process.env.RAMP_SYNC_HOUR_UTC || '10', 10);
    setInterval(() => {
      if (new Date().getUTCHours() === rampHourUtc) runRamp('nightly');
    }, 3600000);
    console.log(`💳 Ramp sync scheduled daily at ${rampHourUtc}:00 UTC`);
  } else {
    console.log('💳 Ramp sync disabled (RAMP_CLIENT_ID / RAMP_CLIENT_SECRET not set)');
  }

  // 10. SAP B1 history (2017 → S/4HANA cutover). The first run is a multi-hour
  //     backfill; it resumes from its saved cursor after every redeploy, and
  //     the hourly tick is a no-op while it is still going. Tables are
  //     re-profiled after each round so the agent can query them mid-backfill.
  const sapB1 = require('./agentic/services/sapB1History');
  if (sapB1.isConfigured()) {
    const { recordFailure } = require('./agentic/services/ingestFailures');
    const reprofile = async () => {
      await sapB1.refreshTableCatalog(dbPool);
      return new TableMetadataVectorization(dbPool).vectorizeAllTables((t) => t.startsWith('sap_b1.'));
    };
    let sapRunning = false;
    const runSap = async (reason) => {
      if (sapRunning) return;
      sapRunning = true;
      try {
        console.log(`🗄️  SAP B1 history sync starting (${reason})...`);
        await new sapB1.SapB1History(dbPool).run({ onRound: reprofile });
        console.log('🗄️  SAP B1 history sync done');
      } catch (err) {
        console.warn('SAP B1 history sync failed:', err.message);
        recordFailure(dbPool, { source: 'sap_b1_sync', reference: reason, error: err.message }).catch(() => {});
      } finally {
        // Whatever loaded must stay queryable even when a run fails part-way.
        await reprofile().catch((err) => console.warn('SAP B1 table profiling failed:', err.message));
        sapRunning = false;
      }
    };
    setTimeout(() => reprofile().catch((err) => console.warn('SAP B1 table profiling failed:', err.message)), 30000);
    setTimeout(() => runSap('boot'), 2 * 60000);
    const sapEveryMin = parseInt(process.env.SAP_B1_SYNC_INTERVAL_MIN || '60', 10);
    setInterval(() => runSap('scheduled'), sapEveryMin * 60000);
    console.log(`🗄️  SAP B1 history sync scheduled every ${sapEveryMin}m`);
  } else {
    console.log('🗄️  SAP B1 history sync disabled (SAP_BASE_URL / SAP_USERNAME / SAP_PASSWORD / SAP_COMPANY_DB not set)');
  }

  // 10b. SAP S/4HANA (August 1, 2026 onward): hourly. Masters are replaced in
  //      full, journal and billing items over a rolling window, with a full
  //      refresh once a day. Re-profiled after each run, including sap.gl_lines.
  const sapS4 = require('./agentic/services/sapS4Sync');
  if (sapS4.isConfigured()) {
    const { recordFailure } = require('./agentic/services/ingestFailures');
    const reprofile = async () => {
      await sapS4.refreshCatalog(dbPool);
      return new TableMetadataVectorization(dbPool).vectorizeAllTables(
        (t) => t.startsWith('sap_s4.') || t.startsWith('sap.')
      );
    };
    let s4Running = false;
    const runS4 = async (reason) => {
      if (s4Running) return;
      s4Running = true;
      try {
        const summary = await new sapS4.SapS4Sync(dbPool).run();
        console.log(`🗄️  SAP S/4 sync (${reason}, ${sapS4.environment()} tenant):`, JSON.stringify(summary));
        const failed = Object.entries(summary).filter(([, v]) => /^(error|not_authorized)/.test(v));
        if (failed.length) {
          recordFailure(dbPool, { source: 'sap_s4_sync', reference: reason, error: failed.map(([k, v]) => `${k}: ${v}`).join('; ') }).catch(() => {});
        }
      } catch (err) {
        console.warn('SAP S/4 sync failed:', err.message);
        recordFailure(dbPool, { source: 'sap_s4_sync', reference: reason, error: err.message }).catch(() => {});
      } finally {
        await reprofile().catch((err) => console.warn('SAP S/4 table profiling failed:', err.message));
        s4Running = false;
      }
    };
    setTimeout(() => runS4('boot'), 3 * 60000);
    const s4EveryMin = parseInt(process.env.SAP_S4_SYNC_INTERVAL_MIN || '60', 10);
    setInterval(() => runS4('scheduled'), s4EveryMin * 60000);
    console.log(`🗄️  SAP S/4 sync scheduled every ${s4EveryMin}m (${sapS4.environment()} tenant)`);
  } else {
    console.log('🗄️  SAP S/4 sync disabled (SAP_S4_BASE_URL / SAP_S4_USERNAME / SAP_S4_PASSWORD not set)');
  }

  // 11. FieldVu Cloud field tickets, stored hourly alongside the B1 history.
  if (require('./agentic/services/fieldvu').isConfigured()) {
    const { syncFieldTickets } = require('./agentic/services/fieldvuHistory');
    const { recordFailure } = require('./agentic/services/ingestFailures');
    let fvRunning = false;
    const runFv = async (reason) => {
      if (fvRunning) return;
      fvRunning = true;
      try {
        const { tickets } = await syncFieldTickets(dbPool);
        console.log(`🧾 FieldVu field tickets stored: ${tickets}`);
        if (reason === 'boot') {
          await new TableMetadataVectorization(dbPool).vectorizeAllTables((t) => t.startsWith('fieldvu.'));
        }
      } catch (err) {
        console.warn('FieldVu ticket sync failed:', err.message);
        recordFailure(dbPool, { source: 'fieldvu_sync', reference: reason, error: err.message }).catch(() => {});
      } finally {
        fvRunning = false;
      }
    };
    setTimeout(() => runFv('boot'), 90000);
    setInterval(() => runFv('hourly'), 3600000);
    console.log('🧾 FieldVu field-ticket sync scheduled hourly');
  }

  // 12. Paycom employee master (work profile only): nightly, plus a catch-up
  //     after boot when the last run is over a day old.
  const paycom = require('./agentic/services/paycomSync');
  if (paycom.isConfigured()) {
    const { recordFailure } = require('./agentic/services/ingestFailures');
    let paycomRunning = false;
    const runPaycom = async (reason) => {
      if (paycomRunning) return;
      paycomRunning = true;
      try {
        console.log(`👷 Paycom employee sync starting (${reason})...`);
        const r = await new paycom.PaycomSync(dbPool).sync();
        console.log(`👷 Paycom employees stored: ${r.stored} of ${r.codes} (${r.active} active, ${r.failed} failed)`);
        await new TableMetadataVectorization(dbPool).vectorizeAllTables((t) => t.startsWith('paycom.'));
      } catch (err) {
        console.warn('Paycom employee sync failed:', err.message);
        recordFailure(dbPool, { source: 'paycom_sync', reference: reason, error: err.message }).catch(() => {});
      } finally {
        paycomRunning = false;
      }
    };
    setTimeout(async () => {
      const last = await dbPool
        .query('SELECT MAX(synced_at) AS at FROM paycom.employees')
        .then((r) => r.rows[0]?.at)
        .catch(() => null);
      if (!last || Date.now() - new Date(last).getTime() > 20 * 3600000) runPaycom('boot catch-up');
    }, 4 * 60000);
    const paycomHourUtc = parseInt(process.env.PAYCOM_SYNC_HOUR_UTC || '11', 10);
    setInterval(() => {
      if (new Date().getUTCHours() === paycomHourUtc) runPaycom('nightly');
    }, 3600000);
    console.log(`👷 Paycom employee sync scheduled daily at ${paycomHourUtc}:00 UTC`);
  } else {
    console.log('👷 Paycom employee sync disabled (PAYCOM_SID / PAYCOM_TOKEN not set)');
  }

  // 13. Zoom cloud recordings, every ZOOM_<LABEL>_* account: hourly. A new
  //     account's first run backfills its whole recording history; that run
  //     resumes (skipping meetings already stored) if a redeploy cuts it short.
  const zoom = require('./agentic/services/zoomSync');
  if (zoom.isConfigured()) {
    let zoomRunning = false;
    const runZoom = async () => {
      if (zoomRunning) return;
      zoomRunning = true;
      try {
        await zoom.syncAllAccounts(dbPool);
      } finally {
        zoomRunning = false;
      }
    };
    setTimeout(runZoom, 150000);
    setInterval(runZoom, parseInt(process.env.ZOOM_SYNC_INTERVAL_MIN || '60', 10) * 60000);
    const labels = zoom.configuredAccounts().map((a) => a.label).join(', ');
    console.log(`🎥 Zoom recording sync scheduled hourly (accounts: ${labels})`);
  } else {
    console.log('🎥 Zoom recording sync disabled (no ZOOM_<LABEL>_ACCOUNT_ID / _CLIENT_ID / _CLIENT_SECRET set)');
  }

  // 13b. Meetings stored without search chunks (an ingest that failed part-way):
  //      re-indexed hourly from the payload they arrived with.
  const { reindexMissingChunks } = require('./agentic/services/readaiIngest');
  const runReindex = () =>
    reindexMissingChunks(dbPool).catch((err) => console.warn('Meeting re-index failed:', err.message));
  setTimeout(runReindex, 5 * 60000);
  setInterval(runReindex, 3600000);

  // 14. AI provider health (Anthropic / OpenAI keys, Anthropic spend vs budget):
  //     hourly, emailing admins when a key dies, credit runs out or spend
  //     crosses a budget threshold.
  const apiMonitor = require('./agentic/services/apiMonitor');
  const apiCheckMin = parseInt(process.env.API_MONITOR_INTERVAL_MIN || '60', 10);
  if (apiCheckMin > 0) {
    const runApiChecks = (reason) =>
      apiMonitor.runChecks(dbPool, { reason }).catch((err) => console.warn('API health check failed:', err.message));
    setTimeout(() => runApiChecks('boot'), 60000);
    setInterval(() => runApiChecks('scheduled'), apiCheckMin * 60000);
    console.log(`🩺 API health check scheduled every ${apiCheckMin}m`);
  }
}

// Safety net: background jobs (email sync, attachment extraction, crawls)
// must never take the API down. Log loudly, record to the failure inbox,
// keep serving. (Fatal startup errors still exit via start().catch below.)
process.on('unhandledRejection', (err) => {
  console.error('⚠️ Unhandled rejection (service kept alive):', err?.stack || err);
  require('./agentic/services/ingestFailures')
    .recordFailure(dbPool, { source: 'other', reference: 'unhandledRejection', error: String(err?.message || err) })
    .catch(() => {});
});
process.on('uncaughtException', (err) => {
  console.error('⚠️ Uncaught exception (service kept alive):', err?.stack || err);
  require('./agentic/services/ingestFailures')
    .recordFailure(dbPool, { source: 'other', reference: 'uncaughtException', error: String(err?.message || err) })
    .catch(() => {});
});

// Graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received — shutting down');
  server.close(() => process.exit(0));
  try {
    await dbPool.end();
    if (billingDbPool) await billingDbPool.end();
  } catch (_e) { /* ignore */ }
  setTimeout(() => process.exit(0), 5000);
});

start().catch((err) => {
  console.error('Fatal startup error:', err);
  process.exit(1);
});
