import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { defineSecret } from 'firebase-functions/params';
import { HttpsError, onCall, onRequest } from 'firebase-functions/v2/https';
import {
  prosesCreateFinePayment,
  prosesMidtransWebhook,
} from './payment-service.js';

if (!getApps().length) initializeApp();

const midtransServerKey = defineSecret('MIDTRANS_SERVER_KEY');
const midtransSignatureKey = defineSecret('MIDTRANS_SIGNATURE_KEY');

export const createFinePayment = onCall(
  {
    region: 'asia-southeast2',
    secrets: [midtransServerKey],
    minInstances: 0,
    maxInstances: 5,
    timeoutSeconds: 60,
  },
  async (request) => {
    if (!request.auth?.uid) {
      throw new HttpsError(
        'unauthenticated',
        'Anda harus login untuk membayar denda.',
      );
    }

    const payload =
      request.data && typeof request.data === 'object'
        ? (request.data as { tagihanId?: unknown; finishCallbackUrl?: unknown })
        : {};
    const tagihanId =
      typeof payload.tagihanId === 'string' ? payload.tagihanId.trim() : '';
    const finishCallbackUrl =
      typeof payload.finishCallbackUrl === 'string' &&
      payload.finishCallbackUrl.trim().startsWith('hadirin://')
        ? payload.finishCallbackUrl.trim()
        : null;

    if (!tagihanId) {
      throw new HttpsError('invalid-argument', 'tagihanId wajib diisi.');
    }

    return prosesCreateFinePayment(getFirestore(), {
      uid: request.auth.uid,
      tagihanId,
      serverKey: midtransServerKey.value(),
      isProduction: process.env.MIDTRANS_IS_PRODUCTION === 'true',
      finishCallbackUrl,
    });
  },
);

export const midtransWebhook = onRequest(
  {
    region: 'asia-southeast2',
    secrets: [midtransServerKey, midtransSignatureKey],
    minInstances: 0,
    maxInstances: 10,
    timeoutSeconds: 60,
  },
  async (req, res) => {
    if (req.method !== 'POST') {
      res.status(405).json({ ok: false, reason: 'METHOD_NOT_ALLOWED' });
      return;
    }

    const result = await prosesMidtransWebhook(
      getFirestore(),
      req.body,
      [midtransSignatureKey.value(), midtransServerKey.value()],
    );
    if (result.status >= 400) {
      console.warn('midtransWebhook rejected', {
        status: result.status,
        reason: result.reason ?? 'UNKNOWN',
        orderId: result.orderId ?? null,
      });
    }
    res.status(result.status).json(result);
  },
);
