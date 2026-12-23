import { EventEmitter } from 'node:events';
// `accountId` on a 'session' event names the only account whose live streams must re-check their sign-in.
export interface LiveEvent { type: string; hostelId?: string | null; studentId?: string | null; accountId?: string }
// In-process pub/sub for SSE. Fine for one server instance; swap for Postgres LISTEN/NOTIFY before scaling out.
export const bus = new EventEmitter();
bus.setMaxListeners(200);
export const publish = (e: LiveEvent) => bus.emit('live', e);
