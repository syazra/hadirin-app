/* global __dirname */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');
const ts = require('typescript');

const model = require('../../model-edom.json');
const { createSentimentClassifier } = require('../../sentiment.js');

const serviceSource = ts.transpileModule(
  fs.readFileSync(path.join(__dirname, '../../src/services/izin-service.ts'), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS } },
).outputText;

function siapkanServiceAjukanIzin(opsi = {}) {
  const tersimpanIzin = new Map();
  if (opsi.izinAwal) {
    tersimpanIzin.set(opsi.idDokumen ?? 'sesi-1_praktikan-1', opsi.izinAwal);
  }

  let jumlahTransaksi = 0;
  let modeGetDocIzin = opsi.modeGetDocIzin ?? 'sukses';

  const profil =
    opsi.profil === undefined ? { peran: 'PRAKTIKAN' } : opsi.profil;
  const sesi =
    opsi.sesi === undefined
      ? { kelasId: 'kelas-1', statusSesi: 'DIBUKA', diarsipkan: false }
      : opsi.sesi;
  const kelas =
    opsi.kelas === undefined ? { diarsipkan: false } : opsi.kelas;
  const keanggotaan =
    opsi.keanggotaan === undefined
      ? { uid: 'praktikan-1', kelasId: 'kelas-1', status: 'AKTIF' }
      : opsi.keanggotaan;
  const presensi = opsi.presensi ?? null;

  const ref = (koleksi, id) => ({ koleksi, id });
  const snapshot = (data) => ({
    exists: () => data !== null && data !== undefined,
    data: () => data,
  });

  const firestore = {
    collection: (_db, koleksi) => ({ koleksi }),
    doc: (_db, koleksi, id) => ref(koleksi, id),
    query: (target) => target,
    where: () => ({}),
    onSnapshot: () => () => {},
    serverTimestamp: () => ({ sentinel: 'serverTimestamp' }),
    getDoc: async (target) => {
      if (target.koleksi === 'pengguna') {
        return snapshot(profil);
      }
      if (target.koleksi === 'izin') {
        if (modeGetDocIzin === 'error') {
          throw new Error('firestore/unavailable');
        }
        if (modeGetDocIzin === 'kosong') {
          return snapshot(null);
        }
        const data = tersimpanIzin.get(target.id);
        if (!data) return snapshot(null);
        const tanggalServer =
          opsi.serverTimestampDate ?? new Date('2026-12-03T01:00:00Z');
        return snapshot({
          ...data,
          dibuatPada: { toDate: () => tanggalServer },
          waktuSentimenLokal: { toDate: () => tanggalServer },
        });
      }
      return snapshot(null);
    },
    runTransaction: async (_db, callback) => {
      jumlahTransaksi += 1;
      if (opsi.errorTransaksi) {
        throw opsi.errorTransaksi;
      }
      return callback({
        get: async (target) => {
          if (target.koleksi === 'sesi') return snapshot(sesi);
          if (target.koleksi === 'kelas') return snapshot(kelas);
          if (target.koleksi === 'keanggotaan') return snapshot(keanggotaan);
          if (target.koleksi === 'presensi') return snapshot(presensi);
          if (target.koleksi === 'izin') {
            return snapshot(tersimpanIzin.get(target.id) ?? null);
          }
          return snapshot(null);
        },
        set: (target, data) => {
          tersimpanIzin.set(target.id, data);
        },
        update: () => {},
      });
    },
  };

  const currentUser =
    opsi.currentUser === undefined ? { uid: 'praktikan-1' } : opsi.currentUser;

  const imports = {
    '@react-native-firebase/firestore': firestore,
    '@/lib/firebase': {
      getFirebaseServices: () => ({
        auth: { currentUser },
        db: {},
      }),
    },
    '@/utils/kategori-izin': {
      normalisasiKategoriIzinTersimpan: (value) => value ?? null,
    },
    '../../sentiment.js': { createSentimentClassifier },
    '../../model-edom.json': model,
    './notification-intent': {
      buatReferensiNotifikasi: () => ({}),
      catatNotifikasi: () => ({}),
    },
  };

  const exports = {};
  vm.runInNewContext(serviceSource, {
    Error,
    exports,
    require: (name) => {
      assert.ok(name in imports, `Import tidak dimock: ${name}`);
      return imports[name];
    },
  });

  return {
    ajukanIzin: exports.ajukanIzin,
    tersimpanIzin,
    get jumlahTransaksi() {
      return jumlahTransaksi;
    },
    setModeGetDocIzin(mode) {
      modeGetDocIzin = mode;
    },
  };
}

