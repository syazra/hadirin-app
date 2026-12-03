import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';

if (!admin.apps.length) admin.initializeApp();

const db = admin.firestore();

/**
 * Close sessions whose scheduled end has passed.
 * Attendance is independently rejected at the server boundary even between runs.
 */
export async function closeExpiredSessions(
  firestore: admin.firestore.Firestore,
  now: admin.firestore.Timestamp = admin.firestore.Timestamp.now(),
): Promise<void> {
  const expired = await firestore.collection('sesi')
    .where('statusSesi', '==', 'DIBUKA')
    .where('waktuSelesai', '<=', now)
    .limit(100)
    .get();

  for (const item of expired.docs) {
    await firestore.runTransaction(async (tx) => {
      const sesiRef = item.ref;
      const kelasId = String(item.data().kelasId ?? '');
      if (!kelasId) return;

      const guardRef = firestore.collection('sessionMembershipGuards').doc(kelasId);
      const locksQuery = firestore.collection('activeSessionLocks')
        .where('sesiId', '==', item.id);
      const [currentSnap, guardSnap, locksSnap] = await Promise.all([
        tx.get(sesiRef),
        tx.get(guardRef),
        tx.get(locksQuery),
      ]);

      if (!currentSnap.exists || currentSnap.data()?.statusSesi !== 'DIBUKA') return;
      const waktuSelesai = currentSnap.data()?.waktuSelesai;
      if (!waktuSelesai || typeof waktuSelesai.toMillis !== 'function' ||
          waktuSelesai.toMillis() > now.toMillis()) return;

      for (const lock of locksSnap.docs) tx.delete(lock.ref);

      const guard = guardSnap.data() ?? {};
      const revision = Number.isSafeInteger(guard.revision) && guard.revision >= 0
        ? guard.revision + 1
        : 1;
      const activeSesiId = guard.activeSesiId === item.id
        ? null
        : (typeof guard.activeSesiId === 'string' ? guard.activeSesiId : null);

      tx.update(sesiRef, {
        statusSesi: 'DITUTUP',
        closedAt: waktuSelesai,
        ditutupOtomatis: true,
        ditutupPada: now,
      });
      tx.set(guardRef, { kelasId, revision, activeSesiId });
    });
  }
}

export const autoCloseExpiredSessions = onSchedule(
  {
    region: 'asia-southeast2',
    schedule: 'every 1 minutes',
    timeZone: 'Asia/Jakarta',
  },
  () => closeExpiredSessions(db),
);
