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
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-hadirin';
const ID_IZIN = 'sesi-01_praktikan-01';
const ID_SESI = 'sesi-01';
const ID_KELAS = 'kelas-01';
const KODE_QR_VALID = '0123456789abcdef0123456789abcdef';

let testEnv: RulesTestEnvironment;

const profil = (peran: string) => ({
  nama: 'Pengguna Test',
  nim: '1234567890',
  email: 'test@example.com',
  peran,
  kodePeserta: 'TEST1234',
  dibuatPada: new Date(),
});

const dataIzin = (statusAi = 'BELUM') => ({
  sesiId: ID_SESI,
  kelasId: ID_KELAS,
  uid: 'praktikan-01',
  alasan: 'Sedang sakit dan perlu istirahat.',
  statusIzin: 'MENUNGGU',
  diperiksaOleh: null,
  waktuPeriksa: null,
  kategoriAi: null,
  statusAi,
  modelAi: null,
  waktuAi: null,
  sentimenLokal: 'NEGATIF',
  statusSentimenLokal: 'SUKSES',
  versiSentimenLokal: 'edom-linearsvc-v1',
  modelSentimenLokal: 'model-edom-linearsvc',
  waktuSentimenLokal: new Date(),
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

    await setDoc(doc(db, 'pengguna', 'asisten-01'), profil('ASISTEN'));
    await setDoc(doc(db, 'pengguna', 'asisten-02'), profil('ASISTEN'));
    await setDoc(doc(db, 'pengguna', 'aslab-01'), profil('ASLAB'));
    await setDoc(doc(db, 'pengguna', 'praktikan-01'), profil('PRAKTIKAN'));
    await setDoc(doc(db, 'pengguna', 'praktikan-02'), profil('PRAKTIKAN'));

    await setDoc(doc(db, 'kelas', ID_KELAS), {
      namaPraktikum: 'Pemrograman',
      asistenUid: 'asisten-01',
      diarsipkan: false,
      dibuatPada: new Date(),
    });

    await setDoc(doc(db, 'sesi', ID_SESI), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 1',
      lokasi: 'Lab',
      waktuMulai: new Date(),
      waktuSelesai: null,
      statusSesi: 'DITUTUP',
      diarsipkan: false,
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

async function siapkanIzinAwal(statusAi = 'BELUM') {
  await siapkanDataPresensiIzin();

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'izin', ID_IZIN),
      dataIzin(statusAi),
    );
  });
}

async function siapkanDataPresensiIzin(
  opsi: {
    statusSesi?: string;
    statusAnggota?: string;
    diarsipkan?: boolean;
    asistenUid?: string;
    asistenUids?: string[];
    statusIzin?: string | null;
    sudahPresensi?: boolean;
  } = {},
) {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();

    await setDoc(doc(db, 'sesi', ID_SESI), {
      kelasId: ID_KELAS,
      judul: 'Pertemuan 1',
      lokasi: 'Lab',
      waktuMulai: new Date(),
      waktuSelesai: null,
      statusSesi: opsi.statusSesi ?? 'DIBUKA',
      diarsipkan: opsi.diarsipkan ?? false,
    });

    await setDoc(doc(db, 'kelas', ID_KELAS), {
      namaPraktikum: 'Pemrograman',
      asistenUid: opsi.asistenUid ?? 'asisten-01',
      ...(opsi.asistenUids ? { asistenUids: opsi.asistenUids } : {}),
      diarsipkan: opsi.diarsipkan ?? false,
      dibuatPada: new Date(),
    });

    await setDoc(
      doc(db, 'keanggotaan', `${ID_KELAS}_praktikan-01`),
      {
        kelasId: ID_KELAS,
        uid: 'praktikan-01',
        nama: 'Praktikan Test',
        nim: '1234567890',
        status: opsi.statusAnggota ?? 'AKTIF',
      },
    );

    const KODE_QR_VALID = '0123456789abcdef0123456789abcdef';
    await setDoc(
      doc(db, 'sesi', ID_SESI, 'rahasia', 'qr'),
      { kodeQr: KODE_QR_VALID },
    );

    if (opsi.statusIzin) {
      await setDoc(doc(db, 'izin', ID_IZIN), {
        ...dataIzin(),
        statusIzin: opsi.statusIzin,
      });
    } else {
      await deleteDoc(doc(db, 'izin', ID_IZIN));
    }

    if (opsi.sudahPresensi) {
      await setDoc(doc(db, 'presensi', ID_IZIN), {
        idPresensi: ID_IZIN,
        sesiId: ID_SESI,
        kelasId: ID_KELAS,
        uid: 'praktikan-01',
        waktuHadir: new Date(),
        jarakMeter: 5,
      });
    }
  });
}

