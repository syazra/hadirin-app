import { createHash, timingSafeEqual } from 'node:crypto';
import type { StatusTransaksiMidtrans } from '../fines/fine-contract.js';

export const MIDTRANS_SANDBOX_SNAP_URL =
  'https://app.sandbox.midtrans.com/snap/v1/transactions';
export const MIDTRANS_PRODUCTION_SNAP_URL =
  'https://app.midtrans.com/snap/v1/transactions';

export interface MidtransSnapResponse {
  token: string;
  redirect_url: string;
}

export class MidtransApiError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
    this.name = 'MidtransApiError';
  }
}

/**
 * Generates a Midtrans-compliant `order_id` (<= 50 chars, `[A-Za-z0-9._-]`).
 */
export function buildMidtransOrderId(
  idTagihan: string,
  attemptNumber: number,
  nowMs = Date.now(),
): string {
  const safeBase = idTagihan.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 22) || 'denda';
  const digest = createHash('sha256').update(idTagihan).digest('hex').slice(0, 6);
  const seq = Math.max(1, Math.trunc(attemptNumber)).toString(36);
  const timePart = Math.max(0, Math.trunc(nowMs)).toString(36);
  return `hdr-${safeBase}-${digest}-${seq}-${timePart}`.slice(0, 50);
}

export function computeMidtransSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
}): string {
  return createHash('sha512')
    .update(
      `${params.orderId}${params.statusCode}${params.grossAmount}${params.serverKey}`,
    )
    .digest('hex');
}

export function verifyMidtransSignature(params: {
  orderId: string;
  statusCode: string;
  grossAmount: string;
  serverKey: string;
  signatureKey: string;
}): boolean {
  if (!params.signatureKey || !params.serverKey) return false;
  const expected = computeMidtransSignature(params);
  const actualBuf = Buffer.from(params.signatureKey.trim().toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(expected.toLowerCase(), 'utf8');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function normalizeMidtransStatus(params: {
  transactionStatus: string;
  fraudStatus?: string | null;
}): StatusTransaksiMidtrans | null {
  const txStatus = params.transactionStatus.trim().toLowerCase();
  const fraud = params.fraudStatus?.trim().toLowerCase() ?? '';

  switch (txStatus) {
    case 'settlement':
      return 'SUCCESS';
    case 'capture':
      if (!fraud || fraud === 'accept') return 'SUCCESS';
      if (fraud === 'challenge') return 'PENDING';
      return 'FAILED';
    case 'pending':
    case 'authorize':
      return 'PENDING';
    case 'deny':
    case 'cancel':
    case 'expire':
    case 'failure':
    case 'refund':
    case 'partial_refund':
      return 'FAILED';
    default:
      return null;
  }
}

export function parseMidtransGrossAmountRupiah(grossAmount: string): number | null {
  const trimmed = grossAmount.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  const [wholePart, fracPart] = trimmed.split('.');
  if (fracPart && Number(fracPart) !== 0) return null;
  const parsed = Number(wholePart);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) return null;
  return parsed;
}

export async function createMidtransSnapTransaction(params: {
  serverKey: string;
  orderId: string;
  grossAmount: number;
  itemId: string;
  itemName: string;
  customerName?: string | null;
  customerEmail?: string | null;
  finishCallbackUrl?: string | null;
  isProduction?: boolean;
  fetchImpl?: typeof fetch;
}): Promise<MidtransSnapResponse> {
  const serverKey = params.serverKey.trim();
  if (!serverKey) {
    throw new MidtransApiError(500, 'MIDTRANS_SERVER_KEY belum dikonfigurasi.');
  }
  const grossAmount = Math.trunc(params.grossAmount);
  if (!Number.isSafeInteger(grossAmount) || grossAmount <= 0) {
    throw new MidtransApiError(400, 'Nominal transaksi tidak valid.');
  }

  const endpoint = params.isProduction
    ? MIDTRANS_PRODUCTION_SNAP_URL
    : MIDTRANS_SANDBOX_SNAP_URL;
  const authToken = Buffer.from(`${serverKey}:`).toString('base64');
  const fetchFn = params.fetchImpl ?? fetch;

  const body: Record<string, unknown> = {
    transaction_details: {
      order_id: params.orderId,
      gross_amount: grossAmount,
    },
    item_details: [
      {
        id: params.itemId.slice(0, 50),
        price: grossAmount,
        quantity: 1,
        name: params.itemName.slice(0, 50),
      },
    ],
  };

  if (params.customerName || params.customerEmail) {
    body.customer_details = {
      ...(params.customerName ? { first_name: params.customerName.slice(0, 50) } : {}),
      ...(params.customerEmail ? { email: params.customerEmail.slice(0, 80) } : {}),
    };
  }

  if (params.finishCallbackUrl) {
    body.callbacks = {
      finish: params.finishCallbackUrl,
    };
  }

  const response = await fetchFn(endpoint, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      Authorization: `Basic ${authToken}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  });

  const payload = (await response.json().catch(() => null)) as
    | {
        token?: unknown;
        redirect_url?: unknown;
        error_messages?: unknown;
      }
    | null;

  if (!response.ok) {
    const detail = Array.isArray(payload?.error_messages)
      ? payload.error_messages.map(String).join('; ')
      : `Midtrans Snap HTTP ${response.status}`;
    throw new MidtransApiError(response.status, detail);
  }

  const token = typeof payload?.token === 'string' ? payload.token.trim() : '';
  const redirectUrl =
    typeof payload?.redirect_url === 'string' ? payload.redirect_url.trim() : '';

  if (!token || !redirectUrl) {
    throw new MidtransApiError(
      502,
      'Respons Midtrans Snap tidak menyertakan token dan redirect_url.',
    );
  }

  return { token, redirect_url: redirectUrl };
}
