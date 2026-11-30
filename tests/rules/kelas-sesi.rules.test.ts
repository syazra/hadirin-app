import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-hadirin-kelas-sesi';
const ID_KELAS = 'kelas-01';
const ID_SESI = 'sesi-01';
const KODE_QR_VALID = '0123456789abcdef0123456789abcdef';

let testEnv: RulesTestEnvironment;

const profil = (
  nama: string,
  nim: string,
  peran: 'ASLAB' | 'ASISTEN' | 'PRAKTIKAN',
  kodePeserta: string,
) => ({
  nama,
  nim,
  email: `${nama.toLowerCase().replace(/\s+/g, '.')}@example.com`,
  peran,
  kodePeserta,
  dibuatPada: new Date(),
});

before(async () => {
  testEnv = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: {
      host: '127.0.0.1',
      port: 8080,
      rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'),
    },
  });
});

beforeEach(async () => {
  await testEnv.clearFirestore();

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    // Profil pengguna uji
    await setDoc(
      doc(db, 'pengguna', 'aslab-01'),
      profil('Aslab Satu', '240601000000', 'ASLAB', 'ASLB0001'),
    );
    await setDoc(
      doc(db, 'pengguna', 'asisten-01'),
      profil('Asisten Satu', '240601000001', 'ASISTEN', 'ASST0001'),
    );
    await setDoc(
      doc(db, 'pengguna', 'asisten-02'),
      profil('Asisten Dua', '240601000002', 'ASISTEN', 'ASST0002'),
    );
    await setDoc(
      doc(db, 'pengguna', 'praktikan-01'),
      profil('Praktikan Satu', '24060124130088', 'PRAKTIKAN', 'PRKT0001'),
    );
    await setDoc(
      doc(db, 'pengguna', 'praktikan-02'),
      profil('Praktikan Dua', '24060124120024', 'PRAKTIKAN', 'PRKT0002'),
    );

    // Mapping kode peserta
    await setDoc(doc(db, 'kodePeserta', 'PRKT0001'), {
      uid: 'praktikan-01',
      nama: 'Praktikan Satu',
      nim: '24060124130088',
    });

    // Kelas default milik asisten-01
    await setDoc(doc(db, 'kelas', ID_KELAS), {
      namaPraktikum: 'Praktikum PPK 2',
      asistenUid: 'asisten-01',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: new Date(),
    });

    // Keanggotaan default praktikan-01 (AKTIF)
    await setDoc(doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      nama: 'Praktikan Satu',
      nim: '24060124130088',
      status: 'AKTIF',
    });
  });
});

after(async () => {
  await testEnv?.cleanup();
});

function dbSebagai(uid: string) {
  return testEnv.authenticatedContext(uid, {
    email: `${uid}@example.com`,
  }).firestore();
}

async function tambahAnggotaDenganGuard(
  db: ReturnType<typeof dbSebagai>,
  kelasId: string,
  uid: string,
  nama: string,
  nim: string,
) {
  const anggotaRef = doc(db, 'keanggotaan', `${kelasId}_${uid}`);
  const guardRef = doc(db, 'sessionMembershipGuards', kelasId);
  const lockRef = doc(db, 'activeSessionLocks', uid);
  return runTransaction(db, async (tx) => {
    const [guardSnap, anggotaSnap, lockSnap] = await Promise.all([
      tx.get(guardRef),
      tx.get(anggotaRef),
      tx.get(lockRef),
    ]);
    const guard = guardSnap.data();
    if (guard?.activeSesiId != null || lockSnap.exists()) {
      throw new Error('Praktikan atau kelas sedang memiliki sesi aktif.');
    }
    if (anggotaSnap.exists()) throw new Error('Keanggotaan sudah ada.');
    tx.set(anggotaRef, { kelasId, uid, nama, nim, status: 'AKTIF' });
    tx.set(guardRef, {
      kelasId,
      revision: Number(guard?.revision ?? 0) + 1,
      activeSesiId: null,
    });
  });
}

async function ubahStatusAnggotaDenganGuard(
  db: ReturnType<typeof dbSebagai>,
  kelasId: string,
  uid: string,
  status: 'AKTIF' | 'NONAKTIF',
) {
  const anggotaRef = doc(db, 'keanggotaan', `${kelasId}_${uid}`);
  const guardRef = doc(db, 'sessionMembershipGuards', kelasId);
  const lockRef = doc(db, 'activeSessionLocks', uid);
  return runTransaction(db, async (tx) => {
    const [guardSnap, anggotaSnap, lockSnap] = await Promise.all([
      tx.get(guardRef),
      tx.get(anggotaRef),
      tx.get(lockRef),
    ]);
    const guard = guardSnap.data();
    if (status === 'AKTIF' && (guard?.activeSesiId != null || lockSnap.exists())) {
      throw new Error('Praktikan atau kelas sedang memiliki sesi aktif.');
    }
    if (!anggotaSnap.exists()) throw new Error('Keanggotaan tidak ditemukan.');
    tx.update(anggotaRef, { status });
    tx.set(guardRef, {
      kelasId,
      revision: Number(guard?.revision ?? 0) + 1,
      activeSesiId: guard?.activeSesiId ?? null,
    });
  });
}

async function siapkanSesiDenganQr(
  opsi: {
    statusSesi?: 'BELUM_DIBUKA' | 'DIBUKA' | 'DITUTUP';
    sesiDiarsipkan?: boolean;
    kelasDiarsipkan?: boolean;
  } = {},
) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    if (opsi.kelasDiarsipkan !== undefined) {
      await updateDoc(doc(db, 'kelas', ID_KELAS), {
        diarsipkan: opsi.kelasDiarsipkan,
      });
    }

    await setDoc(doc(db, 'sesi', ID_SESI), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 1: Firestore',
      lokasi: 'Lab Komputer A',
      waktuMulai: new Date('2026-11-18T08:00:00Z'),
      waktuSelesai: new Date('2026-11-18T10:00:00Z'),
      statusSesi: opsi.statusSesi ?? 'BELUM_DIBUKA',
      diarsipkan: opsi.sesiDiarsipkan ?? false,
    });

    await setDoc(doc(db, 'sesi', ID_SESI, 'rahasia', 'qr'), {
      kodeQr: KODE_QR_VALID,
    });
  });
}

