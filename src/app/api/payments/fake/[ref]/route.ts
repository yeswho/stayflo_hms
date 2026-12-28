import type { NextRequest } from 'next/server';
import { fakePayment, fakePaymentAnswer } from '@/features/payments';
import { fakePaymentsEnabled } from '@/libs/FakePaymentsEnv';
import { formatMoney } from '@/utils/money';

// The fake gateway's payment page (Unit 10.3): development and the end-to-end test only (PAYMENTS_FAKE=1),
// 404 otherwise. Pay or Cancel, then the browser goes to our gateway callback as a real gateway's would.

type Params = { params: Promise<{ ref: string }> };

const REF = /^fake_[0-9a-f]{32}$/;
const notFound = () => new Response('Not found', { status: 404 });

export async function GET(_request: NextRequest, { params }: Params) {
  const { ref } = await params;
  const payment = fakePaymentsEnabled() && REF.test(ref) ? fakePayment(ref) : null;
  if (!payment) {
    return notFound();
  }
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Test gateway</title>
<style>body{font:16px/1.5 system-ui,sans-serif;background:#fafafa;color:#18181b;margin:0;display:grid;place-items:center;min-height:100vh}main{background:#fff;border:1px solid #e4e4e7;padding:32px;max-width:360px;width:100%}h1{font-size:20px;margin:0 0 4px}p{margin:0 0 24px;color:#52525b}strong{font-variant-numeric:tabular-nums;color:#18181b}form{display:flex;gap:12px}button{min-height:44px;padding:0 20px;font:inherit;border:1px solid #18181b;background:#fff;color:#18181b;cursor:pointer}button[value=paid]{background:#18181b;color:#fff}</style></head>
<body><main><h1>Test gateway</h1><p>No money moves. Amount <strong>${formatMoney(payment.amountMinor, 'NPR')}</strong>, ${payment.state}.</p>
<form method="post"><button name="answer" value="paid">Pay</button><button name="answer" value="cancelled">Cancel</button></form></main></body></html>`;
  return new Response(html, { headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
}

export async function POST(request: NextRequest, { params }: Params) {
  const { ref } = await params;
  if (!fakePaymentsEnabled() || !REF.test(ref)) {
    return notFound();
  }
  const form = await request.formData().catch(() => new FormData());
  const answer = form.get('answer');
  const next = answer === 'paid' || answer === 'cancelled' ? fakePaymentAnswer(ref, answer) : null;
  return next ? Response.redirect(next, 303) : notFound();
}
