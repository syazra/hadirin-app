import { resolve } from 'node:path';
import 'firebase/compat/firestore';
import { readFileSync } from 'node:fs';
import { after, before, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';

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
    orderBy,
    query,
    runTransaction,
    serverTimestamp,
    setDoc,
    Timestamp,
    updateDoc,
    where,
    writeBatch,
} from 'firebase/firestore';

const PROJECT_ID = 'demo-hadirin';

let testEnv: RulesTestEnvironment;

type OpsiRegistrasi = {
    uid: string;
    email?: string;
    nama?: string;
    nim?: string;
    peran?: string;
    profileUid?: string;
    kodeProfil?: string;
    kodeDokumen?: string;
    uidMapping?: string;
    fieldTambahan?: Record<string, unknown>;
};

before(async () => {
    testEnv = await initializeTestEnvironment({
        projectId: PROJECT_ID,
        firestore: {
            host: '127.0.0.1',
            port: 8080,
            rules: readFileSync(resolve(__dirname, '../../firestore.rules'),
                'utf8'),
        },
    });
});

beforeEach(async () => {
    await testEnv.clearFirestore();
});

after(async () => {
    await testEnv.cleanup();
});

async function kirimRegistrasi(opsi: OpsiRegistrasi) {
    const uid = opsi.uid;
    const email = opsi.email ?? `${uid}@example.com`;
    const nama = opsi.nama ?? 'Aqilla Test';
    const nim = opsi.nim ?? '1234567890';
    const peran = opsi.peran ?? 'PRAKTIKAN';

    const profileUid = opsi.profileUid ?? uid;
    const kodeProfil = opsi.kodeProfil ?? 'TEST1234';
    const kodeDokumen = opsi.kodeDokumen ?? kodeProfil;
    const uidMapping = opsi.uidMapping ?? uid;

    const db = testEnv.authenticatedContext(uid, { email }).firestore();
    const batch = writeBatch(db);

    batch.set(doc(db, 'pengguna', profileUid), {
        nama,
        nim,
        email,
        peran,
        kodePeserta: kodeProfil,
        dibuatPada: serverTimestamp(),
        ...opsi.fieldTambahan,
    });

    batch.set(doc(db, 'kodePeserta', kodeDokumen), {
        uid: uidMapping,
        nama,
        nim,
    });

    return batch.commit();
}

test('REG-RULE-01: penulisan langsung pengguna dan kodePeserta dari client ditolak', async () => {
    await assertFails(
        kirimRegistrasi({ uid: 'user-normal' }),
    );

    const db = testEnv.authenticatedContext('user-normal', {
        email: 'user-normal@example.com',
    }).firestore();

    await assertFails(
        setDoc(doc(db, 'pengguna', 'user-normal'), {
            nama: 'Aqilla Test',
            nim: '1234567890',
            email: 'user-normal@example.com',
            peran: 'PRAKTIKAN',
            kodePeserta: 'TEST1234',
            dibuatPada: serverTimestamp(),
        }),
    );

    await assertFails(
        setDoc(doc(db, 'kodePeserta', 'TEST1234'), {
            uid: 'user-normal',
            nama: 'Aqilla Test',
            nim: '1234567890',
        }),
    );
});

test('REG-RULE-02: pengguna tanpa autentikasi ditolak membaca maupun menulis pengguna', async () => {
    const db = testEnv.unauthenticatedContext().firestore();

    await assertFails(getDoc(doc(db, 'pengguna', 'user-anonim')));
    await assertFails(
        setDoc(doc(db, 'pengguna', 'user-anonim'), {
            nama: 'Pengguna Anonim',
            nim: '1234567890',
            email: 'anonim@example.com',
            peran: 'PRAKTIKAN',
            kodePeserta: 'ANON1234',
            dibuatPada: serverTimestamp(),
        }),
    );
});

test('REG-RULE-03: pengguna hanya dapat membaca profil sendiri; Aslab dapat membaca dan melist ASISTEN/PRAKTIKAN', async () => {
    await siapkanDataAkses();

    await assertSucceeds(getDoc(doc(context(UID_PRAKTIKAN_A), 'pengguna', UID_PRAKTIKAN_A)));
    await assertFails(getDoc(doc(context(UID_PRAKTIKAN_A), 'pengguna', UID_PRAKTIKAN_B)));
    await assertFails(getDoc(doc(context(UID_ASISTEN_A), 'pengguna', UID_PRAKTIKAN_A)));
    await assertFails(getDocs(collection(context(UID_PRAKTIKAN_A), 'pengguna')));
    await assertFails(getDocs(collection(context(UID_ASISTEN_A), 'pengguna')));

    await assertSucceeds(getDoc(doc(context(UID_ASLAB), 'pengguna', UID_PRAKTIKAN_A)));
    const daftarPraktikan = await assertSucceeds(getDocs(query(
        collection(context(UID_ASLAB), 'pengguna'),
        where('peran', '==', 'PRAKTIKAN'),
    )));
    assert.ok(daftarPraktikan.size >= 1);
    await assertFails(getDocs(query(
        collection(context(UID_ASLAB), 'pengguna'),
        where('peran', '==', 'ASLAB'),
    )));
});