async function tandaiSesiAktifDenganGuard() {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'sessionMembershipGuards', ID_KELAS), {
      kelasId: ID_KELAS,
      revision: 1,
      activeSesiId: ID_SESI,
    });
    await setDoc(doc(db, 'activeSessionLocks', 'asisten-01'), {
      uid: 'asisten-01',
      peran: 'ASISTEN',
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
    });
    await setDoc(doc(db, 'activeSessionLocks', 'praktikan-01'), {
      uid: 'praktikan-01',
      peran: 'PRAKTIKAN',
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
    });
  });
}

// ==========================================
// B02 — KELAS DAN KEANGGOTAAN PESERTA
// ==========================================

test('B02-01: aslab dapat membuat kelas baru dan asisten tidak dapat membuat kelas', async () => {
  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');

  await assertSucceeds(
    setDoc(doc(dbAslab, 'kelas', 'kelas-baru'), {
      namaPraktikum: 'Struktur Data',
      asistenUid: 'asisten-01',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
    }),
  );

  await assertFails(
    setDoc(doc(dbAsisten, 'kelas', 'kelas-ilegal-asisten'), {
      namaPraktikum: 'Struktur Data',
      asistenUid: 'asisten-01',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B02-01a: Aslab dapat membuat kelas bulk tanpa Asisten yang ditugaskan dulu', async () => {
  const db = dbSebagai('aslab-01');

  await assertSucceeds(
    setDoc(doc(db, 'kelas', 'kelas-bulk'), {
      namaPraktikum: 'Struktur Data A1 - 2026',
      mataKuliah: 'Struktur Data',
      kodeKelas: 'A1',
      tahun: 2026,
      asistenUid: '',
      asistenUids: [],
      labId: 'lab-b',
      kodeLab: 'B',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
      diperbaruiPada: serverTimestamp(),
    }),
  );
});

test('B02-02: praktikan tidak boleh membuat atau mengubah kelas', async () => {
  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'kelas', 'kelas-ilegal'), {
      namaPraktikum: 'Kelas Ilegal',
      asistenUid: 'praktikan-01',
      gracePeriodMenit: 0,
      nominalDenda: 0,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
    }),
  );

  await assertFails(
    updateDoc(doc(db, 'kelas', ID_KELAS), {
      namaPraktikum: 'Diubah Praktikan',
    }),
  );
});

test('B02-03: asisten lain tidak dapat membaca atau mengubah kelas bukan miliknya', async () => {
  const db = dbSebagai('asisten-02');

  await assertFails(getDoc(doc(db, 'kelas', ID_KELAS)));
  await assertFails(
    updateDoc(doc(db, 'kelas', ID_KELAS), {
      namaPraktikum: 'Dibajak Asisten Lain',
    }),
  );
});

test('B02-04: asisten pemilik dapat menambah peserta dengan snapshot identitas valid', async () => {
  const db = dbSebagai('asisten-01');

  await assertSucceeds(tambahAnggotaDenganGuard(
    db,
    ID_KELAS,
    'praktikan-02',
    'Praktikan Dua',
    '24060124120024',
  ));
});

test('B02-05: tambah peserta ditolak jika snapshot nama/NIM dipalsukan atau target bukan PRAKTIKAN', async () => {
  const db = dbSebagai('asisten-01');

  await assertFails(
    tambahAnggotaDenganGuard(
      db,
      ID_KELAS,
      'praktikan-02',
      'Nama Palsu',
      '24060124120024',
    ),
  );

  await assertFails(
    tambahAnggotaDenganGuard(
      db,
      ID_KELAS,
      'asisten-02',
      'Asisten Dua',
      '240601000002',
    ),
  );
});

test('B02-05a: hanya Aslab yang dapat menugaskan anggota ber-role ASISTEN', async () => {
  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');
  const dataAsisten = {
    kelasId: ID_KELAS,
    uid: 'asisten-02',
    nama: 'Asisten Dua',
    nim: '240601000002',
    peran: 'ASISTEN',
    status: 'AKTIF',
  };

  await assertFails(
    setDoc(doc(dbAsisten, 'keanggotaan', `${ID_KELAS}_asisten-02`), dataAsisten),
  );
  await assertSucceeds(
    setDoc(doc(dbAslab, 'keanggotaan', `${ID_KELAS}_asisten-02`), dataAsisten),
  );
  await assertSucceeds(
    updateDoc(doc(dbAslab, 'kelas', ID_KELAS), {
      asistenUids: ['asisten-01', 'asisten-02'],
    }),
  );
});

test('B02-06: asisten dapat menonaktifkan dan mengaktifkan ulang peserta tanpa mengubah snapshot', async () => {
  const db = dbSebagai('asisten-01');
  const anggotaRef = doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-01`);

  await assertFails(
    updateDoc(doc(db, 'kelas', ID_KELAS), {
      gracePeriodMenit: 30,
    }),
  );

  await assertSucceeds(ubahStatusAnggotaDenganGuard(db, ID_KELAS, 'praktikan-01', 'NONAKTIF'));
  await assertSucceeds(ubahStatusAnggotaDenganGuard(db, ID_KELAS, 'praktikan-01', 'AKTIF'));

  await assertFails(
    updateDoc(anggotaRef, { status: 'NONAKTIF', nama: 'Diubah' }),
  );

  await assertSucceeds(
    updateDoc(doc(dbSebagai('aslab-01'), 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      status: 'NONAKTIF',
    }),
  );
});

test('B02-09: tambah dan aktivasi praktikan ditolak saat sesi kelas aktif; menonaktifkan tidak menghapus lock', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });
  await tandaiSesiAktifDenganGuard();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'keanggotaan', `${ID_KELAS}_praktikan-02`), {
      kelasId: ID_KELAS,
      uid: 'praktikan-02',
      nama: 'Praktikan Dua',
      nim: '24060124120024',
      status: 'NONAKTIF',
    });
  });

  const db = dbSebagai('asisten-01');
  const guardRef = doc(db, 'sessionMembershipGuards', ID_KELAS);
  const tambahBatch = writeBatch(db);
  tambahBatch.set(doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-baru`), {
    kelasId: ID_KELAS,
    uid: 'praktikan-baru',
    nama: 'Praktikan Baru',
    nim: '24060124129999',
    status: 'AKTIF',
  });
  tambahBatch.update(guardRef, { revision: 2 });
  await assertFails(tambahBatch.commit());

  const aktifkanBatch = writeBatch(db);
  aktifkanBatch.update(doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-02`), { status: 'AKTIF' });
  aktifkanBatch.update(guardRef, { revision: 2 });
  await assertFails(aktifkanBatch.commit());

  const nonaktifkanBatch = writeBatch(db);
  nonaktifkanBatch.update(doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-01`), { status: 'NONAKTIF' });
  nonaktifkanBatch.update(guardRef, { revision: 2 });
  await assertSucceeds(nonaktifkanBatch.commit());
  const lock = await assertSucceeds(getDoc(doc(db, 'activeSessionLocks', 'praktikan-01')));
  assert.equal(lock.data()?.sesiId, ID_SESI);
});

