import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import {
  formatRupiahServer,
  parseTimestampMs,
  PEMBAYARAN_DENDA_COLLECTION,
  TAGIHAN_DENDA_COLLECTION,
  type StatusPembayaranTagihan,
  type StatusTransaksiMidtrans,
} from '../fines/fine-contract.js';
import {
  EVENT_COLLECTION,
  hash as hashEventId,
  type NotificationInput,
} from '../notifications/notification-contract.js';
import { notificationJob } from '../notifications/send-notification.js';
import {
  buildMidtransOrderId,
  createMidtransSnapTransaction,
  MidtransApiError,
  normalizeMidtransStatus,
  parseMidtransGrossAmountRupiah,
  verifyMidtransSignature,
} from './midtrans-client.js';

const PENDING_REUSE_MAX_AGE_MS = 12 * 60 * 60 * 1000;

export interface CreateFinePaymentResult {
  orderId: string;
  tagihanId: string;
  nominal: number;
  snapToken: string;
  redirectUrl: string;
  reused: boolean;
}

export interface MidtransWebhookPayload {
  order_id?: unknown;
  status_code?: unknown;
  gross_amount?: unknown;
  signature_key?: unknown;
  transaction_status?: unknown;
  fraud_status?: unknown;
  payment_type?: unknown;
  transaction_id?: unknown;
  settlement_time?: unknown;
}

export interface WebhookProcessResult {
  status: number;
  ok: boolean;
  reason?: string;
  orderId?: string;
  tagihanId?: string;
  paymentStatus?: StatusTransaksiMidtrans;
  tagihanStatus?: StatusPembayaranTagihan;
  idempotent?: boolean;
}

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function buildPaymentNotification(params: {
  status: StatusTransaksiMidtrans;
  orderId: string;
  tagihanId: string;
  uid: string;
  nominal: number;
  judulSesi?: string | null;
}): NotificationInput {
  const konteks = params.judulSesi?.trim() || 'denda keterlambatan';
  const nominalText = formatRupiahServer(params.nominal);

  if (params.status === 'SUCCESS') {
    return {
      eventId: `pembayaran_berhasil:${params.tagihanId}`,
      type: 'PEMBAYARAN_BERHASIL',
      entityId: params.tagihanId,
      routeKey: 'DENDA',
      recipientUids: [params.uid],
      title: 'Pembayaran denda berhasil',
      body: `Pembayaran ${nominalText} untuk ${konteks} telah terverifikasi lunas.`.slice(
        0,
        490,
      ),
    };
  }

  if (params.status === 'PENDING') {
    return {
      eventId: `pembayaran_menunggu:${params.orderId}`,
      type: 'PEMBAYARAN_MENUNGGU',
      entityId: params.tagihanId,
      routeKey: 'DENDA',
      recipientUids: [params.uid],
      title: 'Menunggu pembayaran denda',
      body: `Selesaikan pembayaran ${nominalText} untuk ${konteks} sebelum batas waktu berakhir.`.slice(
        0,
        490,
      ),
    };
  }

  return {
    eventId: `pembayaran_gagal:${params.orderId}`,
    type: 'PEMBAYARAN_GAGAL',
    entityId: params.tagihanId,
    routeKey: 'DENDA',
    recipientUids: [params.uid],
    title: 'Pembayaran denda gagal',
    body: `Pembayaran ${nominalText} untuk ${konteks} tidak berhasil atau kedaluwarsa. Anda dapat mencoba membayar kembali.`.slice(
      0,
      490,
    ),
  };
}