test('REG-RULE-10: profil dan mapping kodePeserta tidak boleh diubah atau dihapus dari client', async () => {
    const uid = 'user-update';
    const kode = 'UPDATE01';

    await testEnv.withSecurityRulesDisabled(async (context) => {
        const db = context.firestore();

        await setDoc(doc(db, 'pengguna', uid), {
            nama: 'Aqilla Test',
            nim: '1234567890',
            email: `${uid}@example.com`,
            peran: 'PRAKTIKAN',
            kodePeserta: kode,
            dibuatPada: new Date(),
        });

        await setDoc(doc(db, 'kodePeserta', kode), {
            uid,
            nama: 'Aqilla Test',
            nim: '1234567890',
        });
    });

    const db = testEnv.authenticatedContext(uid, {
        email: `${uid}@example.com`,
    }).firestore();

    await assertFails(
        updateDoc(doc(db, 'pengguna', uid), {
            nama: 'Nama Diubah',
        }),
    );

    await assertFails(deleteDoc(doc(db, 'pengguna', uid)));

    await assertFails(
        updateDoc(doc(db, 'kodePeserta', kode), {
            nama: 'Nama Diubah',
        }),
    );

    await assertFails(deleteDoc(doc(db, 'kodePeserta', kode)));
});

const UID_ASISTEN_A = 'asisten-a';
const UID_ASISTEN_B = 'asisten-b';
const UID_ASLAB = 'aslab-a';
const UID_PRAKTIKAN_A = 'praktikan-a';
const UID_PRAKTIKAN_B = 'praktikan-b';
const UID_PRAKTIKAN_BARU = 'praktikan-baru';
const KODE_QR = '0123456789abcdef0123456789abcdef';

function context(uid: string) {
    return testEnv.authenticatedContext(uid).firestore();
}

function dataKelas(asistenUid: string, diarsipkan = false) {
    return {
        namaPraktikum: 'Pemrograman',
        asistenUid,
        gracePeriodMenit: 15,
        nominalDenda: 5000,
        diarsipkan,
        dibuatPada: Timestamp.fromDate(new Date('2026-11-14T08:00:00.000Z')),
    };
}

function dataSesi(kelasId: string, opsi: { statusSesi?: string; diarsipkan?: boolean } = {}) {
    return {
        kelasId,
        judul: 'Pertemuan 1',
        lokasi: 'Lab A',
        waktuMulai: Timestamp.fromDate(new Date('2026-11-14T09:00:00.000Z')),
        waktuSelesai: null,
        statusSesi: opsi.statusSesi ?? 'DIBUKA',
        diarsipkan: opsi.diarsipkan ?? false,
    };
}

