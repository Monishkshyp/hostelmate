import type { Q } from './db.ts';

// Provider adapter. Only the DEVELOPMENT outbox exists: messages are stored in dev_outbox and are NOT
// delivered to any real inbox. A Resend/SMTP adapter implementing the same interface is still to be built
// and needs a verified sender (see docs/STATUS.md).
export interface EmailProvider { send(q: Q, to: string, subject: string, body: string): Promise<void>; }

export const devOutbox: EmailProvider = {
  async send(q, to, subject, body) {
    await q.query('INSERT INTO dev_outbox(to_email, subject, body) VALUES ($1,$2,$3)', [to, subject, body]);
  },
};