async function putuskan(
  uid: string,
  status: 'DISETUJUI' | 'DITOLAK',
) {
  const db = dbSebagai(uid);

  return updateDoc(doc(db, 'izin', ID_IZIN), {
    statusIzin: status,
    diperiksaOleh: uid,
    waktuPeriksa: serverTimestamp(),
  });
}

// ==========================================
// B07 — PEMERIKSAAN IZIN OLEH ASISTEN
// ==========================================

test('B07-01: asisten pemilik dapat menyetujui izin', async () => {
  await siapkanIzinAwal();
  await assertSucceeds(putuskan('asisten-01', 'DISETUJUI'));
});

test('B07-02: asisten pemilik dapat menolak izin', async () => {
  await siapkanIzinAwal();
  await assertSucceeds(putuskan('asisten-01', 'DITOLAK'));
});

test('B07-03: praktikan tidak boleh memutuskan izin', async () => {
  await siapkanIzinAwal();
  await assertFails(putuskan('praktikan-01', 'DISETUJUI'));
});

test('B07-04: asisten kelas lain tidak boleh memutuskan izin', async () => {
  await siapkanIzinAwal();
  await assertFails(putuskan('asisten-02', 'DISETUJUI'));
});

test('B07-05: keputusan kedua harus ditolak', async () => {
  await siapkanIzinAwal();
  await assertSucceeds(putuskan('asisten-01', 'DISETUJUI'));
  await assertFails(putuskan('asisten-01', 'DITOLAK'));
});

test('B07-06: status keputusan selain DISETUJUI atau DITOLAK ditolak', async () => {
  const db = dbSebagai('asisten-01');

  await siapkanIzinAwal();
  await assertFails(
    updateDoc(doc(db, 'izin', ID_IZIN), {
      statusIzin: 'MENUNGGU',
      diperiksaOleh: 'asisten-01',
      waktuPeriksa: serverTimestamp(),
    }),
  );
});

test('B07-07: UID pemeriksa harus sesuai akun login', async () => {
  const db = dbSebagai('asisten-01');

  await siapkanIzinAwal();
  await assertFails(
    updateDoc(doc(db, 'izin', ID_IZIN), {
      statusIzin: 'DISETUJUI',
      diperiksaOleh: 'asisten-02',
      waktuPeriksa: serverTimestamp(),
    }),
  );
});

test('B07-08: waktu pemeriksaan harus berasal dari server', async () => {
  const db = dbSebagai('asisten-01');

  await siapkanIzinAwal();
  await assertFails(
    updateDoc(doc(db, 'izin', ID_IZIN), {
      statusIzin: 'DISETUJUI',
      diperiksaOleh: 'asisten-01',
      waktuPeriksa: new Date('2026-01-01T00:00:00Z'),
    }),
  );
});

test('B07-09: perubahan field tambahan saat keputusan ditolak', async () => {
  const db = dbSebagai('asisten-01');

  await siapkanIzinAwal();
  await assertFails(
    updateDoc(doc(db, 'izin', ID_IZIN), {
      statusIzin: 'DISETUJUI',
      diperiksaOleh: 'asisten-01',
      waktuPeriksa: serverTimestamp(),
      alasan: 'Alasan diubah oleh asisten',
    }),
  );
});