test('B02-10: sesi dan penambahan anggota terserialisasi melalui guard kelas yang sama', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'BELUM_DIBUKA' });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'sessionMembershipGuards', ID_KELAS), {
      kelasId: ID_KELAS,
      revision: 1,
      activeSesiId: null,
    });
  });
  const db = dbSebagai('asisten-01');
  const guardRef = doc(db, 'sessionMembershipGuards', ID_KELAS);
  const sesiRef = doc(db, 'sesi', ID_SESI);
  let siap = 0;
  let lepasGerbang: () => void = () => {};
  const gerbang = new Promise<void>((resolve) => { lepasGerbang = resolve; });
  const tungguGerbang = async () => {
    siap += 1;
    if (siap === 2) lepasGerbang();
    await gerbang;
  };

  let tungguBukaSekali = true;
  const bukaSesi = async () => {
    for (let percobaan = 0; percobaan < 4; percobaan += 1) {
      const guardSebelum = await getDoc(guardRef);
      const revisiDiharapkan = Number(guardSebelum.data()?.revision ?? 0);
      const anggota = await getDocs(query(
        collection(db, 'keanggotaan'),
        where('kelasId', '==', ID_KELAS),
      ));
      const uids = anggota.docs
        .map((snap) => snap.data())
        .filter((data) => data.status === 'AKTIF')
        .map((data) => String(data.uid));
      const lockRefs = [
        doc(db, 'activeSessionLocks', 'asisten-01'),
        ...uids.map((uid) => doc(db, 'activeSessionLocks', uid)),
      ];

      let hasil: 'ULANG' | 'DITOLAK' | 'DIBUKA';
      try {
        hasil = await runTransaction(db, async (tx) => {
          const [guard, sesi, ...locks] = await Promise.all([
            tx.get(guardRef),
            tx.get(sesiRef),
            ...lockRefs.map((ref) => tx.get(ref)),
          ]);
          if (tungguBukaSekali) {
            tungguBukaSekali = false;
            await tungguGerbang();
          }
          if (Number(guard.data()?.revision ?? 0) !== revisiDiharapkan) return 'ULANG';
          if ((guard.data()?.activeSesiId ?? null) !== null) return 'DITOLAK';
          if (!sesi.exists() || locks.some((lock) => lock.exists())) return 'DITOLAK';

          tx.update(sesiRef, { statusSesi: 'DIBUKA' });
          tx.set(guardRef, {
            kelasId: ID_KELAS,
            revision: revisiDiharapkan + 1,
            activeSesiId: ID_SESI,
          });
          lockRefs.forEach((ref, index) => tx.set(ref, {
            uid: index === 0 ? 'asisten-01' : uids[index - 1],
            peran: index === 0 ? 'ASISTEN' : 'PRAKTIKAN',
            sesiId: ID_SESI,
            kelasId: ID_KELAS,
          }));
          return 'DIBUKA';
        });
      } catch (error) {
        const guardTerbaru = await getDoc(guardRef);
        if (Number(guardTerbaru.data()?.revision ?? 0) !== revisiDiharapkan) {
          if ((guardTerbaru.data()?.activeSesiId ?? null) !== null) return 'DITOLAK';
          continue;
        }
        throw error;
      }
      if (hasil === 'ULANG') continue;
      return hasil;
    }
    return 'ULANG_TERBATAS';
  };

  let tungguTambahSekali = true;
  const tambahAnggota = async () => {
    for (let percobaan = 0; percobaan < 4; percobaan += 1) {
      const guardSebelum = await getDoc(guardRef);
      const revisiDiharapkan = Number(guardSebelum.data()?.revision ?? 0);
      try {
        const hasil = await runTransaction(db, async (tx) => {
          const anggotaRef = doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-02`);
          const [guard, anggota, lock] = await Promise.all([
            tx.get(guardRef),
            tx.get(anggotaRef),
            tx.get(doc(db, 'activeSessionLocks', 'praktikan-02')),
          ]);
          if (tungguTambahSekali) {
            tungguTambahSekali = false;
            await tungguGerbang();
          }
          if (Number(guard.data()?.revision ?? 0) !== revisiDiharapkan) return 'ULANG';
          const activeSesiId = guard.data()?.activeSesiId ?? null;
          if (activeSesiId !== null || lock.exists()) return 'DITOLAK';
          if (anggota.exists()) return 'SUDAH_ADA';
          tx.set(anggotaRef, {
            kelasId: ID_KELAS,
            uid: 'praktikan-02',
            nama: 'Praktikan Dua',
            nim: '24060124120024',
            status: 'AKTIF',
          });
          tx.set(guardRef, { kelasId: ID_KELAS, revision: revisiDiharapkan + 1, activeSesiId: null });
          return 'DITAMBAH';
        });
        if (hasil === 'ULANG') continue;
        return hasil;
      } catch (error) {
        const guardTerbaru = await getDoc(guardRef);
        if (Number(guardTerbaru.data()?.revision ?? 0) !== revisiDiharapkan) {
          if ((guardTerbaru.data()?.activeSesiId ?? null) !== null) return 'DITOLAK';
          continue;
        }
        throw error;
      }
    }
    return 'ULANG_TERBATAS';
  };

  const [hasilBuka, hasilTambah] = await Promise.all([bukaSesi(), tambahAnggota()]);
  assert.equal(hasilBuka, 'DIBUKA');
  assert.ok(hasilTambah === 'DITOLAK' || hasilTambah === 'DITAMBAH');
  const sesi = await getDoc(doc(db, 'sesi', ID_SESI));
  assert.equal(sesi.data()?.statusSesi, 'DIBUKA');
  if (hasilTambah === 'DITAMBAH') {
    const lock = await getDoc(doc(db, 'activeSessionLocks', 'praktikan-02'));
    assert.ok(lock.exists());
  }
});

test('B02-11: get/list lock lintas kelas dibatasi pada kebutuhan deteksi konflik dan sesi milik sendiri', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'activeSessionLocks', 'praktikan-01'), {
      uid: 'praktikan-01', peran: 'PRAKTIKAN', sesiId: ID_SESI, kelasId: ID_KELAS,
    });
    await setDoc(doc(db, 'kelas', 'kelas-02'), {
      namaPraktikum: 'Kelas Dua', asistenUid: 'asisten-02', gracePeriodMenit: 15,
      nominalDenda: 0, diarsipkan: false, dibuatPada: new Date(),
    });
    await setDoc(doc(db, 'sesi', 'sesi-02'), {
      kelasId: 'kelas-02', judul: 'Sesi Dua', lokasi: 'Lab B',
      waktuMulai: new Date('2026-11-18T08:00:00Z'), waktuSelesai: new Date('2026-11-18T10:00:00Z'),
      statusSesi: 'DIBUKA', diarsipkan: false,
    });
    await setDoc(doc(db, 'activeSessionLocks', 'asisten-02'), {
      uid: 'asisten-02', peran: 'ASISTEN', sesiId: 'sesi-02', kelasId: 'kelas-02',
    });
    await setDoc(doc(db, 'activeSessionLocks', 'praktikan-02'), {
      uid: 'praktikan-02', peran: 'PRAKTIKAN', sesiId: 'sesi-02', kelasId: 'kelas-02',
    });
  });

  const db = dbSebagai('asisten-01');
  await assertSucceeds(getDoc(doc(db, 'activeSessionLocks', 'praktikan-02')));
  await assertFails(getDoc(doc(db, 'activeSessionLocks', 'asisten-02')));
  await assertFails(getDoc(doc(db, 'activeSessionLocks', 'aslab-01')));
  const ownSessionLocks = await assertSucceeds(getDocs(query(
    collection(db, 'activeSessionLocks'),
    where('sesiId', '==', ID_SESI),
  )));
  assert.deepEqual(ownSessionLocks.docs.map((snap) => snap.id), ['praktikan-01']);
  await assertFails(getDocs(collection(db, 'activeSessionLocks')));
});

test('FIX-04 capacity: batas roster lock pembukaan sesi diukur pada beberapa ukuran', async () => {
  const sizes = [1, 2, 3, 4, 5, 6, 7, 8, 10, 12, 16, 20];
  const results: Array<{ roster: number; allowed: boolean; error?: string }> = [];

  for (const rosterSize of sizes) {
    await testEnv.clearFirestore();
    await testEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, 'pengguna', 'asisten-01'), profil(
        'Asisten Satu', '240601000001', 'ASISTEN', 'ASST0001',
      ));
      await setDoc(doc(db, 'kelas', ID_KELAS), {
        namaPraktikum: 'Praktikum Uji Kapasitas', asistenUid: 'asisten-01',
        gracePeriodMenit: 15, nominalDenda: 0, diarsipkan: false, dibuatPada: new Date(),
      });
      await setDoc(doc(db, 'sesi', ID_SESI), {
        kelasId: ID_KELAS, judul: 'Sesi Uji Kapasitas', lokasi: 'Lab Uji',
        waktuMulai: new Date('2026-11-18T08:00:00Z'),
        waktuSelesai: new Date('2026-11-18T10:00:00Z'),
        statusSesi: 'BELUM_DIBUKA', diarsipkan: false,
      });
      const writes = Array.from({ length: rosterSize }, (_, index) => {
        const uid = `praktikan-${index + 1}`;
        const number = String(index + 1).padStart(3, '0');
        return Promise.all([
          setDoc(doc(db, 'pengguna', uid), profil(
            `Praktikan ${number}`, `240601${number}`, 'PRAKTIKAN', `PRKT${number}`,
          )),
          setDoc(doc(db, 'keanggotaan', `${ID_KELAS}_${uid}`), {
            kelasId: ID_KELAS, uid, nama: `Praktikan ${number}`,
            nim: `240601${number}`, status: 'AKTIF',
          }),
        ]);
      });
      await Promise.all(writes);
    });

    const db = dbSebagai('asisten-01');
    const sesiRef = doc(db, 'sesi', ID_SESI);
    const kelasRef = doc(db, 'kelas', ID_KELAS);
    const guardRef = doc(db, 'sessionMembershipGuards', ID_KELAS);
    const lockRefs = [
      { ref: doc(db, 'activeSessionLocks', 'asisten-01'), uid: 'asisten-01', peran: 'ASISTEN' },
      ...Array.from({ length: rosterSize }, (_, index) => {
        const uid = `praktikan-${index + 1}`;
        return { ref: doc(db, 'activeSessionLocks', uid), uid, peran: 'PRAKTIKAN' };
      }),
    ];
    const notificationEventId = `OPEN${String(rosterSize).padStart(16, '0')}`;
    try {
      await runTransaction(db, async (tx) => {
        const [sesi, kelas, guard, ...locks] = await Promise.all([
          tx.get(sesiRef),
          tx.get(kelasRef),
          tx.get(guardRef),
          ...lockRefs.map(({ ref }) => tx.get(ref)),
        ]);
        assert.ok(sesi.exists());
        assert.ok(kelas.exists());
        assert.equal(guard.exists(), false);
        assert.ok(locks.every((lock) => !lock.exists()));
        tx.update(sesiRef, {
          statusSesi: 'DIBUKA',
          notificationEventId,
        });
        tx.set(guardRef, {
          kelasId: ID_KELAS, revision: 1, activeSesiId: ID_SESI,
        });
        lockRefs.forEach(({ ref, uid, peran }) => tx.set(ref, {
          uid, peran, sesiId: ID_SESI, kelasId: ID_KELAS,
        }));
        tx.set(doc(db, 'notificationIntents', notificationEventId), {
          entityId: ID_SESI,
          type: 'SESI_DIBUKA',
          createdAt: serverTimestamp(),
          nextAttemptAt: serverTimestamp(),
        });
      });
      results.push({ roster: rosterSize, allowed: true });
    } catch (error) {
      const pesan = error instanceof Error ? error.message : String(error);
      results.push({
        roster: rosterSize,
        allowed: false,
        error: pesan.slice(0, 240),
      });
    }
  }

  console.log(`FIX-04 roster capacity: ${results.map((result) =>
    `${result.roster}:${result.allowed ? 'pass' : `fail (${result.error})`}`,
  ).join(' | ')}`);
  assert.equal(results[0]?.allowed, true, 'sesi harus dapat dibuka dengan satu praktikan aktif');
  assert.ok(results.some((result) => !result.allowed), 'ukuran uji harus mencapai batas Rules');
});

test('B02-07: hanya aslab yang dapat menghapus kelas; asisten, praktikan, dan hapus keanggotaan ditolak', async () => {
  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');
  const dbPraktikan = dbSebagai('praktikan-01');

  await assertFails(deleteDoc(doc(dbAsisten, 'kelas', ID_KELAS)));
  await assertFails(deleteDoc(doc(dbPraktikan, 'kelas', ID_KELAS)));
  await assertFails(
    deleteDoc(doc(dbAslab, 'keanggotaan', `${ID_KELAS}_praktikan-01`)),
  );
  await assertFails(
    deleteDoc(doc(dbAsisten, 'keanggotaan', `${ID_KELAS}_praktikan-01`)),
  );

  await assertSucceeds(deleteDoc(doc(dbAslab, 'kelas', ID_KELAS)));
});

test('B02-08: arsip kelas satu arah dan memblokir penambahan/perubahan peserta baru', async () => {
  const db = dbSebagai('asisten-01');
  const kelasRef = doc(db, 'kelas', ID_KELAS);

  await assertSucceeds(updateDoc(kelasRef, { diarsipkan: true }));
  await assertFails(updateDoc(kelasRef, { diarsipkan: false }));

  await assertFails(
    setDoc(doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-02`), {
      kelasId: ID_KELAS,
      uid: 'praktikan-02',
      nama: 'Praktikan Dua',
      nim: '24060124120024',
      status: 'AKTIF',
    }),
  );
});

