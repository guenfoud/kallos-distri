import { Router } from 'express';
import { actorOf } from '../middleware/auth';
import { authorize } from '../lib/permissions';
import * as debts from '../services/debtService';
import * as markets from '../services/marketService';
import * as products from '../services/productService';
import * as users from '../services/userService';
import * as visits from '../services/visitService';

// ── users ────────────────────────────────────────────────────────────────────
export const usersRouter = Router();

usersRouter.get('/', async (req, res) => {
  res.json(await users.listUsers(actorOf(req), req.query));
});
usersRouter.post('/', async (req, res) => {
  res.status(201).json(await users.createUser(actorOf(req), req.body));
});
usersRouter.get('/employees', async (req, res) => {
  authorize(actorOf(req), 'users.read');
  res.json({ items: await users.activeEmployees() });
});
usersRouter.patch('/me/profile', async (req, res) => {
  res.json(await users.updateOwnProfile(actorOf(req), req.body));
});
usersRouter.get('/:id', async (req, res) => {
  res.json(await users.getUser(actorOf(req), req.params.id));
});
usersRouter.patch('/:id', async (req, res) => {
  res.json(await users.updateUser(actorOf(req), req.params.id, req.body));
});
usersRouter.post('/:id/reset-password', async (req, res) => {
  res.json(await users.resetPassword(actorOf(req), req.params.id));
});

// ── markets, notes, market prices, market debt ───────────────────────────────
export const marketsRouter = Router();

marketsRouter.get('/markets', async (req, res) => {
  res.json(await markets.listMarkets(actorOf(req), req.query));
});
marketsRouter.post('/markets', async (req, res) => {
  const result = await markets.createMarket(actorOf(req), req.body);
  res.status(201).json(result);
});
marketsRouter.get('/markets/duplicates/check', async (req, res) => {
  res.json(await markets.checkDuplicates(actorOf(req), req.query));
});
marketsRouter.get('/markets/:id', async (req, res) => {
  res.json(await markets.getMarket(actorOf(req), req.params.id));
});
marketsRouter.patch('/markets/:id', async (req, res) => {
  res.json(await markets.updateMarket(actorOf(req), req.params.id, req.body));
});
marketsRouter.post('/markets/:id/archive', async (req, res) => {
  res.json(await markets.archiveMarket(actorOf(req), req.params.id));
});
marketsRouter.post('/markets/:id/reactivate', async (req, res) => {
  res.json(await markets.reactivateMarket(actorOf(req), req.params.id));
});
marketsRouter.post('/markets/:id/assign', async (req, res) => {
  res.json(await markets.assignMarket(actorOf(req), req.params.id, req.body));
});
marketsRouter.get('/markets/:id/notes', async (req, res) => {
  res.json({ items: await markets.listNotes(actorOf(req), req.params.id) });
});
marketsRouter.post('/markets/:id/notes', async (req, res) => {
  res.status(201).json(await markets.createNote(actorOf(req), req.params.id, req.body));
});
marketsRouter.patch('/market-notes/:id', async (req, res) => {
  res.json(await markets.updateNote(actorOf(req), req.params.id, req.body));
});
marketsRouter.delete('/market-notes/:id', async (req, res) => {
  await markets.deleteNote(actorOf(req), req.params.id);
  res.status(204).end();
});
marketsRouter.get('/markets/:id/prices', async (req, res) => {
  res.json({ items: await products.listMarketPrices(actorOf(req), req.params.id) });
});
marketsRouter.put('/markets/:id/prices/:productId', async (req, res) => {
  res.json(await products.setMarketPrice(actorOf(req), req.params.id, req.params.productId, req.body));
});
marketsRouter.delete('/markets/:id/prices/:productId', async (req, res) => {
  await products.deleteMarketPrice(actorOf(req), req.params.id, req.params.productId);
  res.status(204).end();
});
marketsRouter.get('/markets/:id/debt', async (req, res) => {
  res.json(await debts.marketDebt(actorOf(req), req.params.id));
});
marketsRouter.get('/markets/:id/statement', async (req, res) => {
  res.json(await debts.marketStatement(actorOf(req), req.params.id, req.query));
});

// ── visits ───────────────────────────────────────────────────────────────────
export const visitsRouter = Router();

visitsRouter.post('/checkin', async (req, res) => {
  res.status(201).json(await visits.checkIn(actorOf(req), req.body));
});
visitsRouter.get('/active', async (req, res) => {
  res.json(await visits.activeVisits(actorOf(req)));
});
visitsRouter.get('/', async (req, res) => {
  res.json(await visits.listVisits(actorOf(req), req.query));
});
visitsRouter.get('/:id', async (req, res) => {
  res.json(await visits.getVisit(actorOf(req), req.params.id));
});
visitsRouter.post('/:id/checkout', async (req, res) => {
  res.json(await visits.checkOut(actorOf(req), req.params.id, req.body));
});
visitsRouter.post('/:id/cancel', async (req, res) => {
  res.json(await visits.cancelVisit(actorOf(req), req.params.id, req.body));
});
visitsRouter.patch('/:id', async (req, res) => {
  res.json(await visits.editVisit(actorOf(req), req.params.id, req.body));
});
