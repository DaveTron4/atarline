import { inTransaction } from '../utils/transaction.js';
import { closeDay, getDayReport, listCloses } from '../services/endOfDay.service.js';

// End of day: the day's money split three ways, the cash drawer, and closing the day.
// The rules live in services/endOfDay.service.ts.

// GET /api/end-of-day?day=YYYY-MM-DD  (default: today in the store's time zone)
const getDay = inTransaction((db, actor, req) => getDayReport(db, actor, req.query['day']));

// POST /api/end-of-day/close  { day?, counted_cash, opening_cash?, cash_out?, deposit?, note? }
const close = inTransaction((db, actor, req) => closeDay(db, actor, req.body?.day, req.body));

// GET /api/end-of-day/history?from=&to=  ("See totals and history")
const history = inTransaction((db, actor, req) => listCloses(db, actor.tenantId, req.query));

export default { getDay, close, history };
