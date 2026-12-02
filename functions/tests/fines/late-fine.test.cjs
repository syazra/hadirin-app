const assert = require('node:assert/strict');
const test = require('node:test');
const { Timestamp } = require('firebase-admin/firestore');
const {
  evaluasiKeterlambatan,
  extractKebijakanDenda,
} = require('../../lib/fines/fine-contract');
const { prosesDendaPresensi } = require('../../lib/fines/create-fine');
const { prosesRecordAttendance } = require('../../lib/attendance/record-attendance');

function createMockDb(initialEntries = []) {
  const docs = new Map(initialEntries);
  let lock = Promise.resolve();

  const makeDocRef = (path) => ({
    path,
    id: path.split('/').at(-1),
    collection(sub) {
      return {
        doc: (subId) => makeDocRef(`${path}/${sub}/${subId}`),
      };
    },
  });

  const makeQuery = (collPath, filters = []) => ({
    __isQuery: true,
    collPath,
    filters,
    where(field, op, value) {
      return makeQuery(collPath, [...filters, { field, op, value }]);
    },
    limit() {
      return this;
    },
  });

  const matchQuery = (q) => {
    const matched = [];
    for (const [path, data] of docs.entries()) {
      if (!path.startsWith(`${q.collPath}/`)) continue;
      if (path.slice(q.collPath.length + 1).includes('/')) continue;
      const ok = q.filters.every((f) => f.op === '==' && data[f.field] === f.value);
      if (ok) {
        matched.push({ id: path.split('/').at(-1), exists: true, data: () => data });
      }
    }
    return { empty: matched.length === 0, docs: matched };
  };

  const db = {
    docs,
    collection: (name) => ({
      doc: (id) => makeDocRef(`${name}/${id}`),
      where: (field, op, value) => makeQuery(name, [{ field, op, value }]),
    }),
    runTransaction(fn) {
      const op = lock.then(async () => {
        const writes = [];
        let wrote = false;
        const tx = {
          async get(target) {
            assert.equal(wrote, false, 'Transaction must perform all reads before writes');
            if (target && target.__isQuery) {
              return matchQuery(target);
            }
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

test('evaluasiKeterlambatan enforces strict grace-period boundary (<= on-time, > late)', () => {
  const mulaiMs = 1_760_000_000_000;
  const grace = 15;
  const batasMs = mulaiMs + grace * 60_000;

  const tepatBatas = evaluasiKeterlambatan({
    waktuHadirMs: batasMs,
    waktuMulaiMs: mulaiMs,
    gracePeriodMenit: grace,
    nominalDenda: 10_000,
    izinDisetujui: false,
  });
  assert.equal(tepatBatas.terlambat, false);
  assert.equal(tepatBatas.alasan, 'TEPAT_WAKTU');

  const lewat1Ms = evaluasiKeterlambatan({
    waktuHadirMs: batasMs + 1,
    waktuMulaiMs: mulaiMs,
    gracePeriodMenit: grace,
    nominalDenda: 10_000,
    izinDisetujui: false,
  });
  assert.equal(lewat1Ms.terlambat, true);
  assert.equal(lewat1Ms.keterlambatanMenit, 1);
  assert.equal(lewat1Ms.nominalDenda, 10_000);
});

test('evaluasiKeterlambatan skips when nominalDenda === 0 or approved izin exists', () => {
  const mulaiMs = 1_760_000_000_000;

  const nol = evaluasiKeterlambatan({
    waktuHadirMs: mulaiMs + 60 * 60_000,
    waktuMulaiMs: mulaiMs,
    gracePeriodMenit: 10,
    nominalDenda: 0,
    izinDisetujui: false,
  });
  assert.equal(nol.terlambat, false);
  assert.equal(nol.alasan, 'TANPA_DENDA');

  const izin = evaluasiKeterlambatan({
    waktuHadirMs: mulaiMs + 60 * 60_000,
    waktuMulaiMs: mulaiMs,
    gracePeriodMenit: 10,
    nominalDenda: 25_000,
    izinDisetujui: true,
  });
  assert.equal(izin.terlambat, false);
  assert.equal(izin.alasan, 'IZIN_DISETUJUI');
});

test('extractKebijakanDenda prioritizes kelas config and falls back to lab when omitted', () => {
  assert.deepEqual(
    extractKebijakanDenda({
      kelas: { gracePeriodMenit: 10, nominalDenda: 15_000 },
      lab: { gracePeriodMenit: 30, nominalDenda: 50_000 },
    }),
    { gracePeriodMenit: 10, nominalDenda: 15_000 },
  );
  assert.deepEqual(
    extractKebijakanDenda({
      kelas: { namaPraktikum: 'PPK' },
      lab: { gracePeriodMenit: 20, nominalDenda: 20_000 },
    }),
    { gracePeriodMenit: 20, nominalDenda: 20_000 },
  );
});

test('prosesDendaPresensi evaluates lateness against openedAt + gracePeriodMenit and creates tagihanDenda idempotently', async () => {
  const jadwalMulaiMs = 1_760_000_000_000;
  const openedAtMs = jadwalMulaiMs + 30 * 60_000;
  const hadirMs = openedAtMs + 25 * 60_000;
  const db = createMockDb([
    [
      'presensi/sesi-1_mhs-1',
      {
        idPresensi: 'sesi-1_mhs-1',
        sesiId: 'sesi-1',
        kelasId: 'kelas-1',
        uid: 'mhs-1',
        waktuHadir: Timestamp.fromMillis(hadirMs),
      },
    ],
    [
      'sesi/sesi-1',
      {
        kelasId: 'kelas-1',
        judul: 'Pertemuan 4',
        waktuMulai: Timestamp.fromMillis(jadwalMulaiMs),
        openedAt: Timestamp.fromMillis(openedAtMs),
      },
    ],
    [
      'kelas/kelas-1',
      {
        namaPraktikum: 'PPK A',
        kodeKelas: 'PPK-A',
        asistenUid: 'asisten-1',
        gracePeriodMenit: 15,
        nominalDenda: 15_000,
      },
    ],
    [
      'pengguna/mhs-1',
      { uid: 'mhs-1', nama: 'Budi Santoso', nim: '24060122120001' },
    ],
  ]);

  const first = await prosesDendaPresensi(db, 'sesi-1_mhs-1');
  assert.equal(first.created, true);
  assert.equal(first.nominal, 15_000);
  assert.equal(first.keterlambatanMenit, 10);

  const tagihan = db.docs.get('tagihanDenda/sesi-1_mhs-1');
  assert.ok(tagihan);
  assert.equal(tagihan.statusPembayaran, 'UNPAID');
  assert.equal(tagihan.uid, 'mhs-1');
  assert.equal(tagihan.presensiId, 'sesi-1_mhs-1');
  assert.equal(tagihan.nominal, 15_000);

  const notifEvents = [...db.docs.entries()].filter(([k]) =>
    k.startsWith('notificationEvents/'),
  );
  assert.equal(notifEvents.length, 1);
  assert.equal(notifEvents[0][1].input.type, 'DENDA_TERBIT');
  assert.equal(notifEvents[0][1].input.routeKey, 'DENDA');
  assert.equal(notifEvents[0][1].input.entityId, 'sesi-1_mhs-1');

  const second = await prosesDendaPresensi(db, 'sesi-1_mhs-1');
  assert.deepEqual(second, { created: false, reason: 'TAGIHAN_SUDAH_ADA' });
});

test('prosesRecordAttendance issues tagihanDenda synchronously against openedAt + gracePeriodMenit and stays idempotent', async () => {
  const jadwalMulaiMs = 1_763_540_000_000;
  const openedAtMs = 1_763_550_000_000;
  const waktuServerMs = openedAtMs + 20 * 60_000;
  const db = createMockDb([
    [
      'sesi/sesi-telat',
      {
        idSesi: 'sesi-telat',
        kelasId: 'kelas-telat',
        labId: 'lab-1',
        judul: 'Modul 5',
        statusSesi: 'DIBUKA',
        diarsipkan: false,
        waktuMulai: Timestamp.fromMillis(jadwalMulaiMs),
        waktuSelesai: Timestamp.fromMillis(waktuServerMs + 60 * 60_000),
        openedAt: Timestamp.fromMillis(openedAtMs),
      },
    ],
    ['sesi/sesi-telat/rahasia/qr', { kodeQr: 'QR-TELAT-1' }],
    [
      'kelas/kelas-telat',
      {
        namaPraktikum: 'Struktur Data',
        kodeKelas: 'IF201',
        asistenUid: 'asisten-1',
        gracePeriodMenit: 10,
        nominalDenda: 12_000,
      },
    ],
    [
      'laboratorium/lab-1',
      {
        latitude: -7.051945,
        longitude: 110.440125,
        radiusPresensi: 50,
        aktif: true,
      },
    ],
    ['keanggotaan/kelas-telat_mhs-2', { status: 'AKTIF' }],
    ['pengguna/mhs-2', { peran: 'PRAKTIKAN', nama: 'Siti Aminah', nim: '24060122140099' }],
  ]);

  const result = await prosesRecordAttendance(
    db,
    'mhs-2',
    {
      sesiId: 'sesi-telat',
      buktiQr: 'QR-TELAT-1',
      koordinat: { latitude: -7.05195, longitude: 110.44013 },
      akurasi: 10,
      timestamp: waktuServerMs - 2_000,
    },
    waktuServerMs,
  );

  assert.equal(result.ok, true);
  assert.deepEqual(result.denda, {
    idTagihan: 'sesi-telat_mhs-2',
    nominal: 12_000,
    keterlambatanMenit: 10,
  });
  assert.equal(db.docs.get('tagihanDenda/sesi-telat_mhs-2').nominal, 12_000);

  const triggerRes = await prosesDendaPresensi(db, 'sesi-telat_mhs-2');
  assert.deepEqual(triggerRes, { created: false, reason: 'TAGIHAN_SUDAH_ADA' });
});