import { Router, type Request, type Response } from 'express';
import { HttpError } from '../lib/errors';
import { actorOf, authenticateToken, bearerToken } from '../middleware/auth';
import * as company from '../services/companyService';
import * as misc from '../services/miscServices';
import * as sync from '../services/syncService';
import { readImage, storeImage } from '../services/uploadService';
import { imageUpload } from './catalog';

export const miscRouter = Router();

miscRouter.get('/activity', async (req, res) => {
  res.json(await misc.listActivity(actorOf(req), req.query));
});
miscRouter.get('/search', async (req, res) => {
  res.json(await misc.globalSearch(actorOf(req), req.query));
});

miscRouter.post('/locations/start', async (req, res) => {
  res.json(await misc.startLocation(actorOf(req), req.body));
});
miscRouter.post('/locations/update', async (req, res) => {
  res.json(await misc.updateLocation(actorOf(req), req.body));
});
miscRouter.post('/locations/stop', async (req, res) => {
  await misc.stopLocation(actorOf(req), req.body);
  res.status(204).end();
});
miscRouter.get('/locations/mine', async (req, res) => {
  res.json({ location: await misc.myLocation(actorOf(req)) });
});
miscRouter.get('/locations', async (req, res) => {
  res.json({ items: await misc.listLocations(actorOf(req)) });
});

miscRouter.get('/settings/me', async (req, res) => {
  res.json(await misc.getMyPreferences(actorOf(req)));
});
miscRouter.patch('/settings/me', async (req, res) => {
  res.json(await misc.updateMyPreferences(actorOf(req), req.body));
});
miscRouter.get('/settings/company', async (_req, res) => {
  res.json(await company.getCompanySettings());
});
miscRouter.patch('/settings/company', async (req, res) => {
  res.json(await company.updateCompanySettings(actorOf(req), req.body));
});

miscRouter.post('/sync/push', async (req, res) => {
  res.json(await sync.push(actorOf(req), req.body));
});
miscRouter.get('/sync/pull', async (req, res) => {
  res.json(await sync.pull(actorOf(req), req.query));
});
miscRouter.get('/sync/status', async (req, res) => {
  res.json(await sync.status(actorOf(req)));
});

miscRouter.post('/uploads/image', imageUpload.single('file'), async (req, res) => {
  res.status(201).json(await storeImage(actorOf(req), req.file));
});

/**
 * Authenticated image download with its own JWT check (Bearer header, or
 * ?access_token= for <a href> links; the token is redacted from logs).
 * Mounted at /uploads/files/:name and /api/v1/uploads/files/:name.
 */
export async function serveUpload(req: Request, res: Response) {
  const token = bearerToken(req) ?? (typeof req.query.access_token === 'string' ? req.query.access_token : null);
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
  await authenticateToken(token);
  const name = String(req.params.name ?? '');
  const file = await readImage(name);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Length', String(file.size));
  res.setHeader('Cache-Control', 'private, max-age=86400, immutable');
  res.send(file.data);
}