async function siapkanDataAkses() {
    await testEnv.withSecurityRulesDisabled(async (contextAdmin) => {
        const db = contextAdmin.firestore();
        const profil = async (uid: string, peran: string, nama: string, kodePeserta: string) => setDoc(
            doc(db, 'pengguna', uid),
            {
                nama,
                nim: uid,
                email: `${uid}@example.com`,
                peran,
                kodePeserta,
                dibuatPada: new Date('2026-11-14T08:00:00.000Z'),
            },
        );

        await Promise.all([
            profil(UID_ASISTEN_A, 'ASISTEN', 'Asisten A', 'ASIS0001'),
            profil(UID_ASISTEN_B, 'ASISTEN', 'Asisten B', 'ASIS0002'),
            profil(UID_ASLAB, 'ASLAB', 'Aslab A', 'ASLB0001'),
            profil(UID_PRAKTIKAN_A, 'PRAKTIKAN', 'Praktikan A', 'PRAK0001'),
            profil(UID_PRAKTIKAN_B, 'PRAKTIKAN', 'Praktikan B', 'PRAK0002'),
            profil(UID_PRAKTIKAN_BARU, 'PRAKTIKAN', 'Praktikan Baru', 'PRAK0003'),
        ]);

        await Promise.all([
            setDoc(doc(db, 'kelas', 'kelas-a'), dataKelas(UID_ASISTEN_A)),
            setDoc(doc(db, 'kelas', 'kelas-b'), dataKelas(UID_ASISTEN_B)),
            setDoc(doc(db, 'kelas', 'kelas-arsip'), dataKelas(UID_ASISTEN_A, true)),
            setDoc(doc(db, 'keanggotaan', `kelas-a_${UID_PRAKTIKAN_A}`), {
                kelasId: 'kelas-a', uid: UID_PRAKTIKAN_A,
                nama: 'Praktikan A', nim: UID_PRAKTIKAN_A, status: 'AKTIF',
            }),
            setDoc(doc(db, 'keanggotaan', `kelas-a_${UID_PRAKTIKAN_B}`), {
                kelasId: 'kelas-a', uid: UID_PRAKTIKAN_B,
                nama: 'Praktikan B', nim: UID_PRAKTIKAN_B, status: 'NONAKTIF',
            }),
            setDoc(doc(db, 'keanggotaan', `kelas-b_${UID_PRAKTIKAN_B}`), {
                kelasId: 'kelas-b', uid: UID_PRAKTIKAN_B,
                nama: 'Praktikan B', nim: UID_PRAKTIKAN_B, status: 'AKTIF',
            }),
            setDoc(doc(db, 'keanggotaan', `kelas-arsip_${UID_PRAKTIKAN_A}`), {
                kelasId: 'kelas-arsip', uid: UID_PRAKTIKAN_A,
                nama: 'Praktikan A', nim: UID_PRAKTIKAN_A, status: 'NONAKTIF',
            }),
        ]);

        await Promise.all([
            setDoc(doc(db, 'sesi', 'sesi-a'), dataSesi('kelas-a')),
            setDoc(doc(db, 'sesi', 'sesi-b'), dataSesi('kelas-b')),
            setDoc(doc(db, 'sesi', 'sesi-lama'), dataSesi('kelas-a', {
                statusSesi: 'DITUTUP', diarsipkan: true,
            })),
            setDoc(doc(db, 'sesi', 'sesi-izin'), dataSesi('kelas-a')),
            setDoc(doc(db, 'sesi', 'sesi-a', 'rahasia', 'qr'), { kodeQr: KODE_QR }),
            setDoc(doc(db, 'sesi', 'sesi-b', 'rahasia', 'qr'), { kodeQr: KODE_QR }),
            setDoc(doc(db, 'sesi', 'sesi-izin', 'rahasia', 'qr'), { kodeQr: KODE_QR }),
            setDoc(doc(db, 'presensi', `sesi-lama_${UID_PRAKTIKAN_A}`), {
                sesiId: 'sesi-lama', kelasId: 'kelas-a', uid: UID_PRAKTIKAN_A,
                waktuHadir: new Date('2026-11-14T10:00:00.000Z'),
            }),
            setDoc(doc(db, 'presensi', `sesi-b_${UID_PRAKTIKAN_B}`), {
                sesiId: 'sesi-b', kelasId: 'kelas-b', uid: UID_PRAKTIKAN_B,
                waktuHadir: new Date('2026-11-14T10:30:00.000Z'),
            }),
            setDoc(doc(db, 'izin', `sesi-izin_${UID_PRAKTIKAN_A}`), {
                sesiId: 'sesi-izin', kelasId: 'kelas-a', uid: UID_PRAKTIKAN_A,
                statusIzin: 'MENUNGGU',
            }),
            setDoc(doc(db, 'kodePeserta', 'ASIS0001'), { uid: UID_ASISTEN_A, nama: 'Asisten A', nim: UID_ASISTEN_A }),
            setDoc(doc(db, 'kodePeserta', 'ASIS0002'), { uid: UID_ASISTEN_B, nama: 'Asisten B', nim: UID_ASISTEN_B }),
            setDoc(doc(db, 'kodePeserta', 'ASLB0001'), { uid: UID_ASLAB, nama: 'Aslab A', nim: UID_ASLAB }),
            setDoc(doc(db, 'kodePeserta', 'PRAK0001'), { uid: UID_PRAKTIKAN_A, nama: 'Praktikan A', nim: UID_PRAKTIKAN_A }),
            setDoc(doc(db, 'kodePeserta', 'PRAK0002'), { uid: UID_PRAKTIKAN_B, nama: 'Praktikan B', nim: UID_PRAKTIKAN_B }),
            setDoc(doc(db, 'kodePeserta', 'PRAK0003'), { uid: UID_PRAKTIKAN_BARU, nama: 'Praktikan Baru', nim: UID_PRAKTIKAN_BARU }),
        ]);
    });
}

async function tutupSesiFixtureKelasA() {
    await testEnv.withSecurityRulesDisabled(async (admin) => {
        const db = admin.firestore();
        await Promise.all([
            updateDoc(doc(db, 'sesi', 'sesi-a'), { statusSesi: 'DITUTUP' }),
            updateDoc(doc(db, 'sesi', 'sesi-izin'), { statusSesi: 'DITUTUP' }),
        ]);
    });
}

