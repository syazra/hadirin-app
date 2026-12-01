const assert = require('node:assert/strict');
const test = require('node:test');
const { Timestamp } = require('firebase-admin/firestore');
const {
  computeMidtransSignature,
  normalizeMidtransStatus,
  verifyMidtransSignature,
} = require('../../lib/payments/midtrans-client');
const {
  prosesCreateFinePayment,
  prosesMidtransWebhook,
} = require('../../lib/payments/payment-service');

const SERVER_KEY = 'SB-Mid-server-TEST-KEY-12345';

function createMockDb(initialEntries = []) {
  const docs = new Map(initialEntries);
  let lock = Promise.resolve();

  const makeDocRef = (path) => ({
    path,
    id: path.split('/').at(-1),
  });

  const db = {
    docs,
    collection: (name) => ({
      doc: (id) => makeDocRef(`${name}/${id}`),
    }),
    runTransaction(fn) {
      const op = lock.then(async () => {
        const writes = [];
        let wrote = false;
        const tx = {
          async get(target) {
            assert.equal(wrote, false, 'Transaction must read before writes');
            const data = docs.get(target.path);
            return {
              id: target.id,
              exists: data !== undefined,
              data: () => data,
            };
          },
          set(ref, data) {
            wrote = true;
            writes.push(() => docs.set(ref.path, data));
          },
        };
        const result = await fn(tx);
        for (const apply of writes) apply();
        return result;
      });
      lock = op.catch(() => {});
      return op;
    },
  };

  return db;
}

function seedFineDb(overrides = {}) {
  const sekarang = Timestamp.fromMillis(1_760_000_000_000);
  const db = createMockDb([
    [
      'tagihanDenda/sesi-1_mhs-1',
      {
        idTagihan: 'sesi-1_mhs-1',
        presensiId: 'sesi-1_mhs-1',
        sesiId: 'sesi-1',
        kelasId: 'kelas-1',
        uid: 'mhs-1',
        asistenUid: 'asisten-1',
        namaMahasiswa: 'Budi',
        nim: '240601',
        namaKelas: 'PPK A',
        judulSesi: 'Pertemuan 2',
        nominal: 20_000,
        statusPembayaran: 'UNPAID',
        keterlambatanMenit: 12,
        gracePeriodMenit: 10,
        latestOrderId: null,
        dibuatPada: sekarang,
        diperbaruiPada: sekarang,
        lunasPada: null,
        ...overrides,
      },
    ],
    ['pengguna/mhs-1', { uid: 'mhs-1', nama: 'Budi', email: 'budi@example.com' }],
    ['presensi/sesi-1_mhs-1', { idPresensi: 'sesi-1_mhs-1', uid: 'mhs-1', jarakMeter: 5 }],
    ['izin/sesi-1_mhs-1', { idIzin: 'sesi-1_mhs-1', statusIzin: 'DITOLAK' }],
  ]);
  return db;
}

test('Midtrans signature verification uses SHA-512 over order_id+status_code+gross_amount+ServerKey', () => {
  const sig = computeMidtransSignature({
    orderId: 'order-123',
    statusCode: '200',
    grossAmount: '20000.00',
    serverKey: SERVER_KEY,
  });

  assert.equal(
    verifyMidtransSignature({
      orderId: 'order-123',
      statusCode: '200',
      grossAmount: '20000.00',
      serverKey: SERVER_KEY,
      signatureKey: sig,
    }),
    true,
  );
  assert.equal(
    verifyMidtransSignature({
      orderId: 'order-123',
      statusCode: '200',
      grossAmount: '1000.00',
      serverKey: SERVER_KEY,
      signatureKey: sig,
    }),
    false,
  );
});

test('normalizeMidtransStatus maps Snap statuses cleanly', () => {
  assert.equal(normalizeMidtransStatus({ transactionStatus: 'settlement' }), 'SUCCESS');
  assert.equal(normalizeMidtransStatus({ transactionStatus: 'capture', fraudStatus: 'accept' }), 'SUCCESS');
  assert.equal(normalizeMidtransStatus({ transactionStatus: 'capture', fraudStatus: 'challenge' }), 'PENDING');
  assert.equal(normalizeMidtransStatus({ transactionStatus: 'pending' }), 'PENDING');
  assert.equal(normalizeMidtransStatus({ transactionStatus: 'expire' }), 'FAILED');
  assert.equal(normalizeMidtransStatus({ transactionStatus: 'cancel' }), 'FAILED');
  assert.equal(normalizeMidtransStatus({ transactionStatus: 'deny' }), 'FAILED');
});

