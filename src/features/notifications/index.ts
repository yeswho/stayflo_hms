// Public API of the notifications feature for the worker (server side). A notification is something a
// role at a property should hear about (Unit 9.5), queued through the outbox topic `notification`, whose
// payload (src/server/topics.ts) lists the kinds and audiences.
export { notify } from './jobs';
