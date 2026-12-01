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

const PROJECT_ID = 'demo-hadirin-auth-pengguna';

let testEnv: RulesTestEnvironment;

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

test('profil baru hanya dapat dibuat oleh Admin SDK, bukan client', async () => {
    const profil = {
        nama: 'Praktikan Baru',
        nim: '1234567890',
        email: 'praktikan@example.com',
        peran: 'PRAKTIKAN',
        dibuatPada: serverTimestamp(),
    };

    await assertFails(
        setDoc(doc(context('praktikan-baru'), 'pengguna', 'praktikan-baru'), profil),
    );
    await assertFails(
        setDoc(doc(context('aslab-baru'), 'pengguna', 'praktikan-baru'), profil),
    );
});

test('pengguna dapat membaca profil sendiri tetapi tidak membuat atau mengubah profil client', async () => {
    const uid = 'pengguna-terdaftar';
    await testEnv.withSecurityRulesDisabled(async (admin) => {
        await setDoc(doc(admin.firestore(), 'pengguna', uid), {
            nama: 'Pengguna Terdaftar',
            nim: '1234567890',
            email: `${uid}@example.com`,
            peran: 'PRAKTIKAN',
            dibuatPada: new Date(),
        });
    });

    const db = context(uid);
    await assertSucceeds(getDoc(doc(db, 'pengguna', uid)));
    await assertFails(setDoc(doc(db, 'pengguna', uid), {
        nama: 'Pengguna Terdaftar',
        nim: '1234567890',
        email: `${uid}@example.com`,
        peran: 'PRAKTIKAN',
        dibuatPada: serverTimestamp(),
    }));
    await assertFails(updateDoc(doc(db, 'pengguna', uid), { nama: 'Nama Diubah' }));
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
        const profil = async (uid: string, peran: string, nama: string) => setDoc(
            doc(db, 'pengguna', uid),
            {
                nama,
                nim: uid,
                email: `${uid}@example.com`,
                peran,
                dibuatPada: new Date('2026-11-14T08:00:00.000Z'),
            },
        );

        await Promise.all([
            profil(UID_ASISTEN_A, 'ASISTEN', 'Asisten A'),
            profil(UID_ASISTEN_B, 'ASISTEN', 'Asisten B'),
            profil(UID_ASLAB, 'ASLAB', 'Aslab A'),
            profil(UID_PRAKTIKAN_A, 'PRAKTIKAN', 'Praktikan A'),
            profil(UID_PRAKTIKAN_B, 'PRAKTIKAN', 'Praktikan B'),
            profil(UID_PRAKTIKAN_BARU, 'PRAKTIKAN', 'Praktikan Baru'),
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

test('ACC-RULE-02: kelas hanya dapat dibuat Aslab bersama keanggotaan asisten yang sah', async () => {
    await siapkanDataAkses();
    const dbAslab = context(UID_ASLAB);
    const dbAsisten = context(UID_ASISTEN_A);
    const dbPraktikan = context(UID_PRAKTIKAN_A);

    const batch = writeBatch(dbAslab);
    batch.set(doc(dbAslab, 'kelas', 'kelas-baru'), {
        ...dataKelas(UID_ASISTEN_A),
        gracePeriodMenit: 15,
        nominalDenda: 5000,
        dibuatPada: serverTimestamp(),
    });
    batch.set(doc(dbAslab, 'keanggotaan', `kelas-baru_${UID_ASISTEN_A}`), {
        kelasId: 'kelas-baru',
        uid: UID_ASISTEN_A,
        nama: 'Asisten A',
        nim: UID_ASISTEN_A,
        peran: 'ASISTEN',
        status: 'AKTIF',
    });
    await assertSucceeds(batch.commit());

    await assertFails(setDoc(doc(dbAslab, 'kelas', 'kelas-tanpa-keanggotaan'), {
        ...dataKelas(UID_ASISTEN_A),
        gracePeriodMenit: 15,
        nominalDenda: 5000,
        dibuatPada: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(dbAsisten, 'kelas', 'kelas-asisten'), {
        ...dataKelas(UID_ASISTEN_A),
        gracePeriodMenit: 15,
        nominalDenda: 5000,
        dibuatPada: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(dbAsisten, 'kelas', 'kelas-palsu'), {
        ...dataKelas(UID_ASISTEN_B),
        gracePeriodMenit: 15,
        nominalDenda: 5000,
        dibuatPada: serverTimestamp(),
    }));
    await assertFails(setDoc(doc(dbPraktikan, 'kelas', 'kelas-praktikan'), {
        ...dataKelas(UID_PRAKTIKAN_A),
        gracePeriodMenit: 15,
        nominalDenda: 5000,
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

test('ACC-RULE-05A: Asisten hanya dapat membaca kelas yang ditugaskan melalui asistenUid', async () => {
    await siapkanDataAkses();
    await testEnv.withSecurityRulesDisabled(async (contextAdmin) => {
        const db = contextAdmin.firestore();
        await Promise.all([
            setDoc(doc(db, 'kelas', 'kelas-c'), {
                ...dataKelas(UID_ASISTEN_A, true),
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
    const daftarKelasTugas = await getDocs(query(
        collection(dbAsistenA, 'kelas'),
        where('asistenUid', '==', UID_ASISTEN_A),
    ));
    assert.deepEqual(
        daftarKelasTugas.docs.map((snap) => snap.id).sort(),
        ['kelas-a', 'kelas-arsip', 'kelas-c'],
    );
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

test('hanya Aslab dapat membuat keanggotaan praktikan; praktikan tidak dapat bergabung sendiri', async () => {
    await siapkanDataAkses();
    const dataAnggota = {
        kelasId: 'kelas-a',
        uid: UID_PRAKTIKAN_BARU,
        nama: 'Praktikan Baru',
        nim: UID_PRAKTIKAN_BARU,
        status: 'AKTIF',
    };

    await assertFails(setDoc(
        doc(context(UID_PRAKTIKAN_BARU), 'keanggotaan', `kelas-a_${UID_PRAKTIKAN_BARU}`),
        dataAnggota,
    ));
    await assertSucceeds(setDoc(
        doc(context(UID_ASLAB), 'keanggotaan', `kelas-a_${UID_PRAKTIKAN_BARU}`),
        dataAnggota,
    ));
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

test('ACC-RULE-09: sesi dibuat bersama QR oleh pemilik, lalu status hanya bergerak maju', async () => {
    await siapkanDataAkses();
    await tutupSesiFixtureKelasA();
    const db = context(UID_ASISTEN_A);
    const batch = writeBatch(db);
    batch.set(doc(db, 'sesi', 'sesi-baru'), dataSesi('kelas-a', {
        statusSesi: 'BELUM_DIBUKA',
    }));
    batch.set(doc(db, 'sesi', 'sesi-baru', 'rahasia', 'qr'), { kodeQr: KODE_QR });
    await assertSucceeds(batch.commit());

    const guardRef = doc(db, 'sessionMembershipGuards', 'kelas-a');
    const buka = writeBatch(db);
    buka.update(doc(db, 'sesi', 'sesi-baru'), { statusSesi: 'DIBUKA' });
    buka.set(guardRef, { kelasId: 'kelas-a', revision: 1, activeSesiId: 'sesi-baru' });
    buka.set(doc(db, 'activeSessionLocks', UID_ASISTEN_A), {
        uid: UID_ASISTEN_A, peran: 'ASISTEN', sesiId: 'sesi-baru', kelasId: 'kelas-a',
    });
    buka.set(doc(db, 'activeSessionLocks', UID_PRAKTIKAN_A), {
        uid: UID_PRAKTIKAN_A, peran: 'PRAKTIKAN', sesiId: 'sesi-baru', kelasId: 'kelas-a',
    });
    await assertSucceeds(buka.commit());

    const tutup = writeBatch(db);
    tutup.update(doc(db, 'sesi', 'sesi-baru'), { statusSesi: 'DITUTUP' });
    tutup.update(guardRef, { revision: 2, activeSesiId: null });
    tutup.delete(doc(db, 'activeSessionLocks', UID_ASISTEN_A));
    tutup.delete(doc(db, 'activeSessionLocks', UID_PRAKTIKAN_A));
    await assertSucceeds(tutup.commit());
    await assertFails(updateDoc(doc(db, 'sesi', 'sesi-baru'), {
        statusSesi: 'DIBUKA',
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

test('ACC-RULE-12: presensi harus memakai QR yang valid dan tidak bisa diubah atau dihapus', async () => {
    await siapkanDataAkses();
    const db = context(UID_PRAKTIKAN_A);
    const presensiRef = doc(db, 'presensi', `sesi-a_${UID_PRAKTIKAN_A}`);

    await assertFails(setDoc(presensiRef, {
        sesiId: 'sesi-a', kelasId: 'kelas-a', uid: UID_PRAKTIKAN_A,
        waktuHadir: serverTimestamp(), kodeQr: 'kode-salah',
    }));
    await assertFails(setDoc(presensiRef, {
        sesiId: 'sesi-a', kelasId: 'kelas-a', uid: UID_PRAKTIKAN_A,
        waktuHadir: serverTimestamp(), kodeQr: KODE_QR,
    }));

    await testEnv.withSecurityRulesDisabled(async (admin) => {
        await setDoc(doc(admin.firestore(), 'presensi', `sesi-a_${UID_PRAKTIKAN_A}`), {
            sesiId: 'sesi-a',
            kelasId: 'kelas-a',
            uid: UID_PRAKTIKAN_A,
            waktuHadir: new Date(),
        });
    });
    await assertSucceeds(getDoc(presensiRef));
    await assertFails(updateDoc(presensiRef, { uid: UID_PRAKTIKAN_B }));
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