export async function prosesCreateFinePayment(
  db: Firestore,
  params: {
    uid: string;
    tagihanId: string;
    serverKey: string;
    isProduction?: boolean;
    finishCallbackUrl?: string | null;
    nowMs?: number;
    createSnapFn?: typeof createMidtransSnapTransaction;
  },
): Promise<CreateFinePaymentResult> {
  const tagihanId = params.tagihanId.trim();
  if (!tagihanId || tagihanId.includes('/') || tagihanId.length > 256) {
    throw new HttpsError('invalid-argument', 'ID tagihan denda tidak valid.');
  }

  const nowMs = params.nowMs ?? Date.now();
  const tagihanRef = db.collection(TAGIHAN_DENDA_COLLECTION).doc(tagihanId);
  const penggunaRef = db.collection('pengguna').doc(params.uid);

  const initial = await db.runTransaction(async (tx) => {
    const [tagihanSnap, penggunaSnap] = await Promise.all([
      tx.get(tagihanRef),
      tx.get(penggunaRef),
    ]);

    if (!tagihanSnap.exists) {
      throw new HttpsError('not-found', 'Tagihan denda tidak ditemukan.');
    }

    const tagihan = tagihanSnap.data() ?? {};
    if (tagihan.uid !== params.uid) {
      throw new HttpsError(
        'permission-denied',
        'Anda tidak berwenang membayar tagihan ini.',
      );
    }

    if (tagihan.statusPembayaran === 'PAID') {
      throw new HttpsError(
        'failed-precondition',
        'Tagihan denda ini sudah lunas.',
      );
    }

    const nominal =
      typeof tagihan.nominal === 'number' && Number.isSafeInteger(tagihan.nominal)
        ? tagihan.nominal
        : 0;
    if (nominal <= 0) {
      throw new HttpsError(
        'failed-precondition',
        'Nominal tagihan denda tidak valid.',
      );
    }

    const latestOrderId = nonEmptyString(tagihan.latestOrderId);
    const existingPaymentSnap = latestOrderId
      ? await tx.get(db.collection(PEMBAYARAN_DENDA_COLLECTION).doc(latestOrderId))
      : null;

    if (existingPaymentSnap?.exists) {
      const existing = existingPaymentSnap.data() ?? {};
      const existingUrl = nonEmptyString(existing.snapRedirectUrl);
      const existingToken = nonEmptyString(existing.snapToken);
      const dibuatMs = parseTimestampMs(existing.dibuatPada);
      if (
        existing.status === 'PENDING' &&
        existing.nominal === nominal &&
        existingUrl &&
        existingToken &&
        dibuatMs !== null &&
        nowMs - dibuatMs < PENDING_REUSE_MAX_AGE_MS
      ) {
        return {
          reusable: true as const,
          result: {
            orderId: latestOrderId!,
            tagihanId,
            nominal,
            snapToken: existingToken,
            redirectUrl: existingUrl,
            reused: true,
          },
        };
      }
    }

    const nextAttempt =
      typeof tagihan.paymentAttemptCount === 'number' &&
      Number.isFinite(tagihan.paymentAttemptCount)
        ? Math.max(1, Math.trunc(tagihan.paymentAttemptCount) + 1)
        : 1;

    const pengguna = penggunaSnap.exists ? (penggunaSnap.data() ?? {}) : {};
    return {
      reusable: false as const,
      nominal,
      nextAttempt,
      judulSesi: nonEmptyString(tagihan.judulSesi),
      namaKelas: nonEmptyString(tagihan.namaKelas),
      customerName:
        nonEmptyString(tagihan.namaMahasiswa) ?? nonEmptyString(pengguna.nama),
      customerEmail: nonEmptyString(pengguna.email),
    };
  });

  if (initial.reusable) {
    return initial.result;
  }

  const orderId = buildMidtransOrderId(tagihanId, initial.nextAttempt, nowMs);
  const itemLabel = `Denda ${initial.namaKelas || initial.judulSesi || 'Praktikum'}`;
  const snapFn = params.createSnapFn ?? createMidtransSnapTransaction;

  let snap: { token: string; redirect_url: string };
  try {
    snap = await snapFn({
      serverKey: params.serverKey,
      orderId,
      grossAmount: initial.nominal,
      itemId: tagihanId,
      itemName: itemLabel,
      customerName: initial.customerName,
      customerEmail: initial.customerEmail,
      finishCallbackUrl: params.finishCallbackUrl,
      isProduction: params.isProduction,
    });
  } catch (error) {
    if (error instanceof MidtransApiError) {
      throw new HttpsError(
        'unavailable',
        `Gagal membuat transaksi pembayaran Midtrans: ${error.message}`,
      );
    }
    throw new HttpsError(
      'unavailable',
      'Layanan pembayaran sedang tidak tersedia. Coba lagi nanti.',
    );
  }

  const paymentRef = db.collection(PEMBAYARAN_DENDA_COLLECTION).doc(orderId);
  const dibuatPada = Timestamp.fromMillis(nowMs);

  await db.runTransaction(async (tx) => {
    const [freshTagihanSnap, freshPaymentSnap] = await Promise.all([
      tx.get(tagihanRef),
      tx.get(paymentRef),
    ]);

    if (!freshTagihanSnap.exists) {
      throw new HttpsError('not-found', 'Tagihan denda tidak ditemukan.');
    }
    const freshTagihan = freshTagihanSnap.data() ?? {};
    if (freshTagihan.statusPembayaran === 'PAID') {
      throw new HttpsError(
        'failed-precondition',
        'Tagihan denda ini sudah lunas.',
      );
    }

    if (!freshPaymentSnap.exists) {
      tx.set(paymentRef, {
        orderId,
        tagihanId,
        presensiId: nonEmptyString(freshTagihan.presensiId) ?? tagihanId,
        sesiId: nonEmptyString(freshTagihan.sesiId) ?? '',
        kelasId: nonEmptyString(freshTagihan.kelasId) ?? '',
        uid: params.uid,
        asistenUid: nonEmptyString(freshTagihan.asistenUid),
        namaMahasiswa: initial.customerName,
        nim: nonEmptyString(freshTagihan.nim),
        namaKelas: initial.namaKelas,
        judulSesi: initial.judulSesi,
        nominal: initial.nominal,
        status: 'PENDING' satisfies StatusTransaksiMidtrans,
        midtransTransactionStatus: 'pending',
        snapToken: snap.token,
        snapRedirectUrl: snap.redirect_url,
        paymentType: null,
        midtransTransactionId: null,
        dibuatPada,
        diperbaruiPada: dibuatPada,
        selesaiPada: null,
      });
    }

    tx.set(tagihanRef, {
      ...freshTagihan,
      statusPembayaran: 'PENDING' satisfies StatusPembayaranTagihan,
      latestOrderId: orderId,
      latestPaymentStatus: 'pending',
      paymentAttemptCount: initial.nextAttempt,
      diperbaruiPada: dibuatPada,
    });
  });

  return {
    orderId,
    tagihanId,
    nominal: initial.nominal,
    snapToken: snap.token,
    redirectUrl: snap.redirect_url,
    reused: false,
  };
}

