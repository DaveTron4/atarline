import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import fs from 'node:fs';
import path from 'node:path';
import routes from './routes/index.route.js';
import { handleWebhook } from './controllers/stripe.controller.js';
import { requireStripe } from './config/stripe.js';
import { assertEncryptionConfigured } from './utils/crypto.js';
import { startReminderScheduler } from './services/reminderScheduler.js';
import { flushErrors, initErrorReporting, logError, reportError } from './config/errorReporting.js';
import clientErrorRoutes from './routes/clientError.route.js';

// Error alerts first, so a failure while starting up is reported too
initErrorReporting();
process.on('unhandledRejection', (reason) => logError('Unhandled promise rejection:', reason));
process.on('uncaughtException', async (err) => {
  logError('Uncaught exception, stopping:', err);
  await flushErrors();
  process.exit(1);
});

// Fail at startup, not on the first save, if required secrets are missing
for (const name of ['JWT_SECRET', 'DATA_ENCRYPTION_KEY']) {
  if (!process.env[name]) {
    console.error(`❌ ${name} is not set. See backend/.env.example.`);
    process.exit(1);
  }
}
assertEncryptionConfigured();
// A short login secret can be guessed, and with it anyone could sign a login token for any store
if (process.env.NODE_ENV === 'production' && (process.env.JWT_SECRET as string).length < 32) {
  console.error('❌ JWT_SECRET is too short for production (use at least 32 random characters).');
  process.exit(1);
}

const app = express();
const PORT = process.env.PORT || 3000;

// Behind a hosting provider's proxy (Render, Railway...): needed for correct client IPs in rate limiting
app.set('trust proxy', 1);

// Security headers
app.use(helmet());

// Stripe webhook — must be defined BEFORE body parsers so req.body stays a raw Buffer
app.post('/api/stripe/webhook', requireStripe, express.raw({ type: 'application/json' }), handleWebhook as any);

// CORS: only the listed frontends may call the API from a browser.
// When the API serves the frontend itself (production), requests are same-origin and CORS doesn't apply.
const allowedOrigins = (process.env.CORS_ORIGINS || 'http://localhost:4200')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
app.use(cors({ origin: allowedOrigins, exposedHeaders: ['X-Costs-Locked'] }));

// Errors from staff's browsers (small, public, rate-limited)
app.use('/api/client-errors', express.json({ limit: '32kb' }), clientErrorRoutes);

// Spreadsheet imports send up to 5,000 rows; everything else is small
app.use('/api/import', express.json({ limit: '10mb' }));
app.use(express.json({ limit: '1mb' }));

// API answers hold private data (customers, costs): never kept in the browser's cache. (A cached answer could
// also replay an old "costs locked" header after the PIN was typed.)
app.use('/api', (req, res, next) => {
  res.set('Cache-Control', 'no-store');
  next();
});

// API Routes
app.use('/api', routes);

// Unknown API routes are always JSON 404s
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// ==========================================
// Frontend (production)
// ==========================================
// If the Angular build exists, serve it from this same server: one service, one domain, no CORS.
// Any non-API path returns index.html so Angular's router can handle it.
const FRONTEND_DIST = path.resolve(process.env.FRONTEND_DIST || '../frontend/dist/frontend/browser');
if (fs.existsSync(path.join(FRONTEND_DIST, 'index.html'))) {
  app.use(express.static(FRONTEND_DIST, { index: false, maxAge: '1h' }));
  app.get('/{*path}', (req, res) => {
    res.sendFile(path.join(FRONTEND_DIST, 'index.html'));
  });
  console.log(`🖥️  Serving frontend from ${FRONTEND_DIST}`);
} else {
  app.get('/', (req, res) => {
    res.json({ message: 'Atarline API Server', health: '/api/health' });
  });
}

// 404 for anything else
app.use((req, res) => {
  res.status(404).json({ error: 'Not Found' });
});

// centralized error handler
app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
  const status = err.status || 500;
  // Bad JSON and too-large bodies are the client's fault; anything else is ours
  if (status >= 500) logError(`Request failed (${req.method} ${req.path}):`, err, { route: `${req.method} ${req.path}` });
  else console.error(err?.message ?? err);
  const message = process.env.NODE_ENV === 'production' ? 'Internal Server Error' : (err.message || 'Internal Server Error');
  res.status(status).json({ error: message });
});

// Start server
app.listen(PORT, () => {
  console.log(`🚀 Server running on http://localhost:${PORT}`);
  startReminderScheduler();
});
