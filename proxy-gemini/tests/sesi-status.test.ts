import assert from 'node:assert/strict';
import test from 'node:test';
import { Timestamp, type Firestore } from 'firebase-admin/firestore';

import {
  buatHandlerSesiStatus,
  prosesBukaSesi,
  prosesTutupSesi,
  SesiStatusError,
} from '../api/sesi-status.js';

const SESI_ID = 'sesi-ppk-01';
const KELAS_ID = 'kelas-ppk-a';
const ASISTEN_UID = 'asisten-01';
const CO_ASISTEN_UID = 'asisten-02';
const WAKTU_SERVER = 1_763_560_000_000;

interface MockWhereFilter {
  field: string;
  value: unknown;
}

function buatMockFirestore(
  initialEntries: Array<[string, Record<string, unknown>]>,
) {
  const store = new Map<string, Record<string, unknown>>(
    initialEntries.map(([k, v]) => [k, { ...v }]),
  );
  let txLock = Promise.resolve();

  const makeDocRef = (path: string) => ({
    path,
    id: path.split('/').at(-1) ?? '',
  });

  const makeQuery = (
    collectionName: string,
    filters: MockWhereFilter[],
    maxLimit?: number,
  ) => ({
    __isQuery: true,
    collectionName,
    filters,
    maxLimit,
    where(field: string, _op: string, value: unknown) {
      return makeQuery(
        collectionName,
        [...filters, { field, value }],
        maxLimit,
      );
    },
    limit(n: number) {
      return makeQuery(collectionName, filters, n);
    },
  });

  const db = {
    collection(name: string) {
      return {
        doc(id: string) {
          return makeDocRef(`${name}/${id}`);
        },
        where(field: string, _op: string, value: unknown) {
          return makeQuery(name, [{ field, value }]);
        },
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (target: unknown) => Promise<unknown>;
        set: (ref: { path: string }, data: Record<string, unknown>) => void;
        update: (ref: { path: string }, data: Record<string, unknown>) => void;
        delete: (ref: { path: string }) => void;
      }) => Promise<T>,
    ): Promise<T> {
      const previousLock = txLock;
      let releaseLock!: () => void;
      txLock = new Promise<void>((resolve) => {
        releaseLock = resolve;
      });

      await previousLock;
      try {
        const pendingOps: Array<
          | { type: 'set'; path: string; data: Record<string, unknown> }
          | { type: 'update'; path: string; data: Record<string, unknown> }
          | { type: 'delete'; path: string }
        > = [];

        const tx = {
          async get(target: unknown) {
            if (
              target &&
              typeof target === 'object' &&
              '__isQuery' in target
            ) {
              const q = target as ReturnType<typeof makeQuery>;
              const prefix = `${q.collectionName}/`;
              const docs: Array<{
                id: string;
                ref: { path: string; id: string };
                data: () => Record<string, unknown>;
              }> = [];

              for (const [docPath, docData] of store.entries()) {
                if (!docPath.startsWith(prefix)) continue;
                const rest = docPath.slice(prefix.length);
                if (rest.includes('/')) continue;

                const matches = q.filters.every(
                  (f) => docData[f.field] === f.value,
                );
                if (matches) {
                  docs.push({
                    id: rest,
                    ref: makeDocRef(docPath),
                    data: () => ({ ...docData }),
                  });
                }
              }

              const sliced =
                q.maxLimit !== undefined ? docs.slice(0, q.maxLimit) : docs;
              return { empty: sliced.length === 0, docs: sliced };
            }

            const ref = target as { path: string; id: string };
            const data = store.get(ref.path);
            return {
              id: ref.id,
              ref,
              exists: data !== undefined,
              data: () => (data ? { ...data } : undefined),
            };
          },
          set(ref: { path: string }, data: Record<string, unknown>) {
            pendingOps.push({ type: 'set', path: ref.path, data: { ...data } });
          },
          update(ref: { path: string }, data: Record<string, unknown>) {
            pendingOps.push({
              type: 'update',
              path: ref.path,
              data: { ...data },
            });
          },
          delete(ref: { path: string }) {
            pendingOps.push({ type: 'delete', path: ref.path });
          },
        };

        const result = await fn(tx);
        for (const op of pendingOps) {
          if (op.type === 'set') {
            store.set(op.path, op.data);
          } else if (op.type === 'update') {
            const existing = store.get(op.path) ?? {};
            store.set(op.path, { ...existing, ...op.data });
          } else {
            store.delete(op.path);
          }
        }
        return result;
      } finally {
        releaseLock();
      }
    },
  } as unknown as Firestore;

  return { db, store };
}

