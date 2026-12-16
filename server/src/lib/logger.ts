import { config } from '../config';

type Level = 'error' | 'info';

function emit(level: Level, msg: string, data?: Record<string, unknown>) {
  if (config.logLevel === 'silent') return;
  if (config.logLevel === 'error' && level !== 'error') return;
  const line = JSON.stringify({ t: new Date().toISOString(), level, msg, ...data });
  if (level === 'error') console.error(line);
  else console.log(line);
}

export const logger = {
  info: (msg: string, data?: Record<string, unknown>) => emit('info', msg, data),
  error: (msg: string, data?: Record<string, unknown>) => emit('error', msg, data),
};