test('createFinePayment rejects non-owners, uses server nominal, and reuses active pending order', async () => {
  const db = seedFineDb();

  await assert.rejects(
    prosesCreateFinePayment(db, {
      uid: 'mhs-lain',
      tagihanId: 'sesi-1_mhs-1',
      serverKey: SERVER_KEY,
    }),
    /permission-denied|berwenang/i,
  );

  let snapCalls = 0;
  let capturedGrossAmount = null;
  const fakeSnap = async (input) => {
    snapCalls += 1;
    capturedGrossAmount = input.grossAmount;
    return {
      token: `snap-token-${snapCalls}`,
      redirect_url: `https://app.sandbox.midtrans.com/snap/v2/vtweb/${input.orderId}`,
    };
  };

  const first = await prosesCreateFinePayment(db, {
    uid: 'mhs-1',
    tagihanId: 'sesi-1_mhs-1',
    serverKey: SERVER_KEY,
    nowMs: 1_760_000_100_000,
    createSnapFn: fakeSnap,
  });

  assert.equal(snapCalls, 1);
  assert.equal(capturedGrossAmount, 20_000);
  assert.equal(first.nominal, 20_000);
  assert.equal(first.reused, false);
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'PENDING');
  assert.ok(db.docs.get(`pembayaranDenda/${first.orderId}`));

  // Calling again while active PENDING exists reuses same Snap session
  const second = await prosesCreateFinePayment(db, {
    uid: 'mhs-1',
    tagihanId: 'sesi-1_mhs-1',
    serverKey: SERVER_KEY,
    nowMs: 1_760_000_200_000,
    createSnapFn: fakeSnap,
  });
  assert.equal(snapCalls, 1);
  assert.equal(second.reused, true);
  assert.equal(second.orderId, first.orderId);
});

test('midtransWebhook rejects bad signatures (403) and tampered gross_amount (400)', async () => {
  const db = seedFineDb();
  const created = await prosesCreateFinePayment(db, {
    uid: 'mhs-1',
    tagihanId: 'sesi-1_mhs-1',
    serverKey: SERVER_KEY,
    nowMs: 1_760_000_100_000,
    createSnapFn: async (input) => ({
      token: 'tok-1',
      redirect_url: `https://app.sandbox.midtrans.com/snap/${input.orderId}`,
    }),
  });

  const badSig = await prosesMidtransWebhook(
    db,
    {
      order_id: created.orderId,
      status_code: '200',
      gross_amount: '20000.00',
      transaction_status: 'settlement',
      signature_key: '0'.repeat(128),
    },
    SERVER_KEY,
  );
  assert.equal(badSig.status, 403);
  assert.equal(badSig.reason, 'INVALID_SIGNATURE');
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'PENDING');

  const wrongAmountSig = computeMidtransSignature({
    orderId: created.orderId,
    statusCode: '200',
    grossAmount: '5000.00',
    serverKey: SERVER_KEY,
  });
  const wrongAmount = await prosesMidtransWebhook(
    db,
    {
      order_id: created.orderId,
      status_code: '200',
      gross_amount: '5000.00',
      transaction_status: 'settlement',
      signature_key: wrongAmountSig,
    },
    SERVER_KEY,
  );
  assert.equal(wrongAmount.status, 400);
  assert.equal(wrongAmount.reason, 'AMOUNT_MISMATCH');
});

test('midtransWebhook handles settlement idempotently, blocks downgrade, and leaves presensi/izin untouched', async () => {
  const db = seedFineDb();
  const presensiBefore = JSON.stringify(db.docs.get('presensi/sesi-1_mhs-1'));
  const izinBefore = JSON.stringify(db.docs.get('izin/sesi-1_mhs-1'));

  const created = await prosesCreateFinePayment(db, {
    uid: 'mhs-1',
    tagihanId: 'sesi-1_mhs-1',
    serverKey: SERVER_KEY,
    nowMs: 1_760_000_100_000,
    createSnapFn: async (input) => ({
      token: 'tok-1',
      redirect_url: `https://app.sandbox.midtrans.com/snap/${input.orderId}`,
    }),
  });

  const makePayload = (statusCode, txStatus) => ({
    order_id: created.orderId,
    status_code: statusCode,
    gross_amount: '20000.00',
    transaction_status: txStatus,
    payment_type: 'qris',
    transaction_id: 'midtrans-tx-1',
    signature_key: computeMidtransSignature({
      orderId: created.orderId,
      statusCode,
      grossAmount: '20000.00',
      serverKey: SERVER_KEY,
    }),
  });

  const settleRes = await prosesMidtransWebhook(
    db,
    makePayload('200', 'settlement'),
    SERVER_KEY,
    1_760_000_300_000,
  );
  assert.equal(settleRes.status, 200);
  assert.equal(settleRes.paymentStatus, 'SUCCESS');
  assert.equal(settleRes.tagihanStatus, 'PAID');
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'PAID');

  // Duplicate settlement webhook must be idempotent and emit no extra notifications.
  const duplicateRes = await prosesMidtransWebhook(
    db,
    makePayload('200', 'settlement'),
    SERVER_KEY,
    1_760_000_400_000,
  );
  assert.equal(duplicateRes.status, 200);
  assert.equal(duplicateRes.idempotent, true);

  // Late failure/pending webhook must NOT downgrade PAID or SUCCESS!
  const downgradeAttempt = await prosesMidtransWebhook(
    db,
    makePayload('202', 'expire'),
    SERVER_KEY,
    1_760_000_500_000,
  );
  assert.equal(downgradeAttempt.status, 200);
  assert.equal(downgradeAttempt.idempotent, true);
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'PAID');
  assert.equal(db.docs.get(`pembayaranDenda/${created.orderId}`).status, 'SUCCESS');

  const notifEvents = [...db.docs.entries()].filter(([k]) =>
    k.startsWith('notificationEvents/'),
  );
  assert.equal(notifEvents.length, 1);
  assert.equal(notifEvents[0][1].input.type, 'PEMBAYARAN_BERHASIL');

  // Calling createFinePayment on PAID bill must be rejected.
  await assert.rejects(
    prosesCreateFinePayment(db, {
      uid: 'mhs-1',
      tagihanId: 'sesi-1_mhs-1',
      serverKey: SERVER_KEY,
    }),
    /lunas|failed-precondition/i,
  );

  // presensi/ & izin/ are never mutated by payment flows.
  assert.equal(JSON.stringify(db.docs.get('presensi/sesi-1_mhs-1')), presensiBefore);
  assert.equal(JSON.stringify(db.docs.get('izin/sesi-1_mhs-1')), izinBefore);
});