test('B02-09: Aslab dapat memulihkan kelas arsip, Asisten tidak dapat', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'kelas', ID_KELAS), {
      diarsipkan: true,
    });
  });

  await assertFails(
    updateDoc(doc(dbSebagai('asisten-01'), 'kelas', ID_KELAS), {
      diarsipkan: false,
    }),
  );
  await assertSucceeds(
    updateDoc(doc(dbSebagai('aslab-01'), 'kelas', ID_KELAS), {
      diarsipkan: false,
    }),
  );
});

// ==========================================
// B03 — SESI, QR RAHASIA, TRANSISI STATUS, ARSIP
// ==========================================

test('B03-00: Aslab dapat membaca sesi untuk audit tetapi tidak dapat mengubahnya', async () => {
  await siapkanSesiDenganQr();
  const db = dbSebagai('aslab-01');

  await assertSucceeds(getDoc(doc(db, 'sesi', ID_SESI)));
  await assertFails(
    updateDoc(doc(db, 'sesi', ID_SESI), {
      statusSesi: 'DIBUKA',
    }),
  );
});

test('B03-01: asisten pemilik dapat membuat sesi dan rahasia/qr secara atomik dalam satu batch', async () => {
  const db = dbSebagai('asisten-01');
  const batch = writeBatch(db);

  batch.set(doc(db, 'sesi', 'sesi-baru'), {
    kelasId: ID_KELAS,
    judul: 'Pertemuan 2: Auth',
    lokasi: 'Lab B',
    waktuMulai: new Date('2026-11-19T08:00:00Z'),
    waktuSelesai: null,
    statusSesi: 'BELUM_DIBUKA',
    diarsipkan: false,
  });

  batch.set(doc(db, 'sesi', 'sesi-baru', 'rahasia', 'qr'), {
    kodeQr: KODE_QR_VALID,
  });

  await assertSucceeds(batch.commit());
});

