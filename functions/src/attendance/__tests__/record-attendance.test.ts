import * as admin from 'firebase-admin';
import { HttpsError } from 'firebase-functions/v2/https';
import * as assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  evaluasiKelayakanPresensi,
  hitungJarakHaversineMeter,
  prosesRecordAttendance,
  recordAttendance,
} from '../record-attendance';

const WAKTU_SERVER = 1_763_560_000_000;

const SESI_AKTIF = {
  idSesi: 'seed-sesi-ppb-03',
  kelasId: 'seed-kelas-ppb-a',
  statusSesi: 'DIBUKA',
  waktuMulaiMs: WAKTU_SERVER - 30 * 60 * 1000,
  waktuSelesaiMs: WAKTU_SERVER + 60 * 60 * 1000,
  openedAtMs: WAKTU_SERVER - 5 * 60 * 1000,
  diarsipkan: false,
  tokenQrAktif: 'SEED-QR-PPB03',
};

const LAB_RPL = {
  latitude: -7.051945,
  longitude: 110.440125,
  radiusPresensi: 50,
  aktif: true,
};

const ANGGOTA_AKTIF = { status: 'AKTIF' };

function buatPayloadValid(override: Record<string, unknown> = {}) {
  return {
    sesiId: 'seed-sesi-ppb-03',
    buktiQr: 'SEED-QR-PPB03',
    koordinat: {
      latitude: -7.05199,
      longitude: 110.44013,
    },
    akurasi: 12,
    timestamp: WAKTU_SERVER - 3_000,
    ...override,
  };
}

function buatDbValidasiCallable(opsi: {
  peran?: string;
  kelasTersedia?: boolean;
  kelasDiarsipkan?: boolean;
  statusIzin?: string | null;
  openedAtMs?: number | null;
  gracePeriodMenit?: number;
  nominalDenda?: number;
} = {}) {
  const uid = 'praktikan-callable';
  const sesiId = 'sesi-callable';
  const kelasId = 'kelas-callable';
  const docs = new Map<string, Record<string, unknown>>([
    [`sesi/${sesiId}`, {
      kelasId,
      labId: 'lab-callable',
      statusSesi: 'DIBUKA',
      waktuMulai: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER - 30 * 60 * 1000),
      waktuSelesai: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER + 60 * 60 * 1000),
      ...(opsi.openedAtMs === null
        ? {}
        : {
            openedAt: admin.firestore.Timestamp.fromMillis(
              opsi.openedAtMs ?? WAKTU_SERVER - 5 * 60 * 1000,
            ),
          }),
      tokenQrAktif: 'QR-CALLABLE-VALID',
    }],
    [`pengguna/${uid}`, { uid, peran: opsi.peran ?? 'PRAKTIKAN' }],
    [`laboratorium/lab-callable`, {
      latitude: LAB_RPL.latitude,
      longitude: LAB_RPL.longitude,
      radiusPresensi: LAB_RPL.radiusPresensi,
      aktif: true,
    }],
    [`keanggotaan/${kelasId}_${uid}`, { status: 'AKTIF' }],
  ]);
  if (opsi.kelasTersedia !== false) {
    docs.set(`kelas/${kelasId}`, {
      diarsipkan: opsi.kelasDiarsipkan === true,
      gracePeriodMenit: opsi.gracePeriodMenit ?? 15,
      nominalDenda: opsi.nominalDenda ?? 5000,
    });
  }

  const buatRef = (path: string) => ({
    path,
    collection: (subCollection: string) => ({
      doc: (id: string) => buatRef(`${path}/${subCollection}/${id}`),
    }),
  });
  const buatQuery = (collectionPath: string, filters: Array<[string, unknown]> = []) => ({
    __query: true,
    collectionPath,
    filters,
    where: (field: string, _operator: string, value: unknown) =>
      buatQuery(collectionPath, [...filters, [field, value]]),
    limit: () => buatQuery(collectionPath, filters),
  });
  const db = {
    collection: (name: string) => ({
      doc: (id: string) => buatRef(`${name}/${id}`),
      where: (field: string, _operator: string, value: unknown) =>
        buatQuery(name, [[field, value]]),
    }),
    runTransaction: async <T>(callback: (tx: {
      get: (target: {
        path?: string;
        __query?: boolean;
        collectionPath?: string;
      }) => Promise<any>;
      set: (ref: { path: string }, data: Record<string, unknown>) => void;
    }) => Promise<T>) => {
      const pending: Array<{ path: string; data: Record<string, unknown> }> = [];
      const result = await callback({
        get: async (target) => {
          if (target?.__query) {
            if (target.collectionPath === 'izin' && opsi.statusIzin) {
              return {
                empty: false,
                docs: [{ data: () => ({ statusIzin: opsi.statusIzin }) }],
              };
            }
            return { empty: true, docs: [] };
          }
          const data = target.path ? docs.get(target.path) : undefined;
          return { exists: data !== undefined, data: () => data };
        },
        set: (ref, data) => {
          pending.push({ path: ref.path, data });
        },
      });
      for (const item of pending) {
        docs.set(item.path, item.data);
      }
      return result;
    },
  } as unknown as admin.firestore.Firestore;

  return { db, docs, uid, sesiId };
}

