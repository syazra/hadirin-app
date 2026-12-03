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

test('B02-04: Asisten tidak dapat menambah praktikan walau pemilik kelas dan snapshot valid', async () => {
  const db = dbSebagai('asisten-01');

  await assertFails(tambahAnggotaDenganGuard(
    db,
    ID_KELAS,
    'praktikan-02',
    'Praktikan Dua',
    '24060124120024',
  ));
});

test('B02-05: hanya Aslab yang dapat menambah keanggotaan praktikan; Asisten lain dan Praktikan ditolak', async () => {
  const payload = {
    kelasId: ID_KELAS,
    uid: 'praktikan-02',
    nama: 'Praktikan Dua',
    nim: '24060124120024',
    status: 'AKTIF',
  };
  await assertFails(setDoc(doc(dbSebagai('asisten-02'), 'keanggotaan', `${ID_KELAS}_praktikan-02`), payload));
  await assertFails(setDoc(doc(dbSebagai('praktikan-01'), 'keanggotaan', `${ID_KELAS}_praktikan-02`), payload));
  await assertSucceeds(setDoc(doc(dbSebagai('aslab-01'), 'keanggotaan', `${ID_KELAS}_praktikan-02`), payload));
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

test('B02-06: Asisten tidak dapat mengubah status keanggotaan; hanya Aslab yang dapat mengubah status', async () => {
  const db = dbSebagai('asisten-01');
  const anggotaRef = doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-01`);

  await assertFails(ubahStatusAnggotaDenganGuard(db, ID_KELAS, 'praktikan-01', 'NONAKTIF'));
  await assertFails(ubahStatusAnggotaDenganGuard(db, ID_KELAS, 'praktikan-01', 'AKTIF'));

  await assertFails(
    updateDoc(anggotaRef, { status: 'NONAKTIF', nama: 'Diubah' }),
  );

  await assertSucceeds(
    updateDoc(doc(dbSebagai('aslab-01'), 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      status: 'NONAKTIF',
    }),
  );
  await assertSucceeds(
    updateDoc(doc(dbSebagai('aslab-01'), 'keanggotaan', `${ID_KELAS}_praktikan-01`), {
      status: 'AKTIF',
    }),
  );
});

test('B02-06a: hanya Aslab yang dapat menonaktifkan dan mereaktivasi keanggotaan ASISTEN', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'keanggotaan', `${ID_KELAS}_asisten-02`), {
      kelasId: ID_KELAS,
      uid: 'asisten-02',
      nama: 'Asisten Dua',
      nim: '240601000002',
      peran: 'ASISTEN',
      status: 'NONAKTIF',
    });
  });

  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');
  const dbPraktikan = dbSebagai('praktikan-01');
  const refAnggotaAsisten = `${ID_KELAS}_asisten-02`;

  await assertFails(
    updateDoc(doc(dbAsisten, 'keanggotaan', refAnggotaAsisten), {
      status: 'AKTIF',
    }),
  );
  await assertFails(
    updateDoc(doc(dbPraktikan, 'keanggotaan', refAnggotaAsisten), {
      status: 'AKTIF',
    }),
  );

  await assertFails(
    updateDoc(doc(dbAslab, 'keanggotaan', refAnggotaAsisten), {
      status: 'AKTIF',
      peran: 'PRAKTIKAN',
    }),
  );

  await assertSucceeds(
    updateDoc(doc(dbAslab, 'keanggotaan', refAnggotaAsisten), {
      status: 'AKTIF',
    }),
  );
  
  // Dokumen pengguna target tidak ada di koleksi pengguna -> ditolak bersih tanpa evaluation error
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'keanggotaan', `${ID_KELAS}_pengguna-hilang`), {
      kelasId: ID_KELAS,
      uid: 'pengguna-hilang',
      nama: 'Pengguna Hilang',
      nim: '240601009999',
      peran: 'ASISTEN',
      status: 'NONAKTIF',
    });
  });

  await assertFails(
    updateDoc(doc(dbAslab, 'keanggotaan', `${ID_KELAS}_pengguna-hilang`), {
      status: 'AKTIF',
    }),
  );
});

test('B02-09: tambah dan aktivasi praktikan oleh Asisten ditolak saat sesi kelas aktif; menonaktifkan tidak menghapus lock', async () => {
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
  await assertFails(nonaktifkanBatch.commit());
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const lock = await getDoc(doc(context.firestore(), 'activeSessionLocks', 'praktikan-01'));
    assert.equal(lock.data()?.sesiId, ID_SESI);
  });
});

test('B02-10: Rules menolak penambahan anggota oleh Asisten walau guard kelas menyatakan tidak ada sesi aktif', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'BELUM_DIBUKA' });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'sessionMembershipGuards', ID_KELAS), {
      kelasId: ID_KELAS,
      revision: 1,
      activeSesiId: null,
    });
  });

  const db = dbSebagai('asisten-01');
  await assertFails(tambahAnggotaDenganGuard(
    db,
    ID_KELAS,
    'praktikan-02',
    'Praktikan Dua',
    '24060124120024',
  ));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const dbAdmin = context.firestore();
    const [anggota, guard, sesi] = await Promise.all([
      getDoc(doc(dbAdmin, 'keanggotaan', `${ID_KELAS}_praktikan-02`)),
      getDoc(doc(dbAdmin, 'sessionMembershipGuards', ID_KELAS)),
      getDoc(doc(dbAdmin, 'sesi', ID_SESI)),
    ]);
    assert.equal(anggota.exists(), false);
    assert.equal(guard.data()?.activeSesiId, null);
    assert.equal(sesi.data()?.statusSesi, 'BELUM_DIBUKA');
  });
});

test('B02-11: akses client ke activeSessionLocks dan sessionMembershipGuards ditolak sepenuhnya (server-only)', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });
  await tandaiSesiAktifDenganGuard();

  for (const uid of ['asisten-01', 'aslab-01', 'praktikan-01']) {
    const db = dbSebagai(uid);
    await assertFails(getDoc(doc(db, 'activeSessionLocks', 'praktikan-01')));
    await assertFails(getDocs(query(
      collection(db, 'activeSessionLocks'),
      where('sesiId', '==', ID_SESI),
    )));
    await assertFails(setDoc(doc(db, 'activeSessionLocks', uid), {
      uid, peran: 'ASISTEN', sesiId: ID_SESI, kelasId: ID_KELAS,
    }));
    await assertFails(deleteDoc(doc(db, 'activeSessionLocks', 'praktikan-01')));
    await assertFails(getDoc(doc(db, 'sessionMembershipGuards', ID_KELAS)));
    await assertFails(setDoc(doc(db, 'sessionMembershipGuards', ID_KELAS), {
      kelasId: ID_KELAS, revision: 2, activeSesiId: null,
    }));
  }
});

test('FIX-04 capacity: pembukaan sesi dan pembuatan lock ditolak dari client (dikelola backend)', async () => {
  for (const rosterSize of [1, 7, 20]) {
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
    const batch = writeBatch(db);
    batch.update(doc(db, 'sesi', ID_SESI), { statusSesi: 'DIBUKA' });
    batch.set(doc(db, 'sessionMembershipGuards', ID_KELAS), {
      kelasId: ID_KELAS, revision: 1, activeSesiId: ID_SESI,
    });
    batch.set(doc(db, 'activeSessionLocks', 'asisten-01'), {
      uid: 'asisten-01', peran: 'ASISTEN', sesiId: ID_SESI, kelasId: ID_KELAS,
    });
    for (let i = 1; i <= rosterSize; i += 1) {
      const uid = `praktikan-${i}`;
      batch.set(doc(db, 'activeSessionLocks', uid), {
        uid, peran: 'PRAKTIKAN', sesiId: ID_SESI, kelasId: ID_KELAS,
      });
    }
    await assertFails(batch.commit());
  }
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

test('B02-09a: Aslab dapat memulihkan kelas arsip, Asisten tidak dapat', async () => {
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

test('B03-00: Aslab dapat membaca sesi dan tidak dapat mengubah statusSesi langsung dari client', async () => {
  await siapkanSesiDenganQr();
  const db = dbSebagai('aslab-01');

  await assertSucceeds(getDoc(doc(db, 'sesi', ID_SESI)));
  await assertFails(
    updateDoc(doc(db, 'sesi', ID_SESI), {
      statusSesi: 'DIBUKA',
    }),
  );
});

test('B03-01: hanya aslab yang dapat membuat sesi dan rahasia/qr secara atomik; asisten pemilik dan praktikan ditolak', async () => {
  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');
  const dbPraktikan = dbSebagai('praktikan-01');

  const buatBatch = (db: ReturnType<typeof dbSebagai>, id: string) => {
    const batch = writeBatch(db);
    batch.set(doc(db, 'sesi', id), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 2: Auth',
      lokasi: 'Lab B',
      waktuMulai: new Date('2026-11-19T08:00:00Z'),
      waktuSelesai: new Date('2026-11-19T10:00:00Z'),
      statusSesi: 'BELUM_DIBUKA',
      diarsipkan: false,
    });
    batch.set(doc(db, 'sesi', id, 'rahasia', 'qr'), {
      kodeQr: KODE_QR_VALID,
    });
    return batch;
  };

  await assertFails(buatBatch(dbAsisten, 'sesi-asisten').commit());
  await assertFails(buatBatch(dbPraktikan, 'sesi-praktikan').commit());
  await assertSucceeds(buatBatch(dbAslab, 'sesi-baru').commit());
});

test('B03-02: membuat sesi tanpa dokumen rahasia/qr atau format QR tidak valid ditolak', async () => {
  const db = dbSebagai('aslab-01');

  await assertFails(
    setDoc(doc(db, 'sesi', 'sesi-tanpa-qr'), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan Tanpa QR',
      lokasi: 'Lab B',
      waktuMulai: new Date('2026-11-19T08:00:00Z'),
      waktuSelesai: new Date('2026-11-19T10:00:00Z'),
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
    waktuSelesai: new Date('2026-11-19T10:00:00Z'),
    statusSesi: 'BELUM_DIBUKA',
    diarsipkan: false,
  });
  batch.set(doc(db, 'sesi', 'sesi-qr-lemah', 'rahasia', 'qr'), {
    kodeQr: 'QR-PENDEK-123',
  });

  await assertFails(batch.commit());
});

test('B03-03: hanya asisten pemilik yang dapat get rahasia/qr; aslab, praktikan, asisten lain, dan list ditolak', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });

  const dbPemilik = dbSebagai('asisten-01');
  const dbAslab = dbSebagai('aslab-01');
  const dbAsistenLain = dbSebagai('asisten-02');
  const dbPraktikan = dbSebagai('praktikan-01');

  await assertSucceeds(
    getDoc(doc(dbPemilik, 'sesi', ID_SESI, 'rahasia', 'qr')),
  );

  await assertFails(
    getDocs(collection(dbPemilik, 'sesi', ID_SESI, 'rahasia')),
  );

  await assertFails(
    getDoc(doc(dbAslab, 'sesi', ID_SESI, 'rahasia', 'qr')),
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

test('B03-04: transisi status sesi langsung dari client ditolak (hanya melalui backend)', async () => {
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
  await assertFails(buka.commit());

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'sesi', ID_SESI), { statusSesi: 'DIBUKA' });
  });
  await tandaiSesiAktifDenganGuard();

  await assertFails(updateDoc(sesiRef, { statusSesi: 'BELUM_DIBUKA' }));
  const tutup = writeBatch(db);
  tutup.update(sesiRef, { statusSesi: 'DITUTUP' });
  tutup.delete(doc(db, 'activeSessionLocks', 'asisten-01'));
  tutup.delete(doc(db, 'activeSessionLocks', 'praktikan-01'));
  tutup.update(doc(db, 'sessionMembershipGuards', ID_KELAS), {
    revision: 2,
    activeSesiId: null,
  });
  await assertFails(tutup.commit());
});

test('B03-05: hanya aslab yang dapat edit jadwal sesi; asisten ditolak dan menolak waktuSelesai <= waktuMulai', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'BELUM_DIBUKA' });

  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');
  const sesiRefAslab = doc(dbAslab, 'sesi', ID_SESI);
  const sesiRefAsisten = doc(dbAsisten, 'sesi', ID_SESI);
  const mulai = new Date('2026-11-20T09:00:00Z');
  const selesaiValid = new Date('2026-11-20T11:00:00Z');
  const selesaiTidakValid = new Date('2026-11-20T08:30:00Z');

  await assertFails(
    updateDoc(sesiRefAsisten, {
      judul: 'Diubah Asisten',
    }),
  );

  await assertSucceeds(
    updateDoc(sesiRefAslab, {
      judul: 'Pertemuan 1 (Revisi)',
      labId: 'lab-c',
      lokasi: 'Lab C',
      waktuMulai: mulai,
      waktuSelesai: selesaiValid,
    }),
  );

  await assertFails(
    updateDoc(sesiRefAslab, {
      labId: '   ',
      lokasi: 'Lab C',
    }),
  );

  await assertFails(
    updateDoc(sesiRefAslab, {
      waktuMulai: mulai,
      waktuSelesai: selesaiTidakValid,
    }),
  );

  await assertFails(
    updateDoc(sesiRefAslab, {
      judul: 'Ubah Bareng Status',
      statusSesi: 'DIBUKA',
    }),
  );
});

test('B03-06: hanya aslab yang dapat arsip sesi; ditolak saat masih DIBUKA dan berhasil setelah DITUTUP', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });

  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');
  const sesiRefAslab = doc(dbAslab, 'sesi', ID_SESI);
  const sesiRefAsisten = doc(dbAsisten, 'sesi', ID_SESI);

  await assertFails(updateDoc(sesiRefAslab, { diarsipkan: true }));
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'sesi', ID_SESI), { statusSesi: 'DITUTUP' });
  });
  await assertFails(updateDoc(sesiRefAsisten, { diarsipkan: true }));
  await assertSucceeds(updateDoc(sesiRefAslab, { diarsipkan: true }));
  await assertFails(deleteDoc(sesiRefAslab));
});

test('B03-07: kelas yang diarsipkan memblokir pembuatan sesi baru oleh aslab dan pembukaan sesi lama', async () => {
  await siapkanSesiDenganQr({
    statusSesi: 'BELUM_DIBUKA',
    kelasDiarsipkan: true,
  });

  const dbAsisten = dbSebagai('asisten-01');
  const dbAslab = dbSebagai('aslab-01');

  await assertFails(
    updateDoc(doc(dbAsisten, 'sesi', ID_SESI), { statusSesi: 'DIBUKA' }),
  );

  const batch = writeBatch(dbAslab);
  batch.set(doc(dbAslab, 'sesi', 'sesi-di-kelas-arsip'), {
    kelasId: ID_KELAS,
    judul: 'Sesi Baru',
    lokasi: 'Lab A',
    waktuMulai: new Date('2026-11-21T08:00:00Z'),
    waktuSelesai: new Date('2026-11-21T10:00:00Z'),
    statusSesi: 'BELUM_DIBUKA',
    diarsipkan: false,
  });
  batch.set(doc(dbAslab, 'sesi', 'sesi-di-kelas-arsip', 'rahasia', 'qr'), {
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

  const dbAslab = dbSebagai('aslab-01');

  // Mengirim nilai yang identik dengan dokumen eksisting menghasilkan affectedKeys kosong -> ditolak Rules
  // (Service/form aplikasi wajib mendeteksi no-op sebelum memanggil updateDoc)
  await assertFails(
    updateDoc(doc(dbAslab, 'sesi', ID_SESI), {
      judul: 'Pertemuan 1: Firestore',
      lokasi: 'Lab Komputer A',
      waktuMulai: mulai,
      waktuSelesai: selesai,
    }),
  );
});

test('#51-02: update jadwal sesi oleh aslab berhasil jika minimal satu field berubah; asisten ditolak', async () => {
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
      statusSesi: 'DITUTUP',
      diarsipkan: false,
      openedAt: new Date('2026-11-20T09:03:00Z'),
      closedAt: new Date('2026-11-20T10:58:00Z'),
    });
  });

  const dbAslab = dbSebagai('aslab-01');
  const dbAsisten = dbSebagai('asisten-01');

  await assertFails(
    updateDoc(doc(dbAsisten, 'sesi', ID_SESI), {
      judul: 'Pertemuan 1: Firestore',
      lokasi: 'Lab Komputer B',
      waktuMulai: mulai,
      waktuSelesai: selesai,
    }),
  );

  // Hanya lokasi yang berubah, field jadwal lainnya tetap dikirim dari form -> berhasil untuk Aslab
  await assertSucceeds(
    updateDoc(doc(dbAslab, 'sesi', ID_SESI), {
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
      waktuSelesai: new Date('2026-11-18T10:00:00Z'),
      statusSesi: 'DITUTUP',
      diarsipkan: false,
    });

    // Sesi 2: diarsipkan
    await setDoc(doc(adminDb, 'sesi', 'sesi-arsip'), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 2: Arsip',
      lokasi: 'Lab A',
      waktuMulai: new Date('2026-11-19T08:00:00Z'),
      waktuSelesai: new Date('2026-11-19T10:00:00Z'),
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

// ==========================================
// SPRINT 4 — JADWAL KELAS, MAKS 2 ASISTEN, OPENED_AT & CLOSED_AT
// ==========================================

test('S4-01: kelas menyimpan jadwal rutin (hari, jamMulai, jamSelesai) dan menolak asistenUids lebih dari 2', async () => {
  const dbAslab = dbSebagai('aslab-01');

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'pengguna', 'asisten-03'),
      profil('Asisten Tiga', '240601000003', 'ASISTEN', 'ASST0003'),
    );
  });

  // Valid: jadwal lengkap & tepat 2 asisten
  await assertSucceeds(
    setDoc(doc(dbAslab, 'kelas', 'kelas-jadwal-valid'), {
      namaPraktikum: 'Basis Data A1 - 2026',
      mataKuliah: 'Basis Data',
      kodeKelas: 'A1',
      tahun: 2026,
      hari: 'Senin',
      jamMulai: '08:00',
      jamSelesai: '10:00',
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01', 'asisten-02'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
      diperbaruiPada: serverTimestamp(),
    }),
  );

  // Invalid: asistenUids > 2
  await assertFails(
    setDoc(doc(dbAslab, 'kelas', 'kelas-asisten-berlebih'), {
      namaPraktikum: 'Basis Data A2 - 2026',
      hari: 'Selasa',
      jamMulai: '08:00',
      jamSelesai: '10:00',
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01', 'asisten-02', 'asisten-03'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
    }),
  );

  // Invalid: format jamMulai tidak valid
  await assertFails(
    setDoc(doc(dbAslab, 'kelas', 'kelas-jam-invalid'), {
      namaPraktikum: 'Basis Data B1 - 2026',
      hari: 'Rabu',
      jamMulai: '8 pagi',
      jamSelesai: '10:00',
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
    }),
  );

  await assertFails(
    setDoc(doc(dbAslab, 'kelas', 'kelas-rentang-jam-invalid'), {
      namaPraktikum: 'Basis Data B2 - 2026',
      hari: 'Rabu',
      jamMulai: '10:00',
      jamSelesai: '10:00',
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
    }),
  );

  await assertFails(
    setDoc(doc(dbAslab, 'kelas', 'kelas-peran-asisten-invalid'), {
      namaPraktikum: 'Basis Data B3 - 2026',
      hari: 'Rabu',
      jamMulai: '08:00',
      jamSelesai: '10:00',
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01', 'praktikan-01'],
      labId: 'lab-b',
      gracePeriodMenit: 15,
      nominalDenda: 5000,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('S4-02: asisten kedua di asistenUids memiliki hak baca kelas & kelola sesi yang sama dengan asisten pertama', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'kelas', ID_KELAS), {
      asistenUid: 'asisten-01',
      asistenUids: ['asisten-01', 'asisten-02'],
    });
  });

  await siapkanSesiDenganQr({ statusSesi: 'DIBUKA' });

  const dbAsisten2 = dbSebagai('asisten-02');
  await assertSucceeds(getDoc(doc(dbAsisten2, 'kelas', ID_KELAS)));
  await assertSucceeds(
    getDoc(doc(dbAsisten2, 'sesi', ID_SESI, 'rahasia', 'qr')),
  );
});

test('S4-03: openedAt dan closedAt pada sesi tidak dapat diubah langsung oleh client dan terbaca setelah diset backend', async () => {
  await siapkanSesiDenganQr({ statusSesi: 'BELUM_DIBUKA' });

  const dbAsisten = dbSebagai('asisten-01');
  const dbAslab = dbSebagai('aslab-01');

  // Client tidak boleh memalsukan openedAt atau closedAt
  await assertFails(
    updateDoc(doc(dbAsisten, 'sesi', ID_SESI), {
      openedAt: serverTimestamp(),
    }),
  );
  await assertFails(
    updateDoc(doc(dbAslab, 'sesi', ID_SESI), {
      closedAt: serverTimestamp(),
    }),
  );

  // Simulasi backend mengisi openedAt & closedAt saat buka/tutup sesi
  const waktuBuka = new Date('2026-11-18T08:03:00Z');
  const waktuTutup = new Date('2026-11-18T09:58:00Z');
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await updateDoc(doc(context.firestore(), 'sesi', ID_SESI), {
      statusSesi: 'DITUTUP',
      openedAt: waktuBuka,
      closedAt: waktuTutup,
    });
  });

  const snap = await assertSucceeds(getDoc(doc(dbAsisten, 'sesi', ID_SESI)));
  assert.equal(snap.data()?.openedAt.toDate().toISOString(), waktuBuka.toISOString());
  assert.equal(snap.data()?.closedAt.toDate().toISOString(), waktuTutup.toISOString());
});