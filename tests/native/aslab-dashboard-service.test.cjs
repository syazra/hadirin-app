/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

function transpile(relativePath, root = '../../src') {
  const source = fs.readFileSync(path.join(__dirname, root, relativePath), 'utf8');
  return ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText;
}

function loadModule(code, imports = {}) {
  const exports = {};
  vm.runInNewContext(code, {
    exports,
    Date,
    require: (name) => {
      assert.ok(name in imports, `Import tidak dimock: ${name}`);
      return imports[name];
    },
  });
  return exports;
}

const periodeWaktu = loadModule(transpile('utils/periode-waktu.ts'));
const service = loadModule(
  transpile('services/aslab-dashboard-service.ts'),
  { '@/utils/periode-waktu': periodeWaktu },
);

function lab(idLab, aktif = true) {
  return { idLab, aktif };
}

function kelas(idKelas, labId = 'lab-a', diarsipkan = false) {
  return { idKelas, labId, diarsipkan };
}

function anggota({
  kelasId = 'kelas-a', uid = 'praktikan-01', peran = 'PRAKTIKAN', status = 'AKTIF',
} = {}) {
  return { kelasId, uid, peran, status };
}

function sesi({
  idSesi,
  kelasId = 'kelas-a',
  waktuMulai,
  waktuSelesai,
  statusSesi = 'BELUM_DIBUKA',
  diarsipkan = false,
} = {}) {
  return {
    idSesi,
    kelasId,
    waktuMulai,
    waktuSelesai: waktuSelesai ?? null,
    statusSesi,
    diarsipkan,
  };
}

const now = new Date('2026-12-01T04:00:00.000Z');

test('ringkasan laboratorium menghitung total termasuk nonaktif dan jumlah aktif', () => {
  assert.deepEqual(
    { ...service.hitungRingkasanLaboratoriumDashboard([
      lab('lab-a', true), lab('lab-b', false), lab('lab-c', true),
    ]) },
    { jumlahTotal: 3, jumlahAktif: 2 },
  );
});

test('ringkasan praktikan hanya menghitung role PRAKTIKAN berstatus AKTIF', () => {
  const result = service.hitungRingkasanPraktikanDashboard(
    [lab('lab-a')],
    [kelas('kelas-a')],
    [
      anggota({ uid: 'aktif' }),
      anggota({ uid: 'nonaktif', status: 'NONAKTIF' }),
      anggota({ uid: 'asisten', peran: 'ASISTEN' }),
      anggota({ uid: 'role-tidak-valid', peran: 'SUPERADMIN' }),
      anggota({ uid: '' }),
      anggota({ uid: '   ' }),
      anggota({ uid: 42 }),
    ],
  );

  assert.equal(result.jumlahUnik, 1);
  assert.equal(result.jumlahUnikPerLab['lab-a'], 1);
});

test('praktikan lintas kelas dideduplikasi global dan per laboratorium', () => {
  const result = service.hitungRingkasanPraktikanDashboard(
    [lab('lab-a'), lab('lab-b')],
    [kelas('kelas-a1', 'lab-a'), kelas('kelas-a2', 'lab-a'), kelas('kelas-b', 'lab-b')],
    [
      anggota({ kelasId: 'kelas-a1', uid: 'sama' }),
      anggota({ kelasId: 'kelas-a2', uid: 'sama' }),
      anggota({ kelasId: 'kelas-b', uid: 'sama' }),
      anggota({ kelasId: 'kelas-b', uid: 'orang-lain' }),
    ],
  );

  assert.equal(result.jumlahUnik, 2);
  assert.deepEqual({ ...result.jumlahUnikPerLab }, { 'lab-a': 1, 'lab-b': 2 });
});

test('kelas arsip tidak menyumbang praktikan operasional', () => {
  const result = service.hitungRingkasanPraktikanDashboard(
    [lab('lab-a')],
    [kelas('kelas-a', 'lab-a', true)],
    [anggota()],
  );

  assert.equal(result.jumlahUnik, 0);
  assert.equal(result.jumlahUnikPerLab['lab-a'], 0);
});

test('sesi dikelompokkan sebagai akan datang, saat ini, dan riwayat', () => {
  const activities = service.klasifikasikanAktivitasSesiDashboard(
    [
      sesi({ idSesi: 'mendatang', waktuMulai: new Date('2026-12-01T05:00:00Z'), waktuSelesai: new Date('2026-12-01T07:00:00Z') }),
      sesi({ idSesi: 'sekarang', waktuMulai: new Date('2026-12-01T03:00:00Z'), waktuSelesai: new Date('2026-12-01T05:00:00Z'), statusSesi: 'DIBUKA' }),
      sesi({ idSesi: 'lampau', waktuMulai: new Date('2026-12-01T00:00:00Z'), waktuSelesai: new Date('2026-12-01T02:00:00Z') }),
    ],
    [kelas('kelas-a')],
    now,
  );

  assert.deepEqual(Array.from(activities, (item) => item.kategoriWaktu), [
    'RIWAYAT', 'SAAT_INI', 'AKAN_DATANG',
  ]);
});

