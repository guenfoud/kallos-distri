import { afterAll, beforeAll } from 'vitest';
import { resetRateLimiters } from '../src/middleware/http';
import { closeServer, startServer } from './helpers';

// Runs before every test file (vitest setupFiles).
beforeAll(async () => {
  resetRateLimiters();
  await startServer();
});
afterAll(closeServer);
