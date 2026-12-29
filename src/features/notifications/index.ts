// Public API of the notifications feature for the worker (server side). A notification is something a
// role at a property should hear about (Unit 9.5), queued through the outbox topic `notification`; a guest's
// booking email goes through `notification.email` (Unit 10.3). Both are sent through the EmailProvider seam
// (ADR-032).
export { renderPartnerInvite } from './emails/render';
export { notify, sendBookingEmail, sendEmailOnce, sendGroupDepositReminder } from './jobs';