describe('callable recordAttendance authorization and class state', () => {
  it('rejects a request without Firebase authentication', async () => {
    await assert.rejects(
      recordAttendance.run({ auth: null, data: {} } as unknown as Parameters<typeof recordAttendance.run>[0]),
      (error: unknown) => error instanceof HttpsError && error.code === 'unauthenticated',
    );
  });

  it('accepts a Praktikan attendance request with a valid QR token', async () => {
    const fixture = buatDbValidasiCallable();
    const result = await prosesRecordAttendance(
      fixture.db,
      fixture.uid,
      buatPayloadValid({
        sesiId: fixture.sesiId,
        buktiQr: 'QR-CALLABLE-VALID',
      }),
      WAKTU_SERVER,
    );

    assert.equal(result.ok, true);
  });

  it('menghitung status kehadiran (HADIR vs TERLAMBAT) mengacu pada openedAt + gracePeriodMenit, bukan jadwal statis', async () => {
    // Jadwal mulai sudah 30 menit lalu, tetapi sesi baru dibuka 10 menit lalu dengan gracePeriod 15 menit -> HADIR
    const tepatWaktu = buatDbValidasiCallable({
      openedAtMs: WAKTU_SERVER - 10 * 60 * 1000,
      gracePeriodMenit: 15,
      nominalDenda: 5000,
    });
    const resHadir = await prosesRecordAttendance(
      tepatWaktu.db,
      tepatWaktu.uid,
      buatPayloadValid({
        sesiId: tepatWaktu.sesiId,
        buktiQr: 'QR-CALLABLE-VALID',
      }),
      WAKTU_SERVER,
    );
    assert.equal(resHadir.ok, true);
    assert.equal(resHadir.denda, null);
    const presensiHadir = tepatWaktu.docs.get(`presensi/${tepatWaktu.sesiId}_${tepatWaktu.uid}`);
    assert.equal(presensiHadir?.statusKehadiran, 'HADIR');

    // Sesi dibuka 20 menit lalu dengan gracePeriod 15 menit -> TERLAMBAT (5 menit)
    const terlambat = buatDbValidasiCallable({
      openedAtMs: WAKTU_SERVER - 20 * 60 * 1000,
      gracePeriodMenit: 15,
      nominalDenda: 5000,
    });
    const resTelat = await prosesRecordAttendance(
      terlambat.db,
      terlambat.uid,
      buatPayloadValid({
        sesiId: terlambat.sesiId,
        buktiQr: 'QR-CALLABLE-VALID',
      }),
      WAKTU_SERVER,
    );
    assert.equal(resTelat.ok, true);
    assert.deepEqual(resTelat.denda, {
      idTagihan: `${terlambat.sesiId}_${terlambat.uid}`,
      nominal: 5000,
      keterlambatanMenit: 5,
    });
    const presensiTelat = terlambat.docs.get(`presensi/${terlambat.sesiId}_${terlambat.uid}`);
    assert.equal(presensiTelat?.statusKehadiran, 'TERLAMBAT');
  });

  for (const peran of ['ASLAB', 'ASISTEN']) {
    it(`rejects ${peran} with an authenticated account and valid active membership`, async () => {
      const fixture = buatDbValidasiCallable({ peran });
      await assert.rejects(
        prosesRecordAttendance(
          fixture.db,
          fixture.uid,
          buatPayloadValid({
            sesiId: fixture.sesiId,
            buktiQr: 'QR-CALLABLE-VALID',
          }),
          WAKTU_SERVER,
        ),
        (error: unknown) => error instanceof HttpsError && error.code === 'permission-denied',
      );
    });
  }

  for (const statusIzin of ['MENUNGGU', 'DISETUJUI']) {
    it(`rejects a Praktikan attendance request with an izin status ${statusIzin}`, async () => {
      const fixture = buatDbValidasiCallable({ statusIzin });

      await assert.rejects(
        prosesRecordAttendance(
          fixture.db,
          fixture.uid,
          buatPayloadValid({
            sesiId: fixture.sesiId,
            buktiQr: 'QR-CALLABLE-VALID',
          }),
          WAKTU_SERVER,
        ),
        (error: unknown) =>
          error instanceof HttpsError &&
          error.code === 'failed-precondition' &&
          typeof error.details === 'object' &&
          error.details !== null &&
          'alasan' in error.details &&
          error.details.alasan === 'ADA_IZIN',
      );
    });
  }

  it('rejects when the referenced class does not exist', async () => {
    const fixture = buatDbValidasiCallable({ kelasTersedia: false });
    await assert.rejects(
      prosesRecordAttendance(
        fixture.db,
        fixture.uid,
        buatPayloadValid({ sesiId: fixture.sesiId, buktiQr: 'QR-CALLABLE-VALID' }),
        WAKTU_SERVER,
      ),
      (error: unknown) => error instanceof HttpsError && error.code === 'not-found',
    );
  });

  it('rejects when the referenced class is archived', async () => {
    const fixture = buatDbValidasiCallable({ kelasDiarsipkan: true });
    await assert.rejects(
      prosesRecordAttendance(
        fixture.db,
        fixture.uid,
        buatPayloadValid({ sesiId: fixture.sesiId, buktiQr: 'QR-CALLABLE-VALID' }),
        WAKTU_SERVER,
      ),
      (error: unknown) => error instanceof HttpsError && error.code === 'failed-precondition',
    );
  });
});