test('B03-02: membuat sesi tanpa dokumen rahasia/qr atau format QR tidak valid ditolak', async () => {
  const db = dbSebagai('asisten-01');

  await assertFails(
    setDoc(doc(db, 'sesi', 'sesi-tanpa-qr'), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan Tanpa QR',
      lokasi: 'Lab B',
      waktuMulai: new Date('2026-11-19T08:00:00Z'),
      waktuSelesai: null,
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    }),
  );

  const batch = writeBatch(db);
  batch.set(doc(db, 'sesi', 'sesi-qr-lemah'), {
    kelasId: ID_KELAS,
    judul: 'Pertemuan QR Lemah',
    lokasi: 'Lab B',
    waktuMulai: new Date('2026-11-19T08:00:00Z'),
    waktuSelesai: null,
    statusSesi: 'BELUM_DIBUKA',
    diarsipkan: false,
  });
  batch.set(doc(db, 'sesi', 'sesi-qr-lemah', 'rahasia', 'qr'), {
    kodeQr: 'QR-PENDEK-123',
  });

  await assertFails(batch.commit());
});

test('B03-03: hanya asisten pemilik yang dapat get rahasia/qr; praktikan, asisten lain, dan list ditolak', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });

  const dbPemilik = dbSebagai('asisten-01');
  const dbAsistenLain = dbSebagai('asisten-02');
  const dbPraktikan = dbSebagai('praktikan-01');

  await assertSucceeds(
    getDoc(doc(dbPemilik, 'sesi', ID_SESI, 'rahasia', 'qr')),
  );

  await assertFails(
    getDocs(collection(dbPemilik, 'sesi', ID_SESI, 'rahasia')),
  );

  await assertFails(
    getDoc(doc(dbAsistenLain, 'sesi', ID_SESI, 'rahasia', 'qr')),
  );
  await assertFails(
    getDoc(doc(dbPraktikan, 'sesi', ID_SESI, 'rahasia', 'qr')),
  );

  await assertFails(
    updateDoc(doc(dbPemilik, 'sesi', ID_SESI, 'rahasia', 'qr'), {
      kodeQr: 'fedcba9876543210fedcba9876543210',
    }),
  );
});