test('sesi ditutup sebelum jadwal berakhir langsung masuk riwayat dengan status terpisah', () => {
  const [activity] = service.klasifikasikanAktivitasSesiDashboard(
    [sesi({
      idSesi: 'ditutup-awal',
      waktuMulai: new Date('2026-12-01T03:00:00Z'),
      waktuSelesai: new Date('2026-12-01T05:00:00Z'),
      statusSesi: 'DITUTUP',
    })],
    [kelas('kelas-a')],
    now,
  );

  assert.equal(activity.kategoriWaktu, 'RIWAYAT');
  assert.equal(activity.statusSesi, 'DITUTUP');
  assert.equal(activity.sesiBelumDitutup, false);
});

test('sesi DIBUKA setelah waktu selesai masuk riwayat dengan penanda belum ditutup', () => {
  const [activity] = service.klasifikasikanAktivitasSesiDashboard(
    [sesi({
      idSesi: 'terlambat-menutup',
      waktuMulai: new Date('2026-12-01T01:00:00Z'),
      waktuSelesai: new Date('2026-12-01T03:00:00Z'),
      statusSesi: 'DIBUKA',
    })],
    [kelas('kelas-a')],
    now,
  );

  assert.equal(activity.kategoriWaktu, 'RIWAYAT');
  assert.equal(activity.statusSesi, 'DIBUKA');
  assert.equal(activity.sesiBelumDitutup, true);
});

test('waktu selesai kosong memakai estimasi dua jam dan menandainya', () => {
  const [activity] = service.klasifikasikanAktivitasSesiDashboard(
    [sesi({
      idSesi: 'estimasi',
      waktuMulai: new Date('2026-12-01T03:00:00Z'),
      statusSesi: 'BELUM_DIBUKA',
    })],
    [kelas('kelas-a')],
    now,
  );

  assert.equal(activity.kategoriWaktu, 'SAAT_INI');
  assert.equal(activity.waktuSelesaiEfektif.toISOString(), '2026-12-01T05:00:00.000Z');
  assert.equal(activity.waktuSelesaiEstimasi, true);
});

test('waktu mulai tidak valid tidak menghasilkan aktivitas', () => {
  const activities = service.klasifikasikanAktivitasSesiDashboard(
    [sesi({ idSesi: 'tanpa-waktu', waktuMulai: new Date(Number.NaN) })],
    [kelas('kelas-a')],
    now,
  );

  assert.deepEqual(Array.from(activities), []);
});

test('sesi dan kelas arsip dikecualikan serta ID sesi dideduplikasi', () => {
  const valid = sesi({
    idSesi: 'sesi-sama',
    waktuMulai: new Date('2026-12-01T03:00:00Z'),
    waktuSelesai: new Date('2026-12-01T05:00:00Z'),
  });
  const activities = service.klasifikasikanAktivitasSesiDashboard(
    [
      valid,
      { ...valid, statusSesi: 'DITUTUP' },
      sesi({ idSesi: 'sesi-arsip', waktuMulai: now, diarsipkan: true }),
      sesi({ idSesi: 'kelas-arsip', kelasId: 'kelas-arsip', waktuMulai: now }),
    ],
    [kelas('kelas-a'), kelas('kelas-arsip', 'lab-a', true)],
    now,
  );

  assert.equal(activities.length, 1);
  assert.equal(activities[0].statusSesi, 'BELUM_DIBUKA');
});

test('sesi dari kelas aktif tetap masuk aktivitas dashboard', () => {
  const activities = service.klasifikasikanAktivitasSesiDashboard(
    [sesi({
      idSesi: 'sesi-kelas-aktif',
      kelasId: 'kelas-aktif',
      waktuMulai: now,
      waktuSelesai: new Date('2026-12-01T06:00:00Z'),
    })],
    [kelas('kelas-aktif', 'lab-a', false)],
    now,
  );

  assert.equal(activities.length, 1);
  assert.equal(activities[0].idSesi, 'sesi-kelas-aktif');
});

test('sesi dari kelas arsip tidak masuk aktivitas dashboard', () => {
  const activities = service.klasifikasikanAktivitasSesiDashboard(
    [sesi({
      idSesi: 'sesi-kelas-arsip',
      kelasId: 'kelas-arsip',
      waktuMulai: now,
    })],
    [kelas('kelas-arsip', 'lab-a', true)],
    now,
  );

  assert.equal(activities.length, 0);
});