describe('hitungJarakHaversineMeter', () => {
  it('mengembalikan 0 meter untuk dua titik koordinat yang sama persis', () => {
    const jarak = hitungJarakHaversineMeter(
      LAB_RPL.latitude,
      LAB_RPL.longitude,
      LAB_RPL.latitude,
      LAB_RPL.longitude,
    );
    assert.equal(jarak, 0);
  });

  it('menghitung jarak sekitar 111 meter untuk selisih 0.001 derajat lintang', () => {
    const jarak = hitungJarakHaversineMeter(-7.051, 110.44, -7.052, 110.44);
    assert.ok(jarak > 110 && jarak < 112, `Jarak terhitung: ${jarak}`);
  });
});

describe('evaluasiKelayakanPresensi', () => {
  it('lolos validasi saat berada di dalam radius dengan QR, keanggotaan, akurasi, dan timestamp valid', () => {
    const hasil = evaluasiKelayakanPresensi({
      sesi: SESI_AKTIF,
      lab: LAB_RPL,
      keanggotaan: ANGGOTA_AKTIF,
      izin: null,
      sudahPresensi: false,
      payload: buatPayloadValid(),
      waktuServerMs: WAKTU_SERVER,
    });

    assert.ok(hasil.jarakMeter <= 50);
    assert.equal(hasil.radiusPresensi, 50);
  });

  it('mendukung format payload QR JSON yang berisi sesiId dan token', () => {
    const hasil = evaluasiKelayakanPresensi({
      sesi: SESI_AKTIF,
      lab: LAB_RPL,
      keanggotaan: ANGGOTA_AKTIF,
      izin: null,
      sudahPresensi: false,
      payload: buatPayloadValid({
        buktiQr: JSON.stringify({
          sesiId: 'seed-sesi-ppb-03',
          token: 'SEED-QR-PPB03',
        }),
      }),
      waktuServerMs: WAKTU_SERVER,
    });

    assert.ok(hasil.jarakMeter <= 50);
  });

  it('mendukung format payload QR hadirin:<idSesi>:<kodeQr> dan menolak jika idSesi berbeda', () => {
    const hasil = evaluasiKelayakanPresensi({
      sesi: SESI_AKTIF,
      lab: LAB_RPL,
      keanggotaan: ANGGOTA_AKTIF,
      izin: null,
      sudahPresensi: false,
      payload: buatPayloadValid({
        buktiQr: 'hadirin:seed-sesi-ppb-03:SEED-QR-PPB03',
      }),
      waktuServerMs: WAKTU_SERVER,
    });

    assert.ok(hasil.jarakMeter <= 50);

    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: LAB_RPL,
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid({
            buktiQr: 'hadirin:sesi-lain:SEED-QR-PPB03',
          }),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'invalid-argument',
    );
  });

  it('menolak konfigurasi koordinat atau radiusPresensi laboratorium yang tidak valid', () => {
    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: { ...LAB_RPL, radiusPresensi: 0 },
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid(),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'failed-precondition',
    );

    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: { ...LAB_RPL, latitude: Number.NaN },
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid(),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'failed-precondition',
    );
  });

  it('menolak presensi jika posisi praktikan di luar radiusPresensi laboratorium', () => {
    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: LAB_RPL,
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid({
            koordinat: {
              latitude: -7.053,
              longitude: 110.440125,
            },
          }),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'failed-precondition',
    );
  });

  it('menolak presensi jika kode QR salah atau milik sesi lain', () => {
    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: LAB_RPL,
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid({ buktiQr: 'QR-PALSU-999' }),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'invalid-argument',
    );
  });

  it('menolak presensi sebelum jadwal mulai dan setelah waktu selesai sesi', () => {
    assert.throws(
      () => evaluasiKelayakanPresensi({
        sesi: { ...SESI_AKTIF, waktuMulaiMs: WAKTU_SERVER + 1 },
        lab: LAB_RPL, keanggotaan: ANGGOTA_AKTIF, izin: null,
        sudahPresensi: false, payload: buatPayloadValid(), waktuServerMs: WAKTU_SERVER,
      }),
      (err: unknown) => err instanceof HttpsError && (err.details as { alasan?: string } | undefined)?.alasan === 'BELUM_DIMULAI',
    );
    assert.throws(
      () => evaluasiKelayakanPresensi({
        sesi: { ...SESI_AKTIF, waktuSelesaiMs: WAKTU_SERVER },
        lab: LAB_RPL, keanggotaan: ANGGOTA_AKTIF, izin: null,
        sudahPresensi: false, payload: buatPayloadValid(), waktuServerMs: WAKTU_SERVER,
      }),
      (err: unknown) => err instanceof HttpsError && (err.details as { alasan?: string } | undefined)?.alasan === 'SUDAH_DITUTUP',
    );
  });

  it('menolak presensi jika status sesi sudah DITUTUP', () => {
    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: { ...SESI_AKTIF, statusSesi: 'DITUTUP' },
          lab: LAB_RPL,
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid(),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'failed-precondition',
    );
  });

  it('menolak presensi jika praktikan bukan anggota aktif kelas', () => {
    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: LAB_RPL,
          keanggotaan: null,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid(),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'permission-denied',
    );
  });

  it('menolak presensi jika akurasi GPS buruk (> 50m) atau timestamp kedaluwarsa (> 60s)', () => {
    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: LAB_RPL,
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid({ akurasi: 85 }),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'failed-precondition',
    );

    assert.throws(
      () =>
        evaluasiKelayakanPresensi({
          sesi: SESI_AKTIF,
          lab: LAB_RPL,
          keanggotaan: ANGGOTA_AKTIF,
          izin: null,
          sudahPresensi: false,
          payload: buatPayloadValid({ timestamp: WAKTU_SERVER - 90_000 }),
          waktuServerMs: WAKTU_SERVER,
        }),
      (err: unknown) =>
        err instanceof HttpsError && err.code === 'failed-precondition',
    );
  });
});