test('B03-04: transisi status sesi hanya BELUM_DIBUKA -> DIBUKA -> DITUTUP', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'BELUM_DIBUKA' });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'keanggotaan', `${ID_KELAS}_praktikan-02`), {
      kelasId: ID_KELAS,
      uid: 'praktikan-02',
      nama: 'Praktikan Dua',
      nim: '24060124120024',
      status: 'AKTIF',
    });
  });

  const db = dbSebagai('asisten-01');
  const sesiRef = doc(db, 'sesi', ID_SESI);

  await assertFails(updateDoc(sesiRef, { statusSesi: 'DITUTUP' }));
  await assertFails(updateDoc(sesiRef, { statusSesi: 'DIBUKA' }));
  const buka = writeBatch(db);
  buka.update(sesiRef, { statusSesi: 'DIBUKA' });
  buka.set(doc(db, 'activeSessionLocks', 'asisten-01'), {
    uid: 'asisten-01',
    peran: 'ASISTEN',
    sesiId: ID_SESI,
    kelasId: ID_KELAS,
  });
  buka.set(doc(db, 'activeSessionLocks', 'praktikan-01'), {
    uid: 'praktikan-01',
    peran: 'PRAKTIKAN',
    sesiId: ID_SESI,
    kelasId: ID_KELAS,
  });
  buka.set(doc(db, 'activeSessionLocks', 'praktikan-02'), {
    uid: 'praktikan-02',
    peran: 'PRAKTIKAN',
    sesiId: ID_SESI,
    kelasId: ID_KELAS,
  });
  buka.set(doc(db, 'sessionMembershipGuards', ID_KELAS), {
    kelasId: ID_KELAS,
    revision: 1,
    activeSesiId: ID_SESI,
  });
  await assertSucceeds(buka.commit());
  for (const uid of ['asisten-01', 'praktikan-01', 'praktikan-02']) {
    const lock = await assertSucceeds(getDoc(doc(db, 'activeSessionLocks', uid)));
    assert.equal(lock.data()?.sesiId, ID_SESI);
  }
  await assertFails(updateDoc(sesiRef, { statusSesi: 'BELUM_DIBUKA' }));
  const tutup = writeBatch(db);
  tutup.update(sesiRef, { statusSesi: 'DITUTUP' });
  tutup.delete(doc(db, 'activeSessionLocks', 'asisten-01'));
  tutup.delete(doc(db, 'activeSessionLocks', 'praktikan-01'));
  tutup.delete(doc(db, 'activeSessionLocks', 'praktikan-02'));
  tutup.update(doc(db, 'sessionMembershipGuards', ID_KELAS), {
    revision: 2,
    activeSesiId: null,
  });
  await assertSucceeds(tutup.commit());
  for (const uid of ['asisten-01', 'praktikan-01', 'praktikan-02']) {
    const lock = await assertSucceeds(getDoc(doc(db, 'activeSessionLocks', uid)));
    assert.equal(lock.exists(), false);
  }
  await assertFails(updateDoc(sesiRef, { statusSesi: 'DIBUKA' }));
});

test('B03-05: edit jadwal sesi dipisah dari perubahan status dan menolak waktuSelesai <= waktuMulai', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'BELUM_DIBUKA' });

  const db = dbSebagai('asisten-01');
  const sesiRef = doc(db, 'sesi', ID_SESI);
  const mulai = new Date('2026-11-20T09:00:00Z');
  const selesaiValid = new Date('2026-11-20T11:00:00Z');
  const selesaiTidakValid = new Date('2026-11-20T08:30:00Z');

  await assertSucceeds(
    updateDoc(sesiRef, {
      judul: 'Pertemuan 1 (Revisi)',
      labId: 'lab-c',
      lokasi: 'Lab C',
      waktuMulai: mulai,
      waktuSelesai: selesaiValid,
    }),
  );

  await assertFails(
    updateDoc(sesiRef, {
      labId: '   ',
      lokasi: 'Lab C',
    }),
  );

  await assertFails(
    updateDoc(sesiRef, {
      waktuMulai: mulai,
      waktuSelesai: selesaiTidakValid,
    }),
  );

  await assertFails(
    updateDoc(sesiRef, {
      judul: 'Ubah Bareng Status',
      statusSesi: 'DIBUKA',
    }),
  );
});

test('B03-06: arsip sesi ditolak saat masih DIBUKA dan berhasil setelah DITUTUP', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });

  const db = dbSebagai('asisten-01');
  const sesiRef = doc(db, 'sesi', ID_SESI);

  await assertFails(updateDoc(sesiRef, { diarsipkan: true }));
  const tutup = writeBatch(db);
  tutup.update(sesiRef, { statusSesi: 'DITUTUP' });
  tutup.set(doc(db, 'sessionMembershipGuards', ID_KELAS), {
    kelasId: ID_KELAS,
    revision: 1,
    activeSesiId: null,
  });
  await assertSucceeds(tutup.commit());
  await assertSucceeds(updateDoc(sesiRef, { diarsipkan: true }));
  await assertFails(deleteDoc(sesiRef));
});

test('B03-07: kelas yang diarsipkan memblokir pembuatan sesi baru dan pembukaan sesi lama', async () => {
  await siapkanSesiDenganQr({
    statusSesi: 'BELUM_DIBUKA',
    kelasDiarsipkan: true,
  });

  const db = dbSebagai('asisten-01');

  await assertFails(
    updateDoc(doc(db, 'sesi', ID_SESI), { statusSesi: 'DIBUKA' }),
  );

  const batch = writeBatch(db);
  batch.set(doc(db, 'sesi', 'sesi-di-kelas-arsip'), {
    kelasId: ID_KELAS,
    judul: 'Sesi Baru',
    lokasi: 'Lab A',
    waktuMulai: new Date('2026-11-21T08:00:00Z'),
    waktuSelesai: null,
    statusSesi: 'BELUM_DIBUKA',
    diarsipkan: false,
  });
  batch.set(doc(db, 'sesi', 'sesi-di-kelas-arsip', 'rahasia', 'qr'), {
    kodeQr: KODE_QR_VALID,
  });

  await assertFails(batch.commit());
});

test('B03-08: akses baca sesi oleh praktikan (anggota aktif vs nonanggota vs riwayat arsip)', async () => {
  await siapkanSesiDenganQr({
    statusSesi: 'DITUTUP',
    sesiDiarsipkan: true,
  });

  const dbAnggota = dbSebagai('praktikan-01');
  const dbNonAnggota = dbSebagai('praktikan-02');

  await assertFails(getDoc(doc(dbNonAnggota, 'sesi', ID_SESI)));
  await assertFails(getDoc(doc(dbAnggota, 'sesi', ID_SESI)));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await updateDoc(doc(adminDb, 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      status: 'NONAKTIF',
    });
    await setDoc(doc(adminDb, 'presensi', `${ID_SESI}_praktikan-01`), {
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: new Date(),
      kodeQr: KODE_QR_VALID,
    });
  });

  await assertSucceeds(getDoc(doc(dbAnggota, 'sesi', ID_SESI)));

  await assertFails(
    getDocs(query(collection(dbAnggota, 'sesi'), where('kelasId', '==', ID_KELAS))),
  );
});

// ==========================================
// B08 — REKAP REALTIME & AKSES RIWAYAT NONAKTIF
// ==========================================