test('sesi tanpa kelas induk dalam daftar operasional tidak masuk dashboard', () => {
  const activities = service.klasifikasikanAktivitasSesiDashboard(
    [sesi({
      idSesi: 'sesi-kelas-hilang',
      kelasId: 'kelas-tidak-ada',
      waktuMulai: now,
    })],
    [kelas('kelas-lain', 'lab-a', false)],
    now,
  );

  assert.equal(activities.length, 0);
});

test('filter periode memakai waktu mulai dan batas inklusif WIB untuk hari, minggu, dan bulan', () => {
  const refs = [
    {
      period: 'HARI',
      now: new Date('2026-06-07T16:59:59.999Z'),
      beforeStart: '2026-06-06T16:59:59.999Z',
      start: '2026-06-06T17:00:00.000Z',
      end: '2026-06-07T16:59:59.999Z',
      afterEnd: '2026-06-07T17:00:00.000Z',
    },
    {
      period: 'MINGGU',
      now: new Date('2026-06-10T12:00:00.000Z'),
      beforeStart: '2026-06-07T16:59:59.999Z',
      start: '2026-06-07T17:00:00.000Z',
      end: '2026-06-14T16:59:59.999Z',
      afterEnd: '2026-06-14T17:00:00.000Z',
    },
    {
      period: 'BULAN',
      now: new Date('2026-06-10T12:00:00.000Z'),
      beforeStart: '2026-05-31T16:59:59.999Z',
      start: '2026-05-31T17:00:00.000Z',
      end: '2026-06-30T16:59:59.999Z',
      afterEnd: '2026-06-30T17:00:00.000Z',
    },
  ];

  for (const { period, now: reference, beforeStart, start, end, afterEnd } of refs) {
    const activities = [beforeStart, start, end, afterEnd].map((date, index) => ({
      idSesi: `${period}-${index}`,
      waktuMulai: new Date(date),
    }));
    const filtered = service.filterAktivitasSesiDashboardMenurutPeriode(
      activities,
      period,
      reference,
    );

    assert.deepEqual(Array.from(filtered, (item) => item.idSesi), [
      `${period}-1`, `${period}-2`,
    ]);
  }
});

test('status laboratorium menampilkan semua lab dan memprioritaskan berlangsung, datang, riwayat', () => {
  const labAktif = lab('lab-aktif');
  const labAkanDatang = lab('lab-akan-datang');
  const labRiwayat = lab('lab-riwayat');
  const labKosong = lab('lab-kosong', false);
  const aktivitas = [
    {
      ...sesi({ idSesi: 'mendatang-a', waktuMulai: new Date('2026-12-01T06:00:00Z') }),
      labId: 'lab-aktif', kategoriWaktu: 'AKAN_DATANG',
    },
    {
      ...sesi({ idSesi: 'berlangsung-a', waktuMulai: new Date('2026-12-01T03:00:00Z') }),
      labId: 'lab-aktif', kategoriWaktu: 'SAAT_INI',
    },
    {
      ...sesi({ idSesi: 'mendatang-b', waktuMulai: new Date('2026-12-01T05:00:00Z') }),
      labId: 'lab-akan-datang', kategoriWaktu: 'AKAN_DATANG',
    },
    {
      ...sesi({ idSesi: 'riwayat-c', waktuMulai: new Date('2026-12-01T01:00:00Z') }),
      labId: 'lab-riwayat', kategoriWaktu: 'RIWAYAT',
    },
  ];

  const result = service.ringkasKegiatanPerLaboratoriumDashboard(
    [labAktif, labAkanDatang, labRiwayat, labKosong],
    aktivitas,
  );

  assert.deepEqual(Array.from(result, (item) => item.status), [
    'SEDANG BERLANGSUNG', 'AKAN DATANG', 'RIWAYAT', 'TIDAK ADA KEGIATAN',
  ]);
  assert.equal(result[0].aktivitas.idSesi, 'berlangsung-a');
  assert.equal(result[3].aktivitas, null);
  assert.equal(result.length, 4);
});

test('deduplikasi tagihan per presensi mencegah ringkasan denda terhitung ganda', () => {
  const tagihan = (idTagihan, presensiId, nominal, statusPembayaran) => ({
    idTagihan,
    presensiId,
    nominal,
    statusPembayaran,
  });
  const unik = service.deduplikasiTagihanDashboard([
    tagihan('tagihan-1', 'presensi-1', 5000, 'PAID'),
    tagihan('salinan-tagihan-1', 'presensi-1', 5000, 'PAID'),
    tagihan('tagihan-2', 'presensi-2', 3000, 'UNPAID'),
  ]);
  const ringkasan = periodeWaktu.hitungRingkasanKeuangan(unik);

  assert.deepEqual(Array.from(unik, (item) => item.idTagihan), [
    'tagihan-1', 'tagihan-2',
  ]);
  assert.equal(ringkasan.jumlahTertagih, 2);
  assert.equal(ringkasan.totalTertagih, 8000);
  assert.equal(ringkasan.jumlahLunas, 1);
});