async function tambahAnggotaComGuard(
    db: ReturnType<typeof context>,
    kelasId: string,
    uid: string,
    nama: string,
    nim: string,
) {
    const anggotaRef = doc(db, 'keanggotaan', `${kelasId}_${uid}`);
    const guardRef = doc(db, 'sessionMembershipGuards', kelasId);
    const lockRef = doc(db, 'activeSessionLocks', uid);
    return runTransaction(db, async (tx) => {
        const [guardSnap, lockSnap] = await Promise.all([tx.get(guardRef), tx.get(lockRef)]);
        const guard = guardSnap.data();
        if (guard?.activeSesiId != null || lockSnap.exists()) {
            throw new Error('Kelas atau praktikan sedang memiliki sesi aktif.');
        }
        tx.set(anggotaRef, { kelasId, uid, nama, nim, status: 'AKTIF' });
        tx.set(guardRef, {
            kelasId,
            revision: Number(guard?.revision ?? 0) + 1,
            activeSesiId: null,
        });
    });
}

async function ubahStatusAnggotaComGuard(
    db: ReturnType<typeof context>,
    kelasId: string,
    uid: string,
    status: 'AKTIF' | 'NONAKTIF',
) {
    const anggotaRef = doc(db, 'keanggotaan', `${kelasId}_${uid}`);
    const guardRef = doc(db, 'sessionMembershipGuards', kelasId);
    const lockRef = doc(db, 'activeSessionLocks', uid);
    return runTransaction(db, async (tx) => {
        const [guardSnap, lockSnap] = await Promise.all([tx.get(guardRef), tx.get(lockRef)]);
        const guard = guardSnap.data();
        if (status === 'AKTIF' && (guard?.activeSesiId != null || lockSnap.exists())) {
            throw new Error('Kelas atau praktikan sedang memiliki sesi aktif.');
        }
        tx.update(anggotaRef, { status });
        tx.set(guardRef, {
            kelasId,
            revision: Number(guard?.revision ?? 0) + 1,
            activeSesiId: guard?.activeSesiId ?? null,
        });
    });
}

test('ACC-RULE-01: asisten membaca kelas sendiri dan tidak membaca kelas asisten lain', async () => {
    await siapkanDataAkses();
    const db = context(UID_ASISTEN_A);

    await assertSucceeds(getDoc(doc(db, 'kelas', 'kelas-a')));
    await assertFails(getDoc(doc(db, 'kelas', 'kelas-b')));
    await assertSucceeds(getDocs(query(
        collection(db, 'kelas'),
        where('asistenUid', '==', UID_ASISTEN_A),
        where('diarsipkan', '==', false),
    )));
});

