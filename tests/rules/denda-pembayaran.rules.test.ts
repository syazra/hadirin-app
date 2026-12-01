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
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-hadirin';
let testEnv: RulesTestEnvironment;

const profil = (peran: string) => ({
  nama: `User ${peran}`,
  nim: '24060122120001',
  email: `${peran.toLowerCase()}@example.com`,
  peran,
  kodePeserta: 'TEST1234',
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
    await Promise.all([
      setDoc(doc(db, 'pengguna', 'aslab-01'), profil('ASLAB')),
      setDoc(doc(db, 'pengguna', 'asisten-01'), profil('ASISTEN')),
      setDoc(doc(db, 'pengguna', 'praktikan-01'), profil('PRAKTIKAN')),
      setDoc(doc(db, 'pengguna', 'praktikan-02'), profil('PRAKTIKAN')),
      setDoc(doc(db, 'tagihanDenda', 'sesi-01_praktikan-01'), {
        idTagihan: 'sesi-01_praktikan-01',
        presensiId: 'sesi-01_praktikan-01',
        sesiId: 'sesi-01',
        kelasId: 'kelas-01',
        uid: 'praktikan-01',
        asistenUid: 'asisten-01',
        nominal: 15000,
        statusPembayaran: 'UNPAID',
        dibuatPada: new Date(),
      }),
      setDoc(doc(db, 'pembayaranDenda', 'hdr-order-01'), {
        orderId: 'hdr-order-01',
        tagihanId: 'sesi-01_praktikan-01',
        uid: 'praktikan-01',
        nominal: 15000,
        status: 'PENDING',
        dibuatPada: new Date(),
      }),
    ]);
  });
});

after(async () => {
  await testEnv.cleanup();
});

test('praktikan hanya dapat membaca tagihanDenda dan pembayaranDenda miliknya sendiri', async () => {
  const p1Db = testEnv.authenticatedContext('praktikan-01').firestore();
  const p2Db = testEnv.authenticatedContext('praktikan-02').firestore();

  await assertSucceeds(getDoc(doc(p1Db, 'tagihanDenda', 'sesi-01_praktikan-01')));
  await assertSucceeds(getDoc(doc(p1Db, 'pembayaranDenda', 'hdr-order-01')));
  await assertSucceeds(
    getDocs(query(collection(p1Db, 'tagihanDenda'), where('uid', '==', 'praktikan-01'))),
  );

  await assertFails(getDoc(doc(p2Db, 'tagihanDenda', 'sesi-01_praktikan-01')));
  await assertFails(getDoc(doc(p2Db, 'pembayaranDenda', 'hdr-order-01')));
});

test('aslab dapat membaca seluruh tagihanDenda & pembayaranDenda; asisten ditolak', async () => {
  const aslabDb = testEnv.authenticatedContext('aslab-01').firestore();
  const asistenDb = testEnv.authenticatedContext('asisten-01').firestore();

  await assertSucceeds(getDocs(collection(aslabDb, 'tagihanDenda')));
  await assertSucceeds(getDocs(collection(aslabDb, 'pembayaranDenda')));

  await assertFails(getDoc(doc(asistenDb, 'tagihanDenda', 'sesi-01_praktikan-01')));
  await assertFails(getDoc(doc(asistenDb, 'pembayaranDenda', 'hdr-order-01')));
  await assertFails(getDocs(collection(asistenDb, 'tagihanDenda')));
});

test('semua klien dilarang membuat, mengubah, atau menghapus tagihanDenda dan pembayaranDenda', async () => {
  for (const uid of ['praktikan-01', 'asisten-01', 'aslab-01']) {
    const db = testEnv.authenticatedContext(uid).firestore();

    await assertFails(
      setDoc(doc(db, 'tagihanDenda', 'sesi-02_praktikan-01'), {
        uid: 'praktikan-01',
        nominal: 1,
        statusPembayaran: 'PAID',
      }),
    );
    await assertFails(
      updateDoc(doc(db, 'tagihanDenda', 'sesi-01_praktikan-01'), {
        statusPembayaran: 'PAID',
      }),
    );
    await assertFails(deleteDoc(doc(db, 'tagihanDenda', 'sesi-01_praktikan-01')));

    await assertFails(
      setDoc(doc(db, 'pembayaranDenda', 'hdr-order-palsu'), {
        uid: 'praktikan-01',
        status: 'SUCCESS',
      }),
    );
    await assertFails(
      updateDoc(doc(db, 'pembayaranDenda', 'hdr-order-01'), {
        status: 'SUCCESS',
      }),
    );
    await assertFails(deleteDoc(doc(db, 'pembayaranDenda', 'hdr-order-01')));
  }
});