test('ajukanIzin: kegagalan getDoc setelah transaksi tetap mengembalikan berhasil dengan fallback', async () => {
  const layanan = siapkanServiceAjukanIzin({ modeGetDocIzin: 'error' });

  const hasil = await layanan.ajukanIzin('sesi-1', 'Sakit demam sejak pagi');

  assert.equal(hasil.ok, true);
  if (hasil.ok) {
    assert.equal(hasil.data.idIzin, 'sesi-1_praktikan-1');
    assert.equal(hasil.data.sesiId, 'sesi-1');
    assert.equal(hasil.data.kelasId, 'kelas-1');
    assert.equal(hasil.data.uid, 'praktikan-1');
    assert.equal(hasil.data.statusIzin, 'MENUNGGU');
    assert.equal(hasil.data.dibuatPada, null);
    assert.equal(hasil.data.waktuSentimenLokal, null);
  }
  assert.equal(layanan.tersimpanIzin.has('sesi-1_praktikan-1'), true);
});

test('ajukanIzin: snapshot getDoc kosong setelah transaksi tetap mengembalikan berhasil dengan fallback', async () => {
  const layanan = siapkanServiceAjukanIzin({ modeGetDocIzin: 'kosong' });

  const hasil = await layanan.ajukanIzin('sesi-1', 'Ada keperluan keluarga');

  assert.equal(hasil.ok, true);
  if (hasil.ok) {
    assert.equal(hasil.data.statusIzin, 'MENUNGGU');
    assert.equal(hasil.data.dibuatPada, null);
  }
  assert.equal(layanan.tersimpanIzin.has('sesi-1_praktikan-1'), true);
});

test('ajukanIzin: getDoc sukses setelah transaksi mengembalikan data server lengkap', async () => {
  const waktuServer = new Date('2026-12-03T01:30:00Z');
  const layanan = siapkanServiceAjukanIzin({
    modeGetDocIzin: 'sukses',
    serverTimestampDate: waktuServer,
  });

  const hasil = await layanan.ajukanIzin('sesi-1', 'Mengikuti lomba delegasi UNDIP');

  assert.equal(hasil.ok, true);
  if (hasil.ok) {
    assert.equal(hasil.data.statusIzin, 'MENUNGGU');
    assert.equal(hasil.data.dibuatPada?.getTime(), waktuServer.getTime());
  }
});

test('ajukanIzin: pengiriman ulang setelah pembacaan lanjutan gagal ditolak dengan SUDAH_ADA_IZIN tanpa duplikat', async () => {
  const layanan = siapkanServiceAjukanIzin({ modeGetDocIzin: 'error' });

  const pertama = await layanan.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(pertama.ok, true);
  assert.equal(layanan.tersimpanIzin.size, 1);

  layanan.setModeGetDocIzin('sukses');
  const kedua = await layanan.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(kedua.ok, false);
  if (!kedua.ok) {
    assert.equal(kedua.alasan, 'SUDAH_ADA_IZIN');
  }
  assert.equal(layanan.tersimpanIzin.size, 1);
});

test('ajukanIzin: menolak transaksi sebelum tersimpan jika sudah presensi (SUDAH_PRESENSI)', async () => {
  const layanan = siapkanServiceAjukanIzin({
    presensi: { idPresensi: 'sesi-1_praktikan-1' },
  });

  const hasil = await layanan.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(hasil.ok, false);
  if (!hasil.ok) {
    assert.equal(hasil.alasan, 'SUDAH_PRESENSI');
  }
  assert.equal(layanan.tersimpanIzin.size, 0);
});

