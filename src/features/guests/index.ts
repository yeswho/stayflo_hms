// Public API of the guests feature for other features. Client components import it too (the reservation
// page), so only pure, client-safe code here: server reads stay in queries.ts, which routes import directly.
export { formatPhone } from './model';