test('B08-01: asisten pemilik dapat membaca anggota (AKTIF & NONAKTIF), presensi, dan izin untuk rekap kelas sendiri', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DITUTUP' });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();

    // Praktikan-01 berstatus NONAKTIF tapi punya presensi
    await updateDoc(doc(adminDb, 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      status: 'NONAKTIF',
    });
    await setDoc(doc(adminDb, 'presensi', `${ID_SESI}_praktikan-01`), {
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: new Date('2026-11-18T08:05:00Z'),
      kodeQr: KODE_QR_VALID,
    });

    // Praktikan-02 berstatus AKTIF dan punya izin DISETUJUI
    await setDoc(doc(adminDb, 'keanggotaan', `${ID_KELAS}_praktikan-02`), {
      kelasId: ID_KELAS,
      uid: 'praktikan-02',
      nama: 'Praktikan Dua',
      nim: '24060124120024',
      status: 'AKTIF',
    });
    await setDoc(doc(adminDb, 'izin', `${ID_SESI}_praktikan-02`), {
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-02',
      alasan: 'Sakit dengan surat dokter',
      statusIzin: 'DISETUJUI',
      diperiksaOleh: 'asisten-01',
      waktuPeriksa: new Date('2026-11-18T07:50:00Z'),
      kategoriAi: 'KESEHATAN',
      statusAi: 'SUKSES',
      modelAi: 'gemini-2.5-flash',
      waktuAi: new Date('2026-11-18T07:45:00Z'),
      dibuatPada: new Date('2026-11-18T07:40:00Z'),
    });
  });

  const dbAsisten = dbSebagai('asisten-01');

  // Query anggota termasuk NONAKTIF berhasil
  const snapAnggota = await assertSucceeds(
    getDocs(query(collection(dbAsisten, 'keanggotaan'), where('kelasId', '==', ID_KELAS))),
  );
  assert.equal(snapAnggota.size, 2);

  // Query presensi kelas/sesi berhasil
  const snapPresensi = await assertSucceeds(
    getDocs(
      query(
        collection(dbAsisten, 'presensi'),
        where('kelasId', '==', ID_KELAS),
        where('sesiId', '==', ID_SESI),
      ),
    ),
  );
  assert.equal(snapPresensi.size, 1);

  // Query izin kelas/sesi berhasil
  const snapIzin = await assertSucceeds(
    getDocs(
      query(
        collection(dbAsisten, 'izin'),
        where('kelasId', '==', ID_KELAS),
        where('sesiId', '==', ID_SESI),
      ),
    ),
  );
  assert.equal(snapIzin.size, 1);
});

test('B08-02: rekap wajib memakai snapshot keanggotaan; list seluruh koleksi pengguna ditolak', async () => {
  const dbAsisten = dbSebagai('asisten-01');

  await assertFails(getDocs(collection(dbAsisten, 'pengguna')));
  await assertFails(getDoc(doc(dbAsisten, 'pengguna', 'praktikan-01')));
});

test('B08-03: asisten kelas lain tidak dapat membaca rekap anggota, presensi, maupun izin kelas ini', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DITUTUP' });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'presensi', `${ID_SESI}_praktikan-01`), {
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: new Date(),
      kodeQr: KODE_QR_VALID,
    });
  });

  const dbAsistenLain = dbSebagai('asisten-02');

  await assertFails(
    getDocs(query(collection(dbAsistenLain, 'keanggotaan'), where('kelasId', '==', ID_KELAS))),
  );
  await assertFails(
    getDocs(query(collection(dbAsistenLain, 'presensi'), where('sesiId', '==', ID_SESI))),
  );
  await assertFails(
    getDocs(query(collection(dbAsistenLain, 'izin'), where('sesiId', '==', ID_SESI))),
  );
});

test('B08-04: peserta NONAKTIF tetap dapat membaca riwayat presensi/izin pribadi dan detail sesi serta kelasnya', async () => {
  await siapkanSesiDenganQr({
    statusSesi: 'DITUTUP',
    sesiDiarsipkan: true,
  });

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await updateDoc(doc(adminDb, 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      status: 'NONAKTIF',
    });
    await setDoc(doc(adminDb, 'presensi', `${ID_SESI}_praktikan-01`), {
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: new Date(),
      kodeQr: KODE_QR_VALID,
    });
  });

  const dbPraktikan = dbSebagai('praktikan-01');

  // Riwayat presensi pribadi tetap terbaca
  const snapPresensi = await assertSucceeds(
    getDocs(query(collection(dbPraktikan, 'presensi'), where('uid', '==', 'praktikan-01'))),
  );
  assert.equal(snapPresensi.size, 1);

  // Detail sesi & informasi kelas tetap terbaca lewat ID
  await assertSucceeds(getDoc(doc(dbPraktikan, 'sesi', ID_SESI)));
  await assertSucceeds(getDoc(doc(dbPraktikan, 'kelas', ID_KELAS)));

  // Namun list jadwal aktif keanggotaan tidak mengembalikan keanggotaan NONAKTIF
  await assertFails(
    getDocs(query(collection(dbPraktikan, 'keanggotaan'), where('uid', '==', 'praktikan-01'))),
  );
});

// ==========================================
// #51 — PEMBARUAN JADWAL SESI & AFFECTED KEYS
// ==========================================

test('#51-01: update jadwal sesi tanpa perubahan nilai (no-op update) ditolak oleh Rules karena affectedKeys kosong', async () => {
  const mulai = new Date('2026-11-20T09:00:00Z');
  const selesai = new Date('2026-11-20T11:00:00Z');

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'sesi', ID_SESI), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 1: Firestore',
      lokasi: 'Lab Komputer A',
      waktuMulai: mulai,
      waktuSelesai: selesai,
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });
  });

  const db = dbSebagai('asisten-01');

  // Mengirim nilai yang identik dengan dokumen eksisting menghasilkan affectedKeys kosong -> ditolak Rules
  // (Service/form aplikasi wajib mendeteksi no-op sebelum memanggil updateDoc)
  await assertFails(
    updateDoc(doc(db, 'sesi', ID_SESI), {
      judul: 'Pertemuan 1: Firestore',
      lokasi: 'Lab Komputer A',
      waktuMulai: mulai,
      waktuSelesai: selesai,
    }),
  );
});

test('#51-02: update jadwal sesi berhasil jika minimal satu field berubah meskipun field jadwal lain dikirim sama', async () => {
  const mulai = new Date('2026-11-20T09:00:00Z');
  const selesai = new Date('2026-11-20T11:00:00Z');

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await setDoc(doc(adminDb, 'sesi', ID_SESI), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 1: Firestore',
      lokasi: 'Lab Komputer A',
      waktuMulai: mulai,
      waktuSelesai: selesai,
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });
  });

  const db = dbSebagai('asisten-01');

  // Hanya lokasi yang berubah, field jadwal lainnya tetap dikirim dari form -> berhasil
  await assertSucceeds(
    updateDoc(doc(db, 'sesi', ID_SESI), {
      judul: 'Pertemuan 1: Firestore',
      lokasi: 'Lab Komputer B',
      waktuMulai: mulai,
      waktuSelesai: selesai,
    }),
  );
});

