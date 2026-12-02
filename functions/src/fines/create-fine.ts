import { Timestamp, type Firestore } from 'firebase-admin/firestore';
import { EVENT_COLLECTION } from '../notifications/notification-contract.js';
import { notificationJob } from '../notifications/send-notification.js';
import {
  buildDendaTerbitNotification,
  buildTagihanDendaDoc,
  evaluasiKeterlambatan,
  extractKebijakanDenda,
  parseTimestampMs,
  TAGIHAN_DENDA_COLLECTION,
} from './fine-contract.js';

export type HasilProsesDenda =
  | {
      created: true;
      idTagihan: string;
      nominal: number;
      keterlambatanMenit: number;
    }
  | {
      created: false;
      reason:
        | 'PRESENSI_TIDAK_DITEMUKAN'
        | 'DATA_TIDAK_LENGKAP'
        | 'TAGIHAN_SUDAH_ADA'
        | 'IZIN_DISETUJUI'
        | 'TANPA_DENDA'
        | 'WAKTU_TIDAK_TERSEDIA'
        | 'TEPAT_WAKTU';
    };

function nonEmptyString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

/**
 * Safety-net transactional fine processor triggered on `presensi/{presensiId}`
 * creation. Guarantees at most one fine per `{sesiId}_{uid}` even if attendance
 * was recorded through any backend path.
 */
export async function prosesDendaPresensi(
  db: Firestore,
  presensiId: string,
): Promise<HasilProsesDenda> {
  const presensiRef = db.collection('presensi').doc(presensiId);
  const tagihanRef = db.collection(TAGIHAN_DENDA_COLLECTION).doc(presensiId);

  return db.runTransaction(async (tx) => {
    const [presensiSnap, tagihanSnap] = await Promise.all([
      tx.get(presensiRef),
      tx.get(tagihanRef),
    ]);

    if (!presensiSnap.exists) {
      return { created: false, reason: 'PRESENSI_TIDAK_DITEMUKAN' };
    }

    if (tagihanSnap.exists) {
      return { created: false, reason: 'TAGIHAN_SUDAH_ADA' };
    }

    const presensiData = presensiSnap.data() ?? {};
    const sesiId = nonEmptyString(presensiData.sesiId);
    const kelasId = nonEmptyString(presensiData.kelasId);
    const uid = nonEmptyString(presensiData.uid);
    const waktuHadirMs = parseTimestampMs(presensiData.waktuHadir);

    if (!sesiId || !kelasId || !uid || waktuHadirMs === null) {
      return { created: false, reason: 'DATA_TIDAK_LENGKAP' };
    }

    const sesiRef = db.collection('sesi').doc(sesiId);
    const kelasRef = db.collection('kelas').doc(kelasId);
    const penggunaRef = db.collection('pengguna').doc(uid);
    const izinRef = db.collection('izin').doc(`${sesiId}_${uid}`);

    const [sesiSnap, kelasSnap, penggunaSnap, izinSnap] = await Promise.all([
      tx.get(sesiRef),
      tx.get(kelasRef),
      tx.get(penggunaRef),
      tx.get(izinRef),
    ]);

    if (!sesiSnap.exists) {
      return { created: false, reason: 'DATA_TIDAK_LENGKAP' };
    }

    const sesiData = sesiSnap.data() ?? {};
    const kelasData = kelasSnap.exists ? (kelasSnap.data() ?? null) : null;
    const penggunaData = penggunaSnap.exists
      ? (penggunaSnap.data() ?? null)
      : null;

    const labId =
      nonEmptyString(sesiData.labId) ?? nonEmptyString(kelasData?.labId);
    const labSnap = labId
      ? await tx.get(db.collection('laboratorium').doc(labId))
      : null;
    const labData = labSnap?.exists ? (labSnap.data() ?? null) : null;

    let izinDisetujui =
      izinSnap.exists && izinSnap.data()?.statusIzin === 'DISETUJUI';
    if (!izinSnap.exists) {
      const izinQuerySnap = await tx.get(
        db
          .collection('izin')
          .where('sesiId', '==', sesiId)
          .where('uid', '==', uid)
          .limit(5),
      );
      izinDisetujui = izinQuerySnap.docs.some(
        (docItem) => docItem.data()?.statusIzin === 'DISETUJUI',
      );
    }

    const waktuMulaiMs =
      parseTimestampMs(sesiData.openedAt) ??
      parseTimestampMs(sesiData.waktuMulai);
    const kebijakan = extractKebijakanDenda({ kelas: kelasData, lab: labData });

    const evaluasi = evaluasiKeterlambatan({
      waktuHadirMs,
      waktuMulaiMs,
      gracePeriodMenit: kebijakan.gracePeriodMenit,
      nominalDenda: kebijakan.nominalDenda,
      izinDisetujui,
    });

    if (!evaluasi.terlambat) {
      return { created: false, reason: evaluasi.alasan };
    }

    const sekarang = Timestamp.fromMillis(waktuHadirMs);
    const notif = notificationJob(
      buildDendaTerbitNotification({
        idTagihan: presensiId,
        uid,
        nominal: evaluasi.nominalDenda,
        keterlambatanMenit: evaluasi.keterlambatanMenit,
        judulSesi: nonEmptyString(sesiData.judul),
        namaKelas: nonEmptyString(kelasData?.namaPraktikum),
      }),
      sekarang,
    );
    const notifRef = db.collection(EVENT_COLLECTION).doc(notif.eventKey);
    const notifSnap = await tx.get(notifRef);

    const tagihanDoc = buildTagihanDendaDoc({
      idTagihan: presensiId,
      presensiId,
      sesiId,
      kelasId,
      uid,
      asistenUid: nonEmptyString(kelasData?.asistenUid),
      namaMahasiswa: nonEmptyString(penggunaData?.nama),
      nim: nonEmptyString(penggunaData?.nim),
      namaKelas: nonEmptyString(kelasData?.namaPraktikum),
      kodeKelas: nonEmptyString(kelasData?.kodeKelas),
      judulSesi: nonEmptyString(sesiData.judul),
      nominal: evaluasi.nominalDenda,
      keterlambatanMenit: evaluasi.keterlambatanMenit,
      gracePeriodMenit: kebijakan.gracePeriodMenit,
      waktuMulaiSesi: Timestamp.fromMillis(waktuMulaiMs!),
      batasWaktuHadir: Timestamp.fromMillis(evaluasi.batasWaktuMs),
      waktuHadir: sekarang,
      dibuatPada: sekarang,
    });

    tx.set(tagihanRef, tagihanDoc);
    if (!notifSnap.exists) {
      tx.set(notifRef, notif.data);
    }

    return {
      created: true,
      idTagihan: presensiId,
      nominal: evaluasi.nominalDenda,
      keterlambatanMenit: evaluasi.keterlambatanMenit,
    };
  });
}