test('ajukanIzin: menolak transaksi sebelum tersimpan jika sesi sudah ditutup (SUDAH_DITUTUP)', async () => {
  const layanan = siapkanServiceAjukanIzin({
    sesi: { kelasId: 'kelas-1', statusSesi: 'DITUTUP', diarsipkan: false },
  });

  const hasil = await layanan.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(hasil.ok, false);
  if (!hasil.ok) {
    assert.equal(hasil.alasan, 'SUDAH_DITUTUP');
  }
  assert.equal(layanan.tersimpanIzin.size, 0);
});

test('ajukanIzin: menolak transaksi sebelum tersimpan jika kelas atau sesi diarsipkan (DATA_DIARSIPKAN)', async () => {
  const layananKelasArsip = siapkanServiceAjukanIzin({
    kelas: { diarsipkan: true },
  });
  const hasilKelas = await layananKelasArsip.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(hasilKelas.ok, false);
  if (!hasilKelas.ok) {
    assert.equal(hasilKelas.alasan, 'DATA_DIARSIPKAN');
  }
  assert.equal(layananKelasArsip.tersimpanIzin.size, 0);

  const layananSesiArsip = siapkanServiceAjukanIzin({
    sesi: { kelasId: 'kelas-1', statusSesi: 'DIBUKA', diarsipkan: true },
  });
  const hasilSesi = await layananSesiArsip.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(hasilSesi.ok, false);
  if (!hasilSesi.ok) {
    assert.equal(hasilSesi.alasan, 'DATA_DIARSIPKAN');
  }
  assert.equal(layananSesiArsip.tersimpanIzin.size, 0);
});

test('ajukanIzin: menolak transaksi sebelum tersimpan jika bukan anggota aktif (BUKAN_ANGGOTA)', async () => {
  const layananNonaktif = siapkanServiceAjukanIzin({
    keanggotaan: { uid: 'praktikan-1', kelasId: 'kelas-1', status: 'NONAKTIF' },
  });
  const hasilNonaktif = await layananNonaktif.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(hasilNonaktif.ok, false);
  if (!hasilNonaktif.ok) {
    assert.equal(hasilNonaktif.alasan, 'BUKAN_ANGGOTA');
  }
  assert.equal(layananNonaktif.tersimpanIzin.size, 0);

  const layananKosong = siapkanServiceAjukanIzin({ keanggotaan: null });
  const hasilKosong = await layananKosong.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(hasilKosong.ok, false);
  if (!hasilKosong.ok) {
    assert.equal(hasilKosong.alasan, 'BUKAN_ANGGOTA');
  }
  assert.equal(layananKosong.tersimpanIzin.size, 0);
});

test('ajukanIzin: memetakan firestore/permission-denied sebelum tersimpan tanpa menulis izin', async () => {
  const layanan = siapkanServiceAjukanIzin({
    errorTransaksi: new Error('firestore/permission-denied'),
  });

  const hasil = await layanan.ajukanIzin('sesi-1', 'Sakit demam');
  assert.equal(hasil.ok, false);
  if (!hasil.ok) {
    assert.equal(hasil.alasan, 'firestore/permission-denied');
  }
  assert.equal(layanan.tersimpanIzin.size, 0);
});

test('ajukanIzin: menolak alasan kosong atau melebihi 2000 karakter tanpa membuka transaksi', async () => {
  const layanan = siapkanServiceAjukanIzin();

  const kosong = await layanan.ajukanIzin('sesi-1', '   ');
  assert.equal(kosong.ok, false);
  if (!kosong.ok) {
    assert.equal(kosong.alasan, 'INPUT_TIDAK_VALID');
  }

  const terlaluPanjang = await layanan.ajukanIzin('sesi-1', 'a'.repeat(2001));
  assert.equal(terlaluPanjang.ok, false);
  if (!terlaluPanjang.ok) {
    assert.equal(terlaluPanjang.alasan, 'INPUT_TIDAK_VALID');
  }

  assert.equal(layanan.jumlahTransaksi, 0);
  assert.equal(layanan.tersimpanIzin.size, 0);
});