// ==========================================
// #40 — DETAIL KELAS ARSIP & PEMBATASAN LISTENER PRAKTIKAN
// ==========================================

test('#40-01: asisten pemilik dapat membaca detail dan daftar kelas yang sudah diarsipkan', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'kelas', ID_KELAS), {
      diarsipkan: true,
    });
  });

  const dbAsisten = dbSebagai('asisten-01');

  // Detail kelas arsip (kelas/[id].tsx) tetap bisa dibaca pemilik
  await assertSucceeds(getDoc(doc(dbAsisten, 'kelas', ID_KELAS)));

  // List semua kelas milik asisten (tanpa filter diarsipkan == false) tetap diizinkan
  await assertSucceeds(
    getDocs(
      query(
        collection(dbAsisten, 'kelas'),
        where('asistenUid', '==', 'asisten-01'),
      ),
    ),
  );
});

test('#40-02: listener keanggotaan praktikan hanya diizinkan jika dibatasi pada status AKTIF', async () => {
  const dbPraktikan = dbSebagai('praktikan-01');

  // Query dengan filter uid dan status == AKTIF (sesuai useJadwalPraktikan) berhasil
  await assertSucceeds(
    getDocs(
      query(
        collection(dbPraktikan, 'keanggotaan'),
        where('uid', '==', 'praktikan-01'),
        where('status', '==', 'AKTIF'),
      ),
    ),
  );

  // Query tanpa filter status == AKTIF ditolak oleh Rules
  await assertFails(
    getDocs(
      query(
        collection(dbPraktikan, 'keanggotaan'),
        where('uid', '==', 'praktikan-01'),
      ),
    ),
  );
});

test('#40-03: listener jadwal sesi praktikan berhenti/ditolak ketika kelas diarsipkan atau keanggotaan menjadi NONAKTIF', async () => {
  await siapkanSesiDenganQr({
    statusSesi: 'DIBUKA',
    sesiDiarsipkan: false,
    kelasDiarsipkan: false,
  });

  const dbPraktikan = dbSebagai('praktikan-01');
  const queryJadwalAktif = query(
    collection(dbPraktikan, 'sesi'),
    where('kelasId', '==', ID_KELAS),
    where('diarsipkan', '==', false),
  );

  // 1. Saat kelas aktif dan keanggotaan AKTIF -> listener jadwal berhasil
  await assertSucceeds(getDocs(queryJadwalAktif));

  // 2. Saat kelas diarsipkan -> listener jadwal praktikan pada kelas tersebut ditolak
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'kelas', ID_KELAS), {
      diarsipkan: true,
    });
  });
  await assertFails(getDocs(queryJadwalAktif));

  // 3. Kembalikan kelas aktif tetapi ubah keanggotaan praktikan menjadi NONAKTIF -> listener jadwal tetap ditolak
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();
    await updateDoc(doc(adminDb, 'kelas', ID_KELAS), {
      diarsipkan: false,
    });
    await updateDoc(doc(adminDb, 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      status: 'NONAKTIF',
    });
  });
  await assertFails(getDocs(queryJadwalAktif));
});

// ==========================================
// #40-LANJUTAN — QUERY SESI ARSIP ASISTEN & DETAIL SESI
// ==========================================

test('#40-04: asisten pemilik dapat me-list seluruh sesi kelas (termasuk yang diarsipkan) tanpa filter diarsipkan', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const adminDb = context.firestore();

    // Sesi 1: aktif
    await setDoc(doc(adminDb, 'sesi', 'sesi-aktif'), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 1: Aktif',
      lokasi: 'Lab A',
      waktuMulai: new Date('2026-11-18T08:00:00Z'),
      waktuSelesai: null,
      statusSesi: 'DITUTUP',
      diarsipkan: false,
    });

    // Sesi 2: diarsipkan
    await setDoc(doc(adminDb, 'sesi', 'sesi-arsip'), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 2: Arsip',
      lokasi: 'Lab A',
      waktuMulai: new Date('2026-11-19T08:00:00Z'),
      waktuSelesai: null,
      statusSesi: 'DITUTUP',
      diarsipkan: true,
    });
  });

  const dbAsisten = dbSebagai('asisten-01');
  const dbAsistenLain = dbSebagai('asisten-02');
  const dbPraktikan = dbSebagai('praktikan-01');

  // Sesuai query listenSesiKelas(..., sertakanArsip = true)
  const snapAsisten = await assertSucceeds(
    getDocs(query(collection(dbAsisten, 'sesi'), where('kelasId', '==', ID_KELAS))),
  );
  assert.equal(snapAsisten.size, 2);

  // Asisten lain dan praktikan tetap ditolak jika query sesi tanpa filter diarsipkan == false
  await assertFails(
    getDocs(query(collection(dbAsistenLain, 'sesi'), where('kelasId', '==', ID_KELAS))),
  );
  await assertFails(
    getDocs(query(collection(dbPraktikan, 'sesi'), where('kelasId', '==', ID_KELAS))),
  );
});

test('#40-05: listener detail sesi (listenSesiById) dan kelas induk untuk asisten pemilik maupun praktikan', async () => {
  await siapkanSesiDenganQr({
    statusSesi: 'DIBUKA',
    sesiDiarsipkan: false,
    kelasDiarsipkan: false,
  });

  const dbAsisten = dbSebagai('asisten-01');
  const dbPraktikanAktif = dbSebagai('praktikan-01');
  const dbPraktikanNonAnggota = dbSebagai('praktikan-02');

  // Asisten pemilik & praktikan anggota aktif dapat get dokumen sesi + kelas induknya
  await assertSucceeds(getDoc(doc(dbAsisten, 'sesi', ID_SESI)));
  await assertSucceeds(getDoc(doc(dbAsisten, 'kelas', ID_KELAS)));

  await assertSucceeds(getDoc(doc(dbPraktikanAktif, 'sesi', ID_SESI)));
  await assertSucceeds(getDoc(doc(dbPraktikanAktif, 'kelas', ID_KELAS)));

  // Praktikan non-anggota ditolak membaca detail sesi
  await assertFails(getDoc(doc(dbPraktikanNonAnggota, 'sesi', ID_SESI)));
});