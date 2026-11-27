import { EventEmitter } from 'node:events';
export interface LiveEvent { type: string; hostelId?: string | null; studentId?: string | null }
// In-process pub/sub for SSE. Fine for one server instance; swap for Postgres LISTEN/NOTIFY before scaling out.
export const bus = new EventEmitter();
bus.setMaxListeners(200);
export const publish = (e: LiveEvent) => bus.emit('live', e);
