import { Router, type NextFunction, type Request, type Response } from 'express';
import { actorOf, authenticateToken, bearerToken, requireAuth, requirePasswordChanged } from '../middleware/auth';
import { loginLimiterPerIp, loginLimiterPerLogin } from '../middleware/http';
import * as auth from '../services/authService';
import * as legal from '../services/legalService';

const ua = (req: Request) => req.get('user-agent') ?? undefined;

/** Attaches the actor when a valid token is present; never fails. */
async function optionalAuth(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (token) {
    try {
      req.actor = (await authenticateToken(token)).actor;
    } catch {
      /* expired or revoked token: logout still works with the refresh token */
    }
  }
  next();
}

export const authRouter = Router();

authRouter.post('/login', loginLimiterPerIp, loginLimiterPerLogin, async (req, res) => {
  res.json(await auth.login(req.body, ua(req)));
});

authRouter.post('/refresh', async (req, res) => {
  res.json(await auth.refresh(req.body, ua(req)));
});

authRouter.post('/logout', optionalAuth, async (req, res) => {
  await auth.logout(req.body, req.actor);
  res.status(204).end();
});

authRouter.post('/change-password', requireAuth, async (req, res) => {
  res.json(await auth.changePassword(actorOf(req), req.body, ua(req)));
});

authRouter.get('/me', requireAuth, async (req, res) => {
  res.json(await auth.me(actorOf(req)));
});

export const legalRouter = Router();

legalRouter.get('/terms', (req, res) => {
  res.json(legal.getDocument('terms', typeof req.query.lang === 'string' ? req.query.lang : undefined));
});

legalRouter.get('/privacy', (req, res) => {
  res.json(legal.getDocument('privacy', typeof req.query.lang === 'string' ? req.query.lang : undefined));
});

legalRouter.get('/status', requireAuth, async (req, res) => {
  res.json(await legal.legalStatus(actorOf(req).id));
});

legalRouter.post('/accept', requireAuth, requirePasswordChanged, async (req, res) => {
  res.json(await legal.accept(actorOf(req), req.body));
});