describe('prosesRecordAttendance (transaction & concurrent duplicate)', () => {
  it('menjaga idempotensi transaksi: 2 request bersamaan hanya menghasilkan 1 dokumen presensi', async () => {
    const store = new Map<string, Record<string, unknown>>([
      [
        'sesi/seed-sesi-ppb-03',
        {
          idSesi: 'seed-sesi-ppb-03',
          kelasId: 'seed-kelas-ppb-a',
          labId: 'seed-lab-rpl',
          statusSesi: 'DIBUKA',
          waktuMulai: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER - 30 * 60 * 1000),
          waktuSelesai: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER + 60 * 60 * 1000),
          openedAt: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER - 5 * 60 * 1000),
          diarsipkan: false,
          tokenQrAktif: 'SEED-QR-PPB03',
        },
      ],
      [
        'laboratorium/seed-lab-rpl',
        {
          latitude: -7.051945,
          longitude: 110.440125,
          radiusPresensi: 50,
          aktif: true,
        },
      ],
      [
        'kelas/seed-kelas-ppb-a',
        { diarsipkan: false, gracePeriodMenit: 15, nominalDenda: 0 },
      ],
      [
        'pengguna/seed-praktikan-01',
        { peran: 'PRAKTIKAN' },
      ],
      [
        'keanggotaan/seed-kelas-ppb-a_seed-praktikan-01',
        {
          status: 'AKTIF',
        },
      ],
    ]);

    let txLock = Promise.resolve();

    const makeDocRef = (path: string) => ({
      path,
      collection(subName: string) {
        return {
          doc(subId: string) {
            return makeDocRef(`${path}/${subName}/${subId}`);
          },
        };
      },
    });

    const mockDb = {
      collection(name: string) {
        return {
          doc(id: string) {
            return makeDocRef(`${name}/${id}`);
          },
          where() {
            return {
              where() {
                return {
                  limit() {
                    return { __isQuery: true };
                  },
                };
              },
            };
          },
        };
      },
      async runTransaction<T>(
        fn: (tx: {
          get: (target: unknown) => Promise<unknown>;
          set: (ref: { path: string }, data: Record<string, unknown>) => void;
        }) => Promise<T>,
      ): Promise<T> {
        const previousLock = txLock;
        let releaseLock!: () => void;
        txLock = new Promise<void>((resolve) => {
          releaseLock = resolve;
        });

        await previousLock;
        try {
          const pendingWrites: Array<{
            path: string;
            data: Record<string, unknown>;
          }> = [];

          const tx = {
            async get(target: unknown) {
              if (
                target &&
                typeof target === 'object' &&
                '__isQuery' in target
              ) {
                return { empty: true, docs: [] };
              }
              const ref = target as { path: string };
              const data = store.get(ref.path);
              return {
                exists: data !== undefined,
                data: () => data,
              };
            },
            set(ref: { path: string }, data: Record<string, unknown>) {
              pendingWrites.push({ path: ref.path, data });
            },
          };

          const result = await fn(tx);
          for (const write of pendingWrites) {
            store.set(write.path, write.data);
          }
          return result;
        } finally {
          releaseLock();
        }
      },
    } as unknown as admin.firestore.Firestore;

    const payload = buatPayloadValid();
    const [res1, res2] = await Promise.allSettled([
      prosesRecordAttendance(
        mockDb,
        'seed-praktikan-01',
        payload,
        WAKTU_SERVER,
      ),
      prosesRecordAttendance(
        mockDb,
        'seed-praktikan-01',
        payload,
        WAKTU_SERVER,
      ),
    ]);

    const sukses = [res1, res2].filter((r) => r.status === 'fulfilled');
    const gagal = [res1, res2].filter((r) => r.status === 'rejected');

    assert.equal(sukses.length, 1);
    assert.equal(gagal.length, 1);

    const rejectedReason = (gagal[0] as PromiseRejectedResult).reason;
    assert.ok(rejectedReason instanceof HttpsError);
    assert.equal(rejectedReason.code, 'already-exists');

    const savedDoc = store.get(
      'presensi/seed-sesi-ppb-03_seed-praktikan-01',
    );
    assert.ok(savedDoc);
    assert.equal(
      savedDoc.idPresensi,
      'seed-sesi-ppb-03_seed-praktikan-01',
    );
  });

  it('mencari laboratorium melalui field nama ketika labId kosong pada sesi', async () => {
    const queriedFields: Array<{ field: string; value: unknown }> = [];
    const store = new Map<string, Record<string, unknown>>([
      [
        'sesi/seed-sesi-ppb-03',
        {
          idSesi: 'seed-sesi-ppb-03',
          kelasId: 'seed-kelas-ppb-a',
          lokasi: 'Lab RPL',
          statusSesi: 'DIBUKA',
          waktuMulai: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER - 30 * 60 * 1000),
          waktuSelesai: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER + 60 * 60 * 1000),
          openedAt: admin.firestore.Timestamp.fromMillis(WAKTU_SERVER - 5 * 60 * 1000),
          diarsipkan: false,
          tokenQrAktif: 'SEED-QR-PPB03',
        },
      ],
      [
        'keanggotaan/seed-kelas-ppb-a_seed-praktikan-01',
        { status: 'AKTIF' },
      ],
      [
        'kelas/seed-kelas-ppb-a',
        { diarsipkan: false, gracePeriodMenit: 15, nominalDenda: 0 },
      ],
      [
        'pengguna/seed-praktikan-01',
        { peran: 'PRAKTIKAN' },
      ],
    ]);

    const makeDocRef = (path: string) => ({
      path,
      collection(subName: string) {
        return {
          doc(subId: string) {
            return makeDocRef(`${path}/${subName}/${subId}`);
          },
        };
      },
    });

    const mockDb = {
      collection(name: string) {
        return {
          doc(id: string) {
            return makeDocRef(`${name}/${id}`);
          },
          where(field: string, _op: string, value: unknown) {
            if (name === 'laboratorium') {
              queriedFields.push({ field, value });
            }
            return {
              where() {
                return {
                  limit() {
                    return { __isQuery: true, collectionName: name };
                  },
                };
              },
              limit() {
                return { __isQuery: true, collectionName: name };
              },
            };
          },
        };
      },
      async runTransaction<T>(
        fn: (tx: {
          get: (target: unknown) => Promise<unknown>;
          set: (ref: { path: string }, data: Record<string, unknown>) => void;
        }) => Promise<T>,
      ): Promise<T> {
        const tx = {
          async get(target: unknown) {
            if (target && typeof target === 'object' && '__isQuery' in target) {
              const q = target as { collectionName?: string };
              if (q.collectionName === 'laboratorium') {
                return {
                  empty: false,
                  docs: [{ data: () => ({ ...LAB_RPL, nama: 'Lab RPL' }) }],
                };
              }
              return { empty: true, docs: [] };
            }
            const ref = target as { path: string };
            const data = store.get(ref.path);
            return { exists: data !== undefined, data: () => data };
          },
          set(ref: { path: string }, data: Record<string, unknown>) {
            store.set(ref.path, data);
          },
        };
        return fn(tx);
      },
    } as unknown as admin.firestore.Firestore;

    const hasil = await prosesRecordAttendance(
      mockDb,
      'seed-praktikan-01',
      buatPayloadValid({ buktiQr: 'hadirin:seed-sesi-ppb-03:SEED-QR-PPB03' }),
      WAKTU_SERVER,
    );

    assert.equal(hasil.ok, true);
    assert.deepEqual(queriedFields, [{ field: 'nama', value: 'Lab RPL' }]);
  });

  it('menargetkan region asia-southeast2 pada endpoint callable recordAttendance', () => {
    assert.deepEqual(recordAttendance.__endpoint?.region, ['asia-southeast2']);
  });
});