test('B07-10: AI gagal tidak menghalangi keputusan manual', async () => {
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'izin', ID_IZIN),
      dataIzin('GAGAL'),
    );
  });

  await assertSucceeds(putuskan('asisten-01', 'DISETUJUI'));
});

test('B07-11: keputusan menyimpan UID pemeriksa dan waktu server', async () => {
  await siapkanIzinAwal();
  await assertSucceeds(putuskan('asisten-01', 'DISETUJUI'));

  await testEnv.withSecurityRulesDisabled(async (context) => {
    const snapshot = await getDoc(
      doc(context.firestore(), 'izin', ID_IZIN),
    );

    assert.equal(snapshot.data()?.statusIzin, 'DISETUJUI');
    assert.equal(snapshot.data()?.diperiksaOleh, 'asisten-01');
    assert.ok(snapshot.data()?.waktuPeriksa);
  });
});

test('B07-12: asisten pemilik dapat membaca daftar izin kelasnya', async () => {
  await siapkanIzinAwal();

  const db = dbSebagai('asisten-01');
  await assertSucceeds(
    getDocs(query(collection(db, 'izin'), where('kelasId', '==', ID_KELAS))),
  );
});

test('B07-13: asisten sekunder dapat membaca izin kelas yang ditugaskan', async () => {
  await siapkanDataPresensiIzin({ asistenUids: ['asisten-01', 'asisten-02'] });
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'izin', ID_IZIN), dataIzin());
  });

  const db = dbSebagai('asisten-02');
  await assertSucceeds(
    getDocs(
      query(
        collection(db, 'kelas'),
        where('asistenUids', 'array-contains', 'asisten-02'),
      ),
    ),
  );
  await assertSucceeds(
    getDocs(query(collection(db, 'izin'), where('kelasId', '==', ID_KELAS))),
  );
});

test('B07-14: asisten yang tidak ditugaskan tidak dapat membaca izin kelas lain', async () => {
  await siapkanIzinAwal();

  const db = dbSebagai('asisten-02');
  await assertFails(
    getDocs(query(collection(db, 'izin'), where('kelasId', '==', ID_KELAS))),
  );
});

test('B07-15: Aslab dapat membaca daftar izin dan presensi lintas kelas', async () => {
  await siapkanIzinAwal();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    const db = context.firestore();
    await setDoc(doc(db, 'izin', 'sesi-lain_praktikan-lain'), {
      ...dataIzin(),
      sesiId: 'sesi-lain',
      kelasId: 'kelas-lain',
      uid: 'praktikan-lain',
    });
    await setDoc(doc(db, 'presensi', ID_IZIN), {
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
    });
    await setDoc(doc(db, 'presensi', 'sesi-lain_praktikan-lain'), {
      sesiId: 'sesi-lain',
      kelasId: 'kelas-lain',
      uid: 'praktikan-lain',
    });
  });

  const db = dbSebagai('aslab-01');
  const [izin, presensi] = await Promise.all([
    getDocs(collection(db, 'izin')),
    getDocs(collection(db, 'presensi')),
  ]);
  assert.equal(izin.size, 2);
  assert.equal(presensi.size, 2);
});

test('B07-16: praktikan hanya dapat membaca daftar izinnya sendiri', async () => {
  await siapkanIzinAwal();
  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(doc(context.firestore(), 'izin', 'sesi-lain_praktikan-lain'), {
      ...dataIzin(),
      sesiId: 'sesi-lain',
      kelasId: 'kelas-lain',
      uid: 'praktikan-lain',
    });
  });

  const db = dbSebagai('praktikan-01');
  const milikSendiri = await getDocs(
    query(collection(db, 'izin'), where('uid', '==', 'praktikan-01')),
  );
  assert.equal(milikSendiri.size, 1);
  await assertFails(
    getDocs(query(collection(db, 'izin'), where('uid', '==', 'praktikan-lain'))),
  );
});