export async function prosesMidtransWebhook(
  db: Firestore,
  rawPayload: unknown,
  serverKeyOrKeys: string | readonly string[],
  nowMs = Date.now(),
): Promise<WebhookProcessResult> {
  if (!rawPayload || typeof rawPayload !== 'object') {
    return { status: 400, ok: false, reason: 'INVALID_PAYLOAD' };
  }

  const body = rawPayload as MidtransWebhookPayload;
  const orderId = nonEmptyString(body.order_id);
  const statusCode = nonEmptyString(body.status_code);
  const grossAmountStr = nonEmptyString(body.gross_amount);
  const signatureKey = nonEmptyString(body.signature_key);
  const transactionStatus = nonEmptyString(body.transaction_status);
  const fraudStatus = nonEmptyString(body.fraud_status);

  if (
    !orderId ||
    !statusCode ||
    !grossAmountStr ||
    !signatureKey ||
    !transactionStatus
  ) {
    return { status: 400, ok: false, reason: 'MISSING_FIELDS' };
  }

  const verificationKeys = (
    Array.isArray(serverKeyOrKeys) ? serverKeyOrKeys : [serverKeyOrKeys]
  )
    .map((key) => (typeof key === 'string' ? key.trim() : ''))
    .filter(Boolean);

  const signatureValid = verificationKeys.some((key) =>
    verifyMidtransSignature({
      orderId,
      statusCode,
      grossAmount: grossAmountStr,
      serverKey: key,
      signatureKey,
    }),
  );

  if (!signatureValid) {
    return { status: 403, ok: false, reason: 'INVALID_SIGNATURE', orderId };
  }

  const mappedStatus = normalizeMidtransStatus({
    transactionStatus,
    fraudStatus,
  });
  if (!mappedStatus) {
    return { status: 200, ok: true, reason: 'IGNORED_STATUS', orderId };
  }

  const parsedGrossAmount = parseMidtransGrossAmountRupiah(grossAmountStr);
  const paymentRef = db.collection(PEMBAYARAN_DENDA_COLLECTION).doc(orderId);
  const sekarang = Timestamp.fromMillis(nowMs);

  return db.runTransaction(async (tx) => {
    const paymentSnap = await tx.get(paymentRef);
    if (!paymentSnap.exists) {
      return { status: 404, ok: false, reason: 'ORDER_NOT_FOUND', orderId };
    }

    const payment = paymentSnap.data() ?? {};
    const nominalServer =
      typeof payment.nominal === 'number' ? payment.nominal : -1;

    if (parsedGrossAmount === null || parsedGrossAmount !== nominalServer) {
      return {
        status: 400,
        ok: false,
        reason: 'AMOUNT_MISMATCH',
        orderId,
      };
    }

    const tagihanId = nonEmptyString(payment.tagihanId);
    const uid = nonEmptyString(payment.uid);
    if (!tagihanId || !uid) {
      return { status: 400, ok: false, reason: 'CORRUPT_PAYMENT', orderId };
    }

    const tagihanRef = db.collection(TAGIHAN_DENDA_COLLECTION).doc(tagihanId);
    const notifInput = buildPaymentNotification({
      status: mappedStatus,
      orderId,
      tagihanId,
      uid,
      nominal: nominalServer,
      judulSesi: nonEmptyString(payment.judulSesi),
    });
    const notifRef = db
      .collection(EVENT_COLLECTION)
      .doc(hashEventId(notifInput.eventId));

    const [tagihanSnap, notifSnap] = await Promise.all([
      tx.get(tagihanRef),
      tx.get(notifRef),
    ]);

    const currentPaymentStatus = nonEmptyString(payment.status);
    // Idempotency & anti-downgrade: once SUCCESS, never revert to PENDING or FAILED.
    if (currentPaymentStatus === 'SUCCESS') {
      return {
        status: 200,
        ok: true,
        orderId,
        tagihanId,
        paymentStatus: 'SUCCESS',
        tagihanStatus: 'PAID',
        idempotent: true,
      };
    }

    const tagihan = tagihanSnap.exists ? (tagihanSnap.data() ?? {}) : null;
    const tagihanSudahLunas = tagihan?.statusPembayaran === 'PAID';
    const nextPaymentStatus: StatusTransaksiMidtrans = mappedStatus;

    const alreadySameState =
      currentPaymentStatus === nextPaymentStatus &&
      nonEmptyString(payment.midtransTransactionStatus) ===
        transactionStatus.toLowerCase();

    if (!alreadySameState) {
      tx.set(paymentRef, {
        ...payment,
        status: nextPaymentStatus,
        midtransTransactionStatus: transactionStatus.toLowerCase(),
        midtransStatusCode: statusCode,
        midtransTransactionId: nonEmptyString(body.transaction_id),
        paymentType: nonEmptyString(body.payment_type),
        settlementTime: nonEmptyString(body.settlement_time),
        diperbaruiPada: sekarang,
        selesaiPada:
          nextPaymentStatus === 'SUCCESS'
            ? payment.selesaiPada ?? sekarang
            : (payment.selesaiPada ?? null),
      });
    }

    let nextTagihanStatus: StatusPembayaranTagihan = 'PENDING';
    if (tagihan) {
      if (tagihanSudahLunas) {
        nextTagihanStatus = 'PAID';
      } else if (nextPaymentStatus === 'SUCCESS') {
        nextTagihanStatus = 'PAID';
        tx.set(tagihanRef, {
          ...tagihan,
          statusPembayaran: 'PAID' satisfies StatusPembayaranTagihan,
          latestOrderId: orderId,
          latestPaymentStatus: transactionStatus.toLowerCase(),
          lunasPada: tagihan.lunasPada ?? sekarang,
          diperbaruiPada: sekarang,
        });
      } else {
        const latestOrderId = nonEmptyString(tagihan.latestOrderId);
        const isLatestAttempt = !latestOrderId || latestOrderId === orderId;
        if (isLatestAttempt) {
          nextTagihanStatus = nextPaymentStatus === 'FAILED' ? 'FAILED' : 'PENDING';
          tx.set(tagihanRef, {
            ...tagihan,
            statusPembayaran: nextTagihanStatus,
            latestOrderId: orderId,
            latestPaymentStatus: transactionStatus.toLowerCase(),
            diperbaruiPada: sekarang,
          });
        } else {
          nextTagihanStatus =
            (tagihan.statusPembayaran as StatusPembayaranTagihan) ?? 'PENDING';
        }
      }
    }

    const shouldNotify =
      !notifSnap.exists &&
      !(tagihanSudahLunas && nextPaymentStatus !== 'SUCCESS') &&
      !alreadySameState;

    if (shouldNotify) {
      const job = notificationJob(notifInput, sekarang);
      tx.set(notifRef, job.data);
    }

    return {
      status: 200,
      ok: true,
      orderId,
      tagihanId,
      paymentStatus: nextPaymentStatus,
      tagihanStatus: nextTagihanStatus,
      idempotent: alreadySameState,
    };
  });
}
