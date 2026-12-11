import type { Q } from './db.ts';

// Transactional provider interface. Development messages stay local; mailQueue.ts provides encrypted SES delivery.
export interface EmailProvider { send(q: Q, to: string, subject: string, body: string): Promise<void>; }

export const devOutbox: EmailProvider = {
  async send(q, to, subject, body) {
    await q.query('INSERT INTO dev_outbox(to_email, subject, body) VALUES ($1,$2,$3)', [to, subject, body]);
  },
};