function buatSeedRoster(
  jumlahPraktikan: number,
  extraEntries: Array<[string, Record<string, unknown>]> = [],
): Array<[string, Record<string, unknown>]> {
  const entries: Array<[string, Record<string, unknown>]> = [
    [`pengguna/${ASISTEN_UID}`, { uid: ASISTEN_UID, peran: 'ASISTEN' }],
    [`pengguna/${CO_ASISTEN_UID}`, { uid: CO_ASISTEN_UID, peran: 'ASISTEN' }],
    [
      `kelas/${KELAS_ID}`,
      {
        namaPraktikum: 'PPK A1 - 2026',
        asistenUid: ASISTEN_UID,
        asistenUids: [ASISTEN_UID, CO_ASISTEN_UID],
        diarsipkan: false,
      },
    ],
    [
      `sesi/${SESI_ID}`,
      {
        kelasId: KELAS_ID,
        judul: 'Pertemuan 1',
        labId: 'lab-b',
        lokasi: 'Lab B',
        waktuMulai: new Date(WAKTU_SERVER - 10 * 60_000),
        waktuSelesai: new Date(Date.now() + 60 * 60_000),
        statusSesi: 'BELUM_DIBUKA',
        diarsipkan: false,
      },
    ],
  ];

  for (let i = 1; i <= jumlahPraktikan; i += 1) {
    const uid = `praktikan-${i}`;
    entries.push([`pengguna/${uid}`, { uid, peran: 'PRAKTIKAN' }]);
    entries.push([
      `keanggotaan/${KELAS_ID}_${uid}`,
      { kelasId: KELAS_ID, uid, status: 'AKTIF', peran: 'PRAKTIKAN' },
    ]);
  }

  return [...entries, ...extraEntries];
}

test('GET /api/sesi-status mengembalikan status layanan aktif', async () => {
  const handler = buatHandlerSesiStatus({
    verifikasiToken: async () => ({ uid: ASISTEN_UID }),
    ubahStatusSesi: async () => {
      throw new Error('Tidak dipanggil pada GET');
    },
  });

  const res = await handler(new Request('https://example.test/api/sesi-status'));
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await res.json(), {
    ok: true,
    data: { layanan: 'sesi-status', aktif: true },
  });
});