test('stale failed webhook from old attempt cannot downgrade tagihan from a newer active order', async () => {
  const db = seedFineDb();
  let count = 0;
  const fakeSnap = async (input) => {
    count += 1;
    return {
      token: `tok-${count}`,
      redirect_url: `https://app.sandbox.midtrans.com/snap/${input.orderId}`,
    };
  };

  // Attempt 1 -> expires -> failed -> Attempt 2 created
  const attempt1 = await prosesCreateFinePayment(db, {
    uid: 'mhs-1',
    tagihanId: 'sesi-1_mhs-1',
    serverKey: SERVER_KEY,
    nowMs: 1_760_000_100_000,
    createSnapFn: fakeSnap,
  });

  // Simulate attempt1 expiring first so user can retry attempt2
  await prosesMidtransWebhook(
    db,
    {
      order_id: attempt1.orderId,
      status_code: '202',
      gross_amount: '20000.00',
      transaction_status: 'expire',
      signature_key: computeMidtransSignature({
        orderId: attempt1.orderId,
        statusCode: '202',
        grossAmount: '20000.00',
        serverKey: SERVER_KEY,
      }),
    },
    SERVER_KEY,
    1_760_000_200_000,
  );
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'FAILED');

  // Attempt 2 starts
  const attempt2 = await prosesCreateFinePayment(db, {
    uid: 'mhs-1',
    tagihanId: 'sesi-1_mhs-1',
    serverKey: SERVER_KEY,
    nowMs: 1_760_000_300_000,
    createSnapFn: fakeSnap,
  });
  assert.notEqual(attempt2.orderId, attempt1.orderId);
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'PENDING');

  // Force attempt1 status back to PENDING temporarily to simulate out-of-order stale webhook delivery
  const order1Doc = db.docs.get(`pembayaranDenda/${attempt1.orderId}`);
  db.docs.set(`pembayaranDenda/${attempt1.orderId}`, { ...order1Doc, status: 'PENDING', midtransTransactionStatus: 'pending' });

  await prosesMidtransWebhook(
    db,
    {
      order_id: attempt1.orderId,
      status_code: '202',
      gross_amount: '20000.00',
      transaction_status: 'cancel',
      signature_key: computeMidtransSignature({
        orderId: attempt1.orderId,
        statusCode: '202',
        grossAmount: '20000.00',
        serverKey: SERVER_KEY,
      }),
    },
    SERVER_KEY,
    1_760_000_400_000,
  );

  // Tagihan must stay on Attempt 2's PENDING state, not overwritten back to FAILED!
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').latestOrderId, attempt2.orderId);
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'PENDING');
});

test('midtransWebhook accepts dedicated Signature Secret Key distinct from Snap Server Key', async () => {
  const SIGNATURE_KEY = 'SB-Mid-signature-SEPARATE-KEY';
  const db = seedFineDb();
  const created = await prosesCreateFinePayment(db, {
    uid: 'mhs-1',
    tagihanId: 'sesi-1_mhs-1',
    serverKey: SERVER_KEY,
    nowMs: 1_760_000_100_000,
    createSnapFn: async (input) => ({
      token: 'tok-sig',
      redirect_url: `https://app.sandbox.midtrans.com/snap/${input.orderId}`,
    }),
  });

  const payloadWithSeparateSig = {
    order_id: created.orderId,
    status_code: '200',
    gross_amount: '20000.00',
    transaction_status: 'settlement',
    payment_type: 'gopay',
    signature_key: computeMidtransSignature({
      orderId: created.orderId,
      statusCode: '200',
      grossAmount: '20000.00',
      serverKey: SIGNATURE_KEY,
    }),
  };

  const result = await prosesMidtransWebhook(
    db,
    payloadWithSeparateSig,
    [SIGNATURE_KEY, SERVER_KEY],
    1_760_000_250_000,
  );
  assert.equal(result.status, 200);
  assert.equal(result.paymentStatus, 'SUCCESS');
  assert.equal(result.tagihanStatus, 'PAID');
  assert.equal(db.docs.get('tagihanDenda/sesi-1_mhs-1').statusPembayaran, 'PAID');
});