// ==========================================
// B04 — PRESENSI DAN RIWAYAT (SERVER-ONLY WRITES)
// Catatan: seluruh penulisan langsung dari klien ditolak oleh `allow create: if false`.
// Tes negatif B04-02 s.d. B04-08, B04-12, dan B04-13 menjadi jaring pengaman pertahanan berlapis,
// sedangkan validasi QR, jadwal, dan izin sisi server diuji di `tests/presensi.test.ts`.
// ==========================================

test('B04-01: klien (praktikan maupun asisten) tidak dapat membuat presensi langsung', async () => {
  await siapkanDataPresensiIzin();

  const dbPraktikan = dbSebagai('praktikan-01');
  const dbAsisten = dbSebagai('asisten-01');

  await assertFails(
    setDoc(doc(dbPraktikan, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );

  await assertFails(
    setDoc(doc(dbAsisten, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-02: presensi dengan UID orang lain ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-lain',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-03: presensi pada sesi yang belum dibuka ditolak', async () => {
  await siapkanDataPresensiIzin({ statusSesi: 'BELUM_DIBUKA' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-04: presensi pada sesi yang sudah ditutup ditolak', async () => {
  await siapkanDataPresensiIzin({ statusSesi: 'DITUTUP' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-05: anggota nonaktif tidak dapat melakukan presensi', async () => {
  await siapkanDataPresensiIzin({ statusAnggota: 'NONAKTIF' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-06: presensi kedua pada sesi yang sama ditolak', async () => {
  await siapkanDataPresensiIzin({ sudahPresensi: true });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-07: presensi saat izin masih MENUNGGU ditolak', async () => {
  await siapkanDataPresensiIzin({ statusIzin: 'MENUNGGU' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-08: presensi saat izin DISETUJUI ditolak', async () => {
  await siapkanDataPresensiIzin({ statusIzin: 'DISETUJUI' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-09: penulisan presensi langsung dari klien tetap ditolak meski izin DITOLAK', async () => {
  await siapkanDataPresensiIzin({ statusIzin: 'DITOLAK' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-10: praktikan tidak dapat membaca dokumen rahasia QR, asisten pemilik dapat membacanya', async () => {
  await siapkanDataPresensiIzin();

  const dbPraktikan = dbSebagai('praktikan-01');
  const dbAsisten = dbSebagai('asisten-01');

  await assertFails(
    getDoc(doc(dbPraktikan, 'sesi', ID_SESI, 'rahasia', 'qr')),
  );
  await assertSucceeds(
    getDoc(doc(dbAsisten, 'sesi', ID_SESI, 'rahasia', 'qr')),
  );
});

test('B04-11: praktikan tidak dapat membaca riwayat akun lain', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await testEnv.withSecurityRulesDisabled(async (context) => {
    await setDoc(
      doc(context.firestore(), 'presensi', 'sesi-01_praktikan-lain'),
      {
        idPresensi: 'sesi-01_praktikan-lain',
        sesiId: ID_SESI,
        kelasId: ID_KELAS,
        uid: 'praktikan-lain',
        waktuHadir: new Date(),
        jarakMeter: 5,
      },
    );
  });

  await assertFails(
    getDoc(doc(db, 'presensi', 'sesi-01_praktikan-lain')),
  );
});

test('B04-12: presensi langsung dengan kode QR salah ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      kodeQr: 'fedcba9876543210fedcba9876543210',
    }),
  );
});

test('B04-13: presensi pada kelas atau sesi yang diarsipkan ditolak', async () => {
  await siapkanDataPresensiIzin({ diarsipkan: true });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'presensi', ID_IZIN), {
      idPresensi: ID_IZIN,
      sesiId: ID_SESI,
      kelasId: ID_KELAS,
      uid: 'praktikan-01',
      waktuHadir: serverTimestamp(),
      jarakMeter: 5,
    }),
  );
});

test('B04-14: batch presensi dan izin MENUNGGU bersamaan ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  const batch = writeBatch(db);

  batch.set(doc(db, 'presensi', ID_IZIN), {
    idPresensi: ID_IZIN,
    sesiId: ID_SESI,
    kelasId: ID_KELAS,
    uid: 'praktikan-01',
    waktuHadir: serverTimestamp(),
    jarakMeter: 5,
  });

  batch.set(doc(db, 'izin', ID_IZIN), {
    ...dataIzin(),
    waktuSentimenLokal: serverTimestamp(),
    dibuatPada: serverTimestamp(),
  });

  await assertFails(batch.commit());
});

test('B04-15: klien tidak dapat mengubah atau menghapus dokumen presensi yang dibuat server', async () => {
  await siapkanDataPresensiIzin({ sudahPresensi: true });

  const dbPraktikan = dbSebagai('praktikan-01');
  const dbAsisten = dbSebagai('asisten-01');

  await assertFails(
    updateDoc(doc(dbPraktikan, 'presensi', ID_IZIN), { jarakMeter: 1 }),
  );
  await assertFails(deleteDoc(doc(dbPraktikan, 'presensi', ID_IZIN)));
  await assertFails(
    updateDoc(doc(dbAsisten, 'presensi', ID_IZIN), { jarakMeter: 1 }),
  );
  await assertFails(deleteDoc(doc(dbAsisten, 'presensi', ID_IZIN)));
});

test('B04-16: praktikan pemilik dapat membaca dokumen dan daftar riwayat presensi miliknya', async () => {
  await siapkanDataPresensiIzin({ sudahPresensi: true });

  const dbPraktikan = dbSebagai('praktikan-01');

  await assertSucceeds(getDoc(doc(dbPraktikan, 'presensi', ID_IZIN)));
  await assertSucceeds(
    getDocs(
      query(
        collection(dbPraktikan, 'presensi'),
        where('uid', '==', 'praktikan-01'),
      ),
    ),
  );
});

test('B04-17: asisten pemilik dapat membaca rekap presensi kelasnya, asisten lain ditolak', async () => {
  await siapkanDataPresensiIzin({ sudahPresensi: true });

  const dbAsisten = dbSebagai('asisten-01');
  const dbAsistenLain = dbSebagai('asisten-02');

  await assertSucceeds(getDoc(doc(dbAsisten, 'presensi', ID_IZIN)));
  await assertSucceeds(
    getDocs(
      query(
        collection(dbAsisten, 'presensi'),
        where('kelasId', '==', ID_KELAS),
        where('sesiId', '==', ID_SESI),
      ),
    ),
  );

  await assertFails(getDoc(doc(dbAsistenLain, 'presensi', ID_IZIN)));
  await assertFails(
    getDocs(
      query(
        collection(dbAsistenLain, 'presensi'),
        where('kelasId', '==', ID_KELAS),
        where('sesiId', '==', ID_SESI),
      ),
    ),
  );
});

test('B04-18: asisten sekunder dapat membaca presensi kelas yang ditugaskan', async () => {
  await siapkanDataPresensiIzin({
    asistenUids: ['asisten-01', 'asisten-02'],
    sudahPresensi: true,
  });

  const db = dbSebagai('asisten-02');
  await assertSucceeds(getDoc(doc(db, 'presensi', ID_IZIN)));
  await assertSucceeds(
    getDocs(
      query(
        collection(db, 'presensi'),
        where('kelasId', '==', ID_KELAS),
        where('sesiId', '==', ID_SESI),
      ),
    ),
  );
});

// ==========================================
// B06 — PENGAJUAN IZIN
// ==========================================

test('B06-01: praktikan aktif dapat mengajukan izin', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await assertSucceeds(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-02: pengajuan izin dengan UID orang lain ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      uid: 'praktikan-lain',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-03: asisten tidak dapat mengajukan izin sebagai praktikan', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('asisten-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      uid: 'asisten-01',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-04: anggota nonaktif tidak dapat mengajukan izin', async () => {
  await siapkanDataPresensiIzin({ statusAnggota: 'NONAKTIF' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-05: pengajuan izin pada sesi yang ditutup ditolak', async () => {
  await siapkanDataPresensiIzin({ statusSesi: 'DITUTUP' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-06: pengajuan izin pada kelas atau sesi arsip ditolak', async () => {
  await siapkanDataPresensiIzin({ diarsipkan: true });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-07: pengajuan izin dengan ID yang berbeda dari sesi_UID ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', 'id-izin-acak'), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-08: pengajuan izin kedua pada sesi yang sama ditolak', async () => {
  await siapkanDataPresensiIzin({ statusIzin: 'MENUNGGU' });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-09: pengajuan izin setelah presensi ditolak', async () => {
  await siapkanDataPresensiIzin({ sudahPresensi: true });

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-10: status awal izin harus MENUNGGU', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      statusIzin: 'DISETUJUI',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-11: field AI dan pemeriksaan harus kosong saat pengajuan', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');

  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      kategoriAi: 'KESEHATAN',
      statusAi: 'SUKSES',
      modelAi: 'model-test',
      waktuAi: serverTimestamp(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-12: field sentimen lokal valid diterima dan tetap terpisah dari Gemini', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertSucceeds(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-13: label sentimen lokal yang tidak dikenal ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      sentimenLokal: 'CAMPUR',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-14: status TIDAK_DIKENAL harus memiliki sentimen null', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      statusSentimenLokal: 'TIDAK_DIKENAL',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-15: status sentimen lokal tidak dikenal ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      statusSentimenLokal: 'MENUNGGU',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-16: field tambahan yang tidak dikenal tetap ditolak', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertFails(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      sentimentConfidence: 0.99,
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-17: sentimen null dengan status GAGAL tetap dapat disimpan', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertSucceeds(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      sentimenLokal: null,
      statusSentimenLokal: 'GAGAL',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-18: sentimen null dengan status TIDAK_DIKENAL dapat disimpan', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertSucceeds(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      sentimenLokal: null,
      statusSentimenLokal: 'TIDAK_DIKENAL',
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );
});

test('B06-19: praktikan aktif dapat membaca izin miliknya yang belum ada, namun ditolak untuk akun lain', async () => {
  await siapkanDataPresensiIzin();

  const db = dbSebagai('praktikan-01');
  await assertSucceeds(getDoc(doc(db, 'izin', ID_IZIN)));
  await assertFails(getDoc(doc(db, 'izin', `${ID_SESI}_praktikan-02`)));
});

test('B06-20: pembacaan detail izin yang ada hanya diizinkan untuk pemilik dan asisten pemilik kelas', async () => {
  await siapkanIzinAwal();

  await assertSucceeds(getDoc(doc(dbSebagai('praktikan-01'), 'izin', ID_IZIN)));
  await assertSucceeds(getDoc(doc(dbSebagai('asisten-01'), 'izin', ID_IZIN)));
  await assertFails(getDoc(doc(dbSebagai('praktikan-02'), 'izin', ID_IZIN)));
  await assertFails(getDoc(doc(dbSebagai('asisten-02'), 'izin', ID_IZIN)));
});

test('B06-21: praktikan dapat mengajukan izin saat sesi BELUM_DIBUKA dan tidak dapat mengubah atau menghapus setelah terkirim', async () => {
  await siapkanDataPresensiIzin({ statusSesi: 'BELUM_DIBUKA' });

  const db = dbSebagai('praktikan-01');
  await assertSucceeds(
    setDoc(doc(db, 'izin', ID_IZIN), {
      ...dataIzin(),
      waktuSentimenLokal: serverTimestamp(),
      dibuatPada: serverTimestamp(),
    }),
  );

  await assertFails(
    updateDoc(doc(db, 'izin', ID_IZIN), {
      alasan: 'Alasan diubah setelah kirim.',
    }),
  );
  await assertFails(deleteDoc(doc(db, 'izin', ID_IZIN)));
});