test('menolak method selain GET/POST, token hilang/invalid, dan payload tidak valid', async () => {
  const handler = buatHandlerSesiStatus({
    verifikasiToken: async (token) => {
      if (token === 'valid') return { uid: ASISTEN_UID };
      throw new Error('invalid token');
    },
    ubahStatusSesi: async () => ({
      sesiId: SESI_ID,
      kelasId: KELAS_ID,
      statusSesi: 'DIBUKA',
      jumlahLockPraktikan: 0,
    }),
  });

  const putRes = await handler(
    new Request('https://example.test/api/sesi-status', { method: 'PUT' }),
  );
  assert.equal(putRes.status, 405);

  const noAuthRes = await handler(
    new Request('https://example.test/api/sesi-status', {
      method: 'POST',
      body: JSON.stringify({ sesiId: SESI_ID, aksi: 'BUKA' }),
    }),
  );
  assert.equal(noAuthRes.status, 401);

  const badTokenRes = await handler(
    new Request('https://example.test/api/sesi-status', {
      method: 'POST',
      headers: { Authorization: 'Bearer expired' },
      body: JSON.stringify({ sesiId: SESI_ID, aksi: 'BUKA' }),
    }),
  );
  assert.equal(badTokenRes.status, 401);

  for (const body of [
    {},
    { sesiId: '', aksi: 'BUKA' },
    { sesiId: 'sesi/ilegal', aksi: 'BUKA' },
    { sesiId: SESI_ID, aksi: 'ARSIP' },
    { sesiId: SESI_ID, aksi: 'BUKA', extra: true },
  ]) {
    const res = await handler(
      new Request('https://example.test/api/sesi-status', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer valid',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }),
    );
    assert.equal(res.status, 400);
    const json = (await res.json()) as { alasan: string };
    assert.equal(json.alasan, 'INPUT_TIDAK_VALID');
  }
});

for (const ukuranRoster of [1, 7, 20, 50]) {
  test(`buka dan tutup sesi mendukung roster ${ukuranRoster} praktikan secara atomik`, async () => {
    const { db, store } = buatMockFirestore(buatSeedRoster(ukuranRoster));

    const hasilBuka = await prosesBukaSesi(
      db,
      ASISTEN_UID,
      SESI_ID,
      WAKTU_SERVER,
    );
    assert.deepEqual(hasilBuka, {
      sesiId: SESI_ID,
      kelasId: KELAS_ID,
      statusSesi: 'DIBUKA',
      jumlahLockPraktikan: ukuranRoster,
    });

    const sesiSetelahBuka = store.get(`sesi/${SESI_ID}`);
    assert.equal(sesiSetelahBuka?.statusSesi, 'DIBUKA');
    assert.match(
      String(sesiSetelahBuka?.notificationEventId ?? ''),
      /^[A-Za-z0-9]{20}$/,
    );

    const guardSetelahBuka = store.get(`sessionMembershipGuards/${KELAS_ID}`);
    assert.deepEqual(guardSetelahBuka, {
      kelasId: KELAS_ID,
      revision: 1,
      activeSesiId: SESI_ID,
    });

    const eventId = String(sesiSetelahBuka?.notificationEventId);
    const intentDoc = store.get(`notificationIntents/${eventId}`);
    assert.equal(intentDoc?.entityId, SESI_ID);
    assert.equal(intentDoc?.type, 'SESI_DIBUKA');
    assert.ok(intentDoc?.createdAt instanceof Timestamp);
    assert.ok(intentDoc?.nextAttemptAt instanceof Timestamp);

    assert.deepEqual(store.get(`activeSessionLocks/${ASISTEN_UID}`), {
      uid: ASISTEN_UID,
      peran: 'ASISTEN',
      sesiId: SESI_ID,
      kelasId: KELAS_ID,
    });

    for (let i = 1; i <= ukuranRoster; i += 1) {
      assert.deepEqual(store.get(`activeSessionLocks/praktikan-${i}`), {
        uid: `praktikan-${i}`,
        peran: 'PRAKTIKAN',
        sesiId: SESI_ID,
        kelasId: KELAS_ID,
      });
    }

    const hasilTutup = await prosesTutupSesi(db, ASISTEN_UID, SESI_ID);
    assert.deepEqual(hasilTutup, {
      sesiId: SESI_ID,
      kelasId: KELAS_ID,
      statusSesi: 'DITUTUP',
      jumlahLockPraktikan: ukuranRoster,
    });

    assert.equal(store.get(`sesi/${SESI_ID}`)?.statusSesi, 'DITUTUP');
    assert.deepEqual(store.get(`sessionMembershipGuards/${KELAS_ID}`), {
      kelasId: KELAS_ID,
      revision: 2,
      activeSesiId: null,
    });

    assert.equal(store.has(`activeSessionLocks/${ASISTEN_UID}`), false);
    for (let i = 1; i <= ukuranRoster; i += 1) {
      assert.equal(store.has(`activeSessionLocks/praktikan-${i}`), false);
    }
  });
}

test('co-asisten dalam asistenUids dapat membuka dan menutup sesi lintas asisten', async () => {
  const { db, store } = buatMockFirestore(buatSeedRoster(5));

  const hasilBuka = await prosesBukaSesi(
    db,
    CO_ASISTEN_UID,
    SESI_ID,
    WAKTU_SERVER,
  );
  assert.equal(hasilBuka.statusSesi, 'DIBUKA');
  assert.equal(
    store.get(`activeSessionLocks/${CO_ASISTEN_UID}`)?.peran,
    'ASISTEN',
  );
  assert.equal(store.has(`activeSessionLocks/${ASISTEN_UID}`), false);

  const hasilTutup = await prosesTutupSesi(db, ASISTEN_UID, SESI_ID);
  assert.equal(hasilTutup.statusSesi, 'DITUTUP');
  assert.equal(store.has(`activeSessionLocks/${CO_ASISTEN_UID}`), false);
});

test('keanggotaan asisten pada kelas tidak di-lock sebagai praktikan', async () => {
  const { db, store } = buatMockFirestore(
    buatSeedRoster(3, [
      [
        `keanggotaan/${KELAS_ID}_${ASISTEN_UID}`,
        {
          kelasId: KELAS_ID,
          uid: ASISTEN_UID,
          status: 'AKTIF',
          peran: 'ASISTEN',
        },
      ],
      [
        `keanggotaan/${KELAS_ID}_${CO_ASISTEN_UID}`,
        {
          kelasId: KELAS_ID,
          uid: CO_ASISTEN_UID,
          status: 'AKTIF',
        },
      ],
      [
        `keanggotaan/${KELAS_ID}_praktikan-nonaktif`,
        {
          kelasId: KELAS_ID,
          uid: 'praktikan-nonaktif',
          status: 'NONAKTIF',
          peran: 'PRAKTIKAN',
        },
      ],
    ]),
  );

  const hasil = await prosesBukaSesi(db, ASISTEN_UID, SESI_ID, WAKTU_SERVER);
  assert.equal(hasil.jumlahLockPraktikan, 3);
  assert.equal(store.get(`activeSessionLocks/${ASISTEN_UID}`)?.peran, 'ASISTEN');
  assert.equal(store.has(`activeSessionLocks/${CO_ASISTEN_UID}`), false);
  assert.equal(store.has('activeSessionLocks/praktikan-nonaktif'), false);
});

test('menolak non-asisten, asisten bukan pemilik, arsip, transisi status invalid, dan profil praktikan rusak', async () => {
  const { db, store } = buatMockFirestore(
    buatSeedRoster(2, [
      ['pengguna/asisten-lain', { uid: 'asisten-lain', peran: 'ASISTEN' }],
    ]),
  );

  await assert.rejects(
    () => prosesBukaSesi(db, 'praktikan-1', SESI_ID),
    (err: unknown) =>
      err instanceof SesiStatusError && err.alasan === 'TIDAK_BERWENANG',
  );

  await assert.rejects(
    () => prosesBukaSesi(db, 'asisten-lain', SESI_ID),
    (err: unknown) =>
      err instanceof SesiStatusError && err.alasan === 'TIDAK_BERWENANG',
  );

  await assert.rejects(
    () => prosesTutupSesi(db, ASISTEN_UID, SESI_ID),
    (err: unknown) =>
      err instanceof SesiStatusError && err.alasan === 'BELUM_DIBUKA',
  );

  store.set(`sesi/${SESI_ID}`, {
    ...store.get(`sesi/${SESI_ID}`)!,
    diarsipkan: true,
  });
  await assert.rejects(
    () => prosesBukaSesi(db, ASISTEN_UID, SESI_ID),
    (err: unknown) =>
      err instanceof SesiStatusError && err.alasan === 'DATA_DIARSIPKAN',
  );

  store.set(`sesi/${SESI_ID}`, {
    ...store.get(`sesi/${SESI_ID}`)!,
    diarsipkan: false,
  });
  store.delete('pengguna/praktikan-2');
  await assert.rejects(
    () => prosesBukaSesi(db, ASISTEN_UID, SESI_ID),
    (err: unknown) =>
      err instanceof SesiStatusError && err.alasan === 'INPUT_TIDAK_VALID',
  );

  store.set('pengguna/praktikan-2', { uid: 'praktikan-2', peran: 'PRAKTIKAN' });
  store.set(`sesi/${SESI_ID}`, {
    ...store.get(`sesi/${SESI_ID}`)!,
    statusSesi: 'DITUTUP',
  });
  await assert.rejects(
    () => prosesBukaSesi(db, ASISTEN_UID, SESI_ID),
    (err: unknown) =>
      err instanceof SesiStatusError && err.alasan === 'SUDAH_DITUTUP',
  );
  await assert.rejects(
    () => prosesTutupSesi(db, ASISTEN_UID, SESI_ID),
    (err: unknown) =>
      err instanceof SesiStatusError && err.alasan === 'SUDAH_DITUTUP',
  );
});

test('menolak konflik lock pada asisten, praktikan ke-20, guard kelas, dan request paralel', async () => {
  const { db: dbLockPraktikan } = buatMockFirestore(
    buatSeedRoster(20, [
      [
        'activeSessionLocks/praktikan-20',
        {
          uid: 'praktikan-20',
          peran: 'PRAKTIKAN',
          sesiId: 'sesi-lain',
          kelasId: 'kelas-lain',
        },
      ],
    ]),
  );

  await assert.rejects(
    () => prosesBukaSesi(dbLockPraktikan, ASISTEN_UID, SESI_ID, WAKTU_SERVER),
    (err: unknown) =>
      err instanceof SesiStatusError &&
      err.alasan === 'INPUT_TIDAK_VALID' &&
      err.message.includes('praktikan'),
  );

  const { db: dbLockAsisten } = buatMockFirestore(
    buatSeedRoster(5, [
      [
        `activeSessionLocks/${ASISTEN_UID}`,
        {
          uid: ASISTEN_UID,
          peran: 'ASISTEN',
          sesiId: 'sesi-lain',
          kelasId: 'kelas-lain',
        },
      ],
    ]),
  );

  await assert.rejects(
    () => prosesBukaSesi(dbLockAsisten, ASISTEN_UID, SESI_ID, WAKTU_SERVER),
    (err: unknown) =>
      err instanceof SesiStatusError &&
      err.alasan === 'INPUT_TIDAK_VALID' &&
      err.message.includes('sesi presensi aktif'),
  );

  const { db: dbParalel } = buatMockFirestore(buatSeedRoster(20));
  const [r1, r2] = await Promise.allSettled([
    prosesBukaSesi(dbParalel, ASISTEN_UID, SESI_ID, WAKTU_SERVER),
    prosesBukaSesi(dbParalel, CO_ASISTEN_UID, SESI_ID, WAKTU_SERVER),
  ]);
  const sukses = [r1, r2].filter((r) => r.status === 'fulfilled');
  const gagal = [r1, r2].filter((r) => r.status === 'rejected');
  assert.equal(sukses.length, 1);
  assert.equal(gagal.length, 1);
});

test('mengizinkan buka sesi dengan waktuSelesai opsional (null) saat waktuMulai sudah masuk', async () => {
  const entries = buatSeedRoster(2).map(([k, v]): [string, Record<string, unknown>] =>
    k === `sesi/${SESI_ID}` ? [k, { ...v, waktuSelesai: null }] : [k, v],
  );
  const { db, store } = buatMockFirestore(entries);

  const hasil = await prosesBukaSesi(db, ASISTEN_UID, SESI_ID, WAKTU_SERVER);
  assert.equal(hasil.statusSesi, 'DIBUKA');
  assert.equal(store.get(`sesi/${SESI_ID}`)?.statusSesi, 'DIBUKA');
});

test('menolak buka sesi jika jadwal belum dimulai, sudah berakhir, atau tidak valid', async () => {
  const sebelumMulai = buatSeedRoster(1).map(([k, v]): [string, Record<string, unknown>] =>
    k === `sesi/${SESI_ID}`
      ? [
          k,
          {
            ...v,
            waktuMulai: new Date(WAKTU_SERVER + 10 * 60_000),
            waktuSelesai: new Date(WAKTU_SERVER + 70 * 60_000),
          },
        ]
      : [k, v],
  );
  await assert.rejects(
    () =>
      prosesBukaSesi(
        buatMockFirestore(sebelumMulai).db,
        ASISTEN_UID,
        SESI_ID,
        WAKTU_SERVER,
      ),
    (err: unknown) =>
      err instanceof SesiStatusError &&
      err.status === 409 &&
      err.alasan === 'INPUT_TIDAK_VALID',
  );

  const sudahBerakhir = buatSeedRoster(1).map(([k, v]): [string, Record<string, unknown>] =>
    k === `sesi/${SESI_ID}`
      ? [
          k,
          {
            ...v,
            waktuMulai: new Date(WAKTU_SERVER - 70 * 60_000),
            waktuSelesai: new Date(WAKTU_SERVER - 1_000),
          },
        ]
      : [k, v],
  );
  await assert.rejects(
    () =>
      prosesBukaSesi(
        buatMockFirestore(sudahBerakhir).db,
        ASISTEN_UID,
        SESI_ID,
        WAKTU_SERVER,
      ),
    (err: unknown) =>
      err instanceof SesiStatusError &&
      err.status === 409 &&
      err.alasan === 'SUDAH_DITUTUP',
  );

  const tanpaWaktuMulai = buatSeedRoster(1).map(([k, v]): [string, Record<string, unknown>] => {
    if (k !== `sesi/${SESI_ID}`) return [k, v];
    const rest = { ...v };
    delete rest.waktuMulai;
    return [k, rest];
  });
  await assert.rejects(
    () =>
      prosesBukaSesi(
        buatMockFirestore(tanpaWaktuMulai).db,
        ASISTEN_UID,
        SESI_ID,
        WAKTU_SERVER,
      ),
    (err: unknown) =>
      err instanceof SesiStatusError &&
      err.status === 422 &&
      err.alasan === 'INPUT_TIDAK_VALID',
  );

  const selesaiSebelumMulai = buatSeedRoster(1).map(
    ([k, v]): [string, Record<string, unknown>] =>
      k === `sesi/${SESI_ID}`
        ? [
            k,
            {
              ...v,
              waktuMulai: new Date(WAKTU_SERVER - 10 * 60_000),
              waktuSelesai: new Date(WAKTU_SERVER - 20 * 60_000),
            },
          ]
        : [k, v],
  );
  await assert.rejects(
    () =>
      prosesBukaSesi(
        buatMockFirestore(selesaiSebelumMulai).db,
        ASISTEN_UID,
        SESI_ID,
        WAKTU_SERVER,
      ),
    (err: unknown) =>
      err instanceof SesiStatusError &&
      err.status === 422 &&
      err.alasan === 'INPUT_TIDAK_VALID',
  );
});