test('ACC-RULE-02: kelas hanya dapat dibuat Aslab dengan field dan asisten yang sah; Asisten dan Praktikan ditolak', async () => {
    await siapkanDataAkses();
    const dbAslab = context(UID_ASLAB);
    const dbAsisten = context(UID_ASISTEN_A);
    const dbPraktikan = context(UID_PRAKTIKAN_A);

    await assertSucceeds(setDoc(doc(dbAslab, 'kelas', 'kelas-baru'), {
        ...dataKelas(UID_ASISTEN_A),
        dibuatPada: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(dbAslab, 'kelas', 'kelas-asisten-palsu'), {
        ...dataKelas(UID_PRAKTIKAN_A),
        dibuatPada: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(dbAsisten, 'kelas', 'kelas-asisten'), {
        ...dataKelas(UID_ASISTEN_A),
        dibuatPada: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(dbPraktikan, 'kelas', 'kelas-praktikan'), {
        ...dataKelas(UID_PRAKTIKAN_A),
        dibuatPada: serverTimestamp(),
    }));
});

test('ACC-RULE-03: kelas hanya dapat diarsipkan satu arah oleh pemilik', async () => {
    await siapkanDataAkses();
    const dbAsisten = context(UID_ASISTEN_A);

    await assertSucceeds(updateDoc(doc(dbAsisten, 'kelas', 'kelas-a'), { diarsipkan: true }));
    await assertFails(updateDoc(doc(dbAsisten, 'kelas', 'kelas-a'), { diarsipkan: false }));
    await assertFails(updateDoc(doc(context(UID_ASISTEN_A), 'kelas', 'kelas-b'), {
        namaPraktikum: 'Diubah pihak lain',
    }));
});

test('ACC-RULE-04: praktikan membaca kelasnya melalui keanggotaan, bukan kelas lain', async () => {
    await siapkanDataAkses();
    const db = context(UID_PRAKTIKAN_A);

    await assertSucceeds(getDoc(doc(db, 'kelas', 'kelas-a')));
    await assertFails(getDoc(doc(db, 'kelas', 'kelas-b')));
});

test('ACC-RULE-04A: query kelas Asisten wajib dibatasi ke kelas yang ditugaskan', async () => {
    await siapkanDataAkses();
    const dbAsisten = context(UID_ASISTEN_A);
    const milikSendiri = await getDocs(query(
        collection(dbAsisten, 'kelas'),
        where('asistenUid', '==', UID_ASISTEN_A),
    ));
    assert.deepEqual(milikSendiri.docs.map((snap) => snap.id).sort(), ['kelas-a', 'kelas-arsip']);
    await assertFails(getDocs(collection(dbAsisten, 'kelas')));
    await assertFails(getDocs(query(collection(dbAsisten, 'kelas'), where('asistenUid', '==', UID_ASISTEN_B))));
    assert.equal((await getDocs(collection(context(UID_ASLAB), 'kelas'))).size, 3);
});

test('ACC-RULE-04B: Asisten hanya dapat membaca sesi dari kelas tugasnya', async () => {
    await siapkanDataAkses();
    const dbAsisten = context(UID_ASISTEN_A);
    const own = await getDocs(query(
        collection(dbAsisten, 'sesi'),
        where('kelasId', '==', 'kelas-a'),
        where('diarsipkan', '==', false),
        orderBy('waktuMulai', 'asc'),
    ));
    assert.ok(own.size > 0);
    await assertFails(getDocs(query(
        collection(dbAsisten, 'sesi'),
        where('kelasId', '==', 'kelas-b'),
        where('diarsipkan', '==', false),
    )));
    await assertFails(getDocs(query(
        collection(dbAsisten, 'sesi'),
        where('labId', '==', 'lab-a'),
        where('diarsipkan', '==', false),
    )));
    assert.ok((await getDocs(query(
        collection(context(UID_ASLAB), 'sesi'),
        where('diarsipkan', '==', false),
    ))).size > 0);
    assert.ok((await getDocs(query(
        collection(dbAsisten, 'keanggotaan'),
        where('kelasId', '==', 'kelas-a'),
    ))).size > 0);
});

test('ACC-RULE-04C: mapping kode peserta tidak dapat dibaca atau ditulis langsung dari client', async () => {
    await siapkanDataAkses();
    await assertFails(getDoc(doc(context(UID_PRAKTIKAN_A), 'kodePeserta', 'PRAK0001')));
    await assertFails(getDoc(doc(context(UID_ASISTEN_A), 'kodePeserta', 'ASIS0001')));
    await assertFails(getDoc(doc(context(UID_ASLAB), 'kodePeserta', 'ASLB0001')));
    await assertFails(getDocs(collection(context(UID_ASISTEN_A), 'kodePeserta')));
    await assertFails(getDocs(collection(context(UID_ASLAB), 'kodePeserta')));
    await assertFails(getDocs(collection(context(UID_PRAKTIKAN_A), 'kodePeserta')));
    await assertFails(setDoc(doc(context(UID_ASLAB), 'kodePeserta', 'BARU0001'), {
        uid: UID_PRAKTIKAN_BARU,
        nama: 'Praktikan Baru',
        nim: UID_PRAKTIKAN_BARU,
    }));
});

test('ACC-RULE-04D: Aslab dapat membaca roster kelas dan sesi dengan query dashboard', async () => {
    await siapkanDataAkses();
    const dbAslab = context(UID_ASLAB);

    const roster = await assertSucceeds(getDocs(query(
        collection(dbAslab, 'keanggotaan'),
        where('kelasId', '==', 'kelas-a'),
    )));
    assert.equal(roster.size, 2);

    const awalPeriode = Timestamp.fromDate(new Date('2026-11-14T09:00:00.000Z'));
    const akhirPeriode = Timestamp.fromDate(new Date('2026-11-14T10:00:00.000Z'));
    const sesi = await assertSucceeds(getDocs(query(
        collection(dbAslab, 'sesi'),
        where('kelasId', '==', 'kelas-a'),
        where('diarsipkan', '==', false),
        where('waktuMulai', '>=', awalPeriode),
        where('waktuMulai', '<=', akhirPeriode),
        orderBy('waktuMulai', 'asc'),
    )));
    assert.equal(sesi.size, 2);
    assert.deepEqual(
        sesi.docs.map((snap) => snap.data().kelasId),
        ['kelas-a', 'kelas-a'],
    );
});

test('ACC-RULE-05: roster kelas dibatasi pada pemilik dan praktikan hanya membaca keanggotaan aktifnya', async () => {
    await siapkanDataAkses();
    const dbAsisten = context(UID_ASISTEN_A);
    const dbPraktikan = context(UID_PRAKTIKAN_A);

    const roster = await getDocs(query(
        collection(dbAsisten, 'keanggotaan'),
        where('kelasId', '==', 'kelas-a'),
    ));
    assert.equal(roster.size, 2);
    await assertFails(getDocs(query(
        collection(context(UID_ASISTEN_B), 'keanggotaan'),
        where('kelasId', '==', 'kelas-a'),
    )));
    const anggotaAktif = await getDocs(query(
        collection(dbPraktikan, 'keanggotaan'),
        where('uid', '==', UID_PRAKTIKAN_A),
        where('status', '==', 'AKTIF'),
    ));
    assert.equal(anggotaAktif.size, 1);
    await assertFails(getDocs(query(
        collection(dbPraktikan, 'keanggotaan'),
        where('uid', '==', UID_PRAKTIKAN_A),
    )));
});

test('ACC-RULE-05A: Asisten dapat membaca semua kelas tugasnya melalui asistenUids, tetapi bukan kelas lain', async () => {
    await siapkanDataAkses();
    await testEnv.withSecurityRulesDisabled(async (contextAdmin) => {
        const db = contextAdmin.firestore();
        await Promise.all([
            setDoc(doc(db, 'kelas', 'kelas-c'), {
                ...dataKelas(UID_ASISTEN_B, true),
                asistenUids: [UID_ASISTEN_A],
            }),
            setDoc(doc(db, 'keanggotaan', `kelas-c_${UID_PRAKTIKAN_A}`), {
                kelasId: 'kelas-c', uid: UID_PRAKTIKAN_A,
                nama: 'Praktikan A', nim: UID_PRAKTIKAN_A, status: 'AKTIF',
            }),
            setDoc(doc(db, 'sesi', 'sesi-c'), dataSesi('kelas-c', {
                statusSesi: 'DITUTUP', diarsipkan: true,
            })),
        ]);
    });

    const dbAsistenA = context(UID_ASISTEN_A);
    const daftarKelasTugasTambahan = await getDocs(query(
        collection(dbAsistenA, 'kelas'),
        where('asistenUids', 'array-contains', UID_ASISTEN_A),
    ));
    assert.deepEqual(daftarKelasTugasTambahan.docs.map((snap) => snap.id), ['kelas-c']);
    await assertSucceeds(getDoc(doc(dbAsistenA, 'kelas', 'kelas-c')));
    assert.equal((await getDocs(query(
        collection(dbAsistenA, 'keanggotaan'),
        where('kelasId', '==', 'kelas-c'),
    ))).size, 1);
    assert.equal((await getDocs(query(
        collection(dbAsistenA, 'sesi'),
        where('kelasId', '==', 'kelas-c'),
        where('diarsipkan', '==', true),
    ))).size, 1);

    const dbAsistenB = context(UID_ASISTEN_B);
    await assertFails(getDocs(query(
        collection(dbAsistenB, 'keanggotaan'),
        where('kelasId', '==', 'kelas-a'),
    )));
    await assertFails(getDocs(query(
        collection(dbAsistenB, 'sesi'),
        where('kelasId', '==', 'kelas-a'),
    )));
    await assertFails(getDocs(collection(dbAsistenA, 'keanggotaan')));
    await assertFails(getDocs(collection(dbAsistenA, 'sesi')));

    const dbAslab = context(UID_ASLAB);
    assert.ok((await getDocs(collection(dbAslab, 'kelas'))).size >= 4);
    assert.ok((await getDocs(collection(dbAslab, 'keanggotaan'))).size >= 5);
    assert.ok((await getDocs(collection(dbAslab, 'sesi'))).size >= 5);
});

test('ACC-RULE-06: Asisten tidak dapat membuat keanggotaan meski pemilik kelas dan data valid', async () => {
    await siapkanDataAkses();
    await tutupSesiFixtureKelasA();
    const db = context(UID_ASISTEN_A);

    await assertFails(tambahAnggotaComGuard(
        db,
        'kelas-a',
        UID_PRAKTIKAN_BARU,
        'Praktikan Baru',
        UID_PRAKTIKAN_BARU,
    ));
    await assertFails(setDoc(doc(db, 'keanggotaan', `kelas-b_${UID_PRAKTIKAN_BARU}`), {
        kelasId: 'kelas-b', uid: UID_PRAKTIKAN_BARU,
        nama: 'Praktikan Baru', nim: UID_PRAKTIKAN_BARU, status: 'AKTIF',
    }));
    await assertFails(setDoc(doc(db, 'keanggotaan', `kelas-a_${UID_PRAKTIKAN_BARU}`), {
        kelasId: 'kelas-a', uid: UID_PRAKTIKAN_BARU,
        nama: 'Nama Palsu', nim: UID_PRAKTIKAN_BARU, status: 'AKTIF',
    }));
});

test('ACC-RULE-07: Asisten tidak dapat mengubah status keanggotaan', async () => {
    await siapkanDataAkses();
    await tutupSesiFixtureKelasA();
    const db = context(UID_ASISTEN_A);

    await assertFails(ubahStatusAnggotaComGuard(db, 'kelas-a', UID_PRAKTIKAN_B, 'AKTIF'));
    await assertFails(updateDoc(doc(db, 'keanggotaan', `kelas-a_${UID_PRAKTIKAN_B}`), {
        status: 'AKTIF', nama: 'Nama diubah',
    }));
    await assertFails(updateDoc(doc(context(UID_ASISTEN_B), 'keanggotaan', `kelas-a_${UID_PRAKTIKAN_B}`), {
        status: 'NONAKTIF',
    }));
});

test('ACC-RULE-08: jadwal hanya menampilkan sesi kelas milik asisten atau kelas aktif praktikan', async () => {
    await siapkanDataAkses();
    const dbAsisten = context(UID_ASISTEN_A);
    const dbPraktikan = context(UID_PRAKTIKAN_A);

    const sesiAsisten = await getDocs(query(
        collection(dbAsisten, 'sesi'),
        where('kelasId', '==', 'kelas-a'),
        where('diarsipkan', '==', false),
        orderBy('waktuMulai', 'asc'),
    ));
    assert.ok(sesiAsisten.size >= 1);
    const sesiPraktikan = await getDocs(query(
        collection(dbPraktikan, 'sesi'),
        where('kelasId', '==', 'kelas-a'),
        where('diarsipkan', '==', false),
        orderBy('waktuMulai', 'asc'),
    ));
    assert.ok(sesiPraktikan.size >= 1);
    await assertFails(getDocs(query(
        collection(dbPraktikan, 'sesi'),
        where('kelasId', '==', 'kelas-b'),
        where('diarsipkan', '==', false),
    )));
});

test('ACC-RULE-14: legacy keanggotaan tanpa status tidak dapat diaktifkan oleh client', async () => {
    await siapkanDataAkses();
    await tutupSesiFixtureKelasA();
    const idAnggota = `kelas-a_${UID_PRAKTIKAN_BARU}`;
    await testEnv.withSecurityRulesDisabled(async (admin) => {
        await setDoc(doc(admin.firestore(), 'keanggotaan', idAnggota), {
            kelasId: 'kelas-a', uid: UID_PRAKTIKAN_BARU,
            nama: 'Praktikan Baru', nim: UID_PRAKTIKAN_BARU,
        });
    });

    const dbPraktikan = context(UID_PRAKTIKAN_BARU);
    const anggotaAktif = query(
        collection(dbPraktikan, 'keanggotaan'),
        where('uid', '==', UID_PRAKTIKAN_BARU),
        where('status', '==', 'AKTIF'),
    );
    assert.equal((await getDocs(anggotaAktif)).empty, true);

    await assertFails(updateDoc(doc(dbPraktikan, 'keanggotaan', idAnggota), { status: 'AKTIF' }));
    await assertFails(updateDoc(doc(context(UID_ASISTEN_B), 'keanggotaan', idAnggota), { status: 'AKTIF' }));
    await assertFails(updateDoc(doc(context(UID_ASISTEN_A), 'keanggotaan', idAnggota), { status: 'AKTIF' }));
    assert.equal((await getDocs(anggotaAktif)).empty, true);
});

test('ACC-RULE-09: sesi dibuat bersama QR oleh Aslab (asisten ditolak), sementara transisi status dan lock ditolak dari client', async () => {
    await siapkanDataAkses();
    await tutupSesiFixtureKelasA();
    const dbAsisten = context(UID_ASISTEN_A);
    const batchAsisten = writeBatch(dbAsisten);
    batchAsisten.set(doc(dbAsisten, 'sesi', 'sesi-asisten'), dataSesi('kelas-a', {
        statusSesi: 'BELUM_DIBUKA',
    }));
    batchAsisten.set(doc(dbAsisten, 'sesi', 'sesi-asisten', 'rahasia', 'qr'), { kodeQr: KODE_QR });
    await assertFails(batchAsisten.commit());

    const dbAslab = context(UID_ASLAB);
    const batchAslab = writeBatch(dbAslab);
    batchAslab.set(doc(dbAslab, 'sesi', 'sesi-baru'), dataSesi('kelas-a', {
        statusSesi: 'BELUM_DIBUKA',
    }));
    batchAslab.set(doc(dbAslab, 'sesi', 'sesi-baru', 'rahasia', 'qr'), { kodeQr: KODE_QR });
    await assertSucceeds(batchAslab.commit());

    const guardRef = doc(dbAsisten, 'sessionMembershipGuards', 'kelas-a');
    const buka = writeBatch(dbAsisten);
    buka.update(doc(dbAsisten, 'sesi', 'sesi-baru'), { statusSesi: 'DIBUKA' });
    buka.set(guardRef, { kelasId: 'kelas-a', revision: 1, activeSesiId: 'sesi-baru' });
    buka.set(doc(dbAsisten, 'activeSessionLocks', UID_ASISTEN_A), {
        uid: UID_ASISTEN_A, peran: 'ASISTEN', sesiId: 'sesi-baru', kelasId: 'kelas-a',
    });
    buka.set(doc(dbAsisten, 'activeSessionLocks', UID_PRAKTIKAN_A), {
        uid: UID_PRAKTIKAN_A, peran: 'PRAKTIKAN', sesiId: 'sesi-baru', kelasId: 'kelas-a',
    });
    await assertFails(buka.commit());

    await assertFails(updateDoc(doc(dbAsisten, 'sesi', 'sesi-baru'), {
        statusSesi: 'DIBUKA',
    }));
    await assertFails(updateDoc(doc(dbAsisten, 'sesi', 'sesi-a'), {
        statusSesi: 'DITUTUP',
    }));
});

test('ACC-RULE-10: praktikan tidak dapat membaca QR rahasia sesi', async () => {
    await siapkanDataAkses();

    await assertSucceeds(getDoc(doc(context(UID_ASISTEN_A), 'sesi', 'sesi-a', 'rahasia', 'qr')));
    await assertFails(getDoc(doc(context(UID_PRAKTIKAN_A), 'sesi', 'sesi-a', 'rahasia', 'qr')));
});

test('ACC-RULE-11: riwayat presensi hanya dapat dibaca pemilik atau asisten kelas asal', async () => {
    await siapkanDataAkses();
    const dbPraktikan = context(UID_PRAKTIKAN_A);
    const dbAsisten = context(UID_ASISTEN_A);

    const riwayat = await getDocs(query(
        collection(dbPraktikan, 'presensi'),
        where('uid', '==', UID_PRAKTIKAN_A),
    ));
    assert.equal(riwayat.size, 1);
    await assertFails(getDocs(query(
        collection(dbPraktikan, 'presensi'),
        where('uid', '==', UID_PRAKTIKAN_B),
    )));
    await assertSucceeds(getDoc(doc(dbAsisten, 'presensi', `sesi-lama_${UID_PRAKTIKAN_A}`)));
    await assertSucceeds(getDocs(query(
        collection(dbAsisten, 'presensi'),
        where('sesiId', '==', 'sesi-lama'),
    )));
    await assertFails(getDocs(query(
        collection(context(UID_ASISTEN_A), 'presensi'),
        where('sesiId', '==', 'sesi-b'),
    )));
    await assertSucceeds(getDoc(doc(dbPraktikan, 'sesi', 'sesi-lama')));
});

test('ACC-RULE-12: presensi tidak dapat dibuat, diubah, atau dihapus langsung dari client', async () => {
    await siapkanDataAkses();
    const db = context(UID_PRAKTIKAN_A);
    const presensiBaruRef = doc(db, 'presensi', `sesi-a_${UID_PRAKTIKAN_A}`);
    const presensiLamaRef = doc(db, 'presensi', `sesi-lama_${UID_PRAKTIKAN_A}`);

    await assertFails(setDoc(presensiBaruRef, {
        sesiId: 'sesi-a', kelasId: 'kelas-a', uid: UID_PRAKTIKAN_A,
        waktuHadir: serverTimestamp(), kodeQr: 'kode-salah',
    }));
    await assertFails(setDoc(presensiBaruRef, {
        sesiId: 'sesi-a', kelasId: 'kelas-a', uid: UID_PRAKTIKAN_A,
        waktuHadir: serverTimestamp(), kodeQr: KODE_QR,
    }));
    await assertFails(updateDoc(presensiLamaRef, { uid: UID_PRAKTIKAN_B }));
    await assertFails(deleteDoc(presensiLamaRef));
});

test('ACC-RULE-13: sesi lama dapat dibaca dari riwayat walau arsip atau keanggotaan nonaktif', async () => {
    await siapkanDataAkses();
    const db = context(UID_PRAKTIKAN_A);

    await assertSucceeds(getDoc(doc(db, 'sesi', 'sesi-lama')));
    await assertFails(getDoc(doc(db, 'sesi', 'sesi-b')));
    await assertFails(getDocs(query(
        collection(db, 'sesi'),
        where('kelasId', '==', 'kelas-arsip'),
        where('diarsipkan', '==', false),
    )));
});
