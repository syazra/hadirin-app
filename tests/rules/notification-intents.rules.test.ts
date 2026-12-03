import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { after, before, beforeEach, test } from 'node:test';
import {
  assertFails, assertSucceeds, initializeTestEnvironment, type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  deleteDoc, doc, getDoc, serverTimestamp, setDoc, updateDoc, writeBatch,
} from 'firebase/firestore';

const OPEN_EVENT = 'OpenSessionEvent0001';
const EDIT_EVENT = 'EditScheduleEvent001';
const APPROVE_EVENT = 'ApproveIzinEvent0001';
const REJECT_EVENT = 'RejectIzinEvent00001';
let env: RulesTestEnvironment;

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-hadirin-notification-intents',
    firestore: {
      host: '127.0.0.1', port: 8080,
      rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'),
    },
  });
});
after(async () => env?.cleanup());
beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    const batch = writeBatch(db);
    batch.set(doc(db, 'pengguna/aslab'), { peran: 'ASLAB' });
    batch.set(doc(db, 'pengguna/owner'), { peran: 'ASISTEN' });
    batch.set(doc(db, 'pengguna/stranger'), { peran: 'ASISTEN' });
    batch.set(doc(db, 'pengguna/student'), { peran: 'PRAKTIKAN' });
    batch.set(doc(db, 'kelas/class-1'), { asistenUid: 'owner', diarsipkan: false });
    batch.set(doc(db, 'sesi/session-1'), {
      kelasId: 'class-1', judul: 'Praktikum', lokasi: 'Lab 1', waktuMulai: new Date(1000),
      waktuSelesai: null, statusSesi: 'BELUM_DIBUKA', diarsipkan: false,
    });
    for (const id of ['leave-1', 'leave-2']) {
      batch.set(doc(db, 'izin', id), {
        sesiId: 'session-1', kelasId: 'class-1', uid: 'student',
        statusIzin: 'MENUNGGU', diperiksaOleh: null, waktuPeriksa: null,
      });
    }
    await batch.commit();
  });
});

function asUser(uid = 'owner') {
  return env.authenticatedContext(uid).firestore();
}

async function enableEnforcement() {
  await env.withSecurityRulesDisabled(async context => {
    await setDoc(doc(context.firestore(), 'notificationConfig/runtime'), { requireIntent: true });
  });
}

function intent(entityId: string, type: string, overrides = {}) {
  return { entityId, type, createdAt: serverTimestamp(), nextAttemptAt: serverTimestamp(), ...overrides };
}

function commit(db: ReturnType<typeof asUser>, source: string, eventId: string,
  patch: Record<string, unknown>, event: ReturnType<typeof intent>) {
  const batch = writeBatch(db);
  batch.update(doc(db, source), { ...patch, notificationEventId: eventId });
  batch.set(doc(db, 'notificationIntents', eventId), event);
  return batch.commit();
}

function bukaSesiDenganIntent(db: ReturnType<typeof asUser>, eventId: string) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'sesi/session-1'), {
    statusSesi: 'DIBUKA', notificationEventId: eventId,
  });
  batch.set(doc(db, 'notificationIntents', eventId), intent('session-1', 'SESI_DIBUKA'));
  batch.set(doc(db, 'sessionMembershipGuards/class-1'), {
    kelasId: 'class-1', revision: 1, activeSesiId: 'session-1',
  });
  batch.set(doc(db, 'activeSessionLocks/owner'), {
    uid: 'owner', peran: 'ASISTEN', sesiId: 'session-1', kelasId: 'class-1',
  });
  return batch.commit();
}

function tutupSesi(db: ReturnType<typeof asUser>) {
  const batch = writeBatch(db);
  batch.update(doc(db, 'sesi/session-1'), { statusSesi: 'DITUTUP' });
  batch.update(doc(db, 'sessionMembershipGuards/class-1'), {
    revision: 2, activeSesiId: null,
  });
  batch.delete(doc(db, 'activeSessionLocks/owner'));
  return batch.commit();
}

async function simulasiSesiDibukaBackend() {
  await env.withSecurityRulesDisabled(async context => {
    await updateDoc(doc(context.firestore(), 'sesi/session-1'), {
      statusSesi: 'DIBUKA',
      notificationEventId: OPEN_EVENT,
    });
  });
}

test('compatibility permits old writes, strict rollout enforces linked intents and blocks client SESI_DIBUKA', async () => {
  const dbOwner = asUser();
  const dbAslab = asUser('aslab');
  const sesiAslab = doc(dbAslab, 'sesi/session-1');
  const sesiOwner = doc(dbOwner, 'sesi/session-1');
  await assertSucceeds(updateDoc(sesiAslab, { judul: 'Legacy schedule update' }));
  await enableEnforcement();
  await assertFails(updateDoc(sesiOwner, { statusSesi: 'DIBUKA' }));
  await assertFails(bukaSesiDenganIntent(dbOwner, OPEN_EVENT));
  await assertFails(updateDoc(sesiAslab, { judul: 'Unlinked edit' }));
  await assertFails(commit(dbOwner, 'sesi/session-1', EDIT_EVENT,
    { judul: 'Owner denied' }, intent('session-1', 'JADWAL_BERUBAH')));
  await assertFails(updateDoc(doc(dbOwner, 'izin/leave-1'), {
    statusIzin: 'DISETUJUI', diperiksaOleh: 'owner', waktuPeriksa: serverTimestamp(),
  }));

  await simulasiSesiDibukaBackend();
  // A retained pointer cannot authorize a later legacy update.
  await assertFails(updateDoc(sesiAslab, { judul: 'Pointer reuse' }));
  await assertSucceeds(commit(dbAslab, 'sesi/session-1', EDIT_EVENT,
    { judul: 'Updated' }, intent('session-1', 'JADWAL_BERUBAH')));
  for (const [id, eventId, status] of [
    ['leave-1', APPROVE_EVENT, 'DISETUJUI'], ['leave-2', REJECT_EVENT, 'DITOLAK'],
  ]) {
    await assertSucceeds(commit(dbOwner, `izin/${id}`, eventId, {
      statusIzin: status, diperiksaOleh: 'owner', waktuPeriksa: serverTimestamp(),
    }, intent(id, `IZIN_${status}`)));
  }
  await assertFails(tutupSesi(dbOwner));
  await env.withSecurityRulesDisabled(async context => {
    await updateDoc(doc(context.firestore(), 'sesi/session-1'), { statusSesi: 'DITUTUP' });
  });
  await assertFails(updateDoc(sesiOwner, { diarsipkan: true }));
  await assertSucceeds(updateDoc(sesiAslab, { diarsipkan: true }));
});

test('forged events and unauthorized actors are rejected on both sides of the write', async () => {
  const dbOwner = asUser();
  const dbAslab = asUser('aslab');
  const sesi = 'sesi/session-1';
  const event = intent('session-1', 'SESI_DIBUKA');
  const eventRef = doc(dbAslab, 'notificationIntents', OPEN_EVENT);
  const open = { statusSesi: 'DIBUKA' };
  await assertFails(setDoc(eventRef, event));
  await assertFails(updateDoc(doc(dbOwner, sesi), { ...open, notificationEventId: OPEN_EVENT }));
  for (const forged of [
    intent('another-session', 'JADWAL_BERUBAH'), intent('session-1', 'SESI_DIBUKA'),
    intent('session-1', 'JADWAL_BERUBAH', { nextAttemptAt: new Date() }),
    intent('session-1', 'JADWAL_BERUBAH', { recipientUids: ['student'] }),
    intent('session-1', 'JADWAL_BERUBAH', { state: 'QUEUED' }),
  ]) {
    await assertFails(commit(dbAslab, sesi, EDIT_EVENT, { judul: 'Revisi' }, forged));
  }
  await assertFails(commit(dbAslab, sesi, EDIT_EVENT, { judul: 'Praktikum' },
    intent('session-1', 'JADWAL_BERUBAH')));
  await assertFails(commit(dbOwner, 'izin/leave-1', APPROVE_EVENT,
    { statusIzin: 'DISETUJUI', diperiksaOleh: 'owner', waktuPeriksa: serverTimestamp() },
    intent('leave-1', 'IZIN_DITOLAK')));
  await assertFails(commit(dbAslab, 'izin/leave-1', APPROVE_EVENT,
    { statusIzin: 'DISETUJUI', diperiksaOleh: 'aslab', waktuPeriksa: serverTimestamp() },
    intent('leave-1', 'IZIN_DISETUJUI')));
  await assertFails(commit(dbOwner, sesi, EDIT_EVENT, { judul: 'Revisi' }, intent('session-1', 'JADWAL_BERUBAH')));
  await assertFails(commit(asUser('stranger'), sesi, EDIT_EVENT, { judul: 'Revisi' }, intent('session-1', 'JADWAL_BERUBAH')));
  await assertFails(commit(asUser('student'), sesi, EDIT_EVENT, { judul: 'Revisi' }, intent('session-1', 'JADWAL_BERUBAH')));
  await assertSucceeds(commit(dbAslab, sesi, EDIT_EVENT, { judul: 'Revisi Valid' }, intent('session-1', 'JADWAL_BERUBAH')));
  await assertFails(commit(dbAslab, sesi, EDIT_EVENT, { judul: 'Replay' }, intent('session-1', 'JADWAL_BERUBAH')));
  await assertFails(getDoc(eventRef));
  await assertFails(updateDoc(eventRef, { state: 'COMPLETE' }));
  await assertFails(deleteDoc(eventRef));
  await assertFails(setDoc(doc(dbOwner, 'notificationConfig/runtime'), { requireIntent: false }));
  await assertFails(getDoc(doc(dbOwner, 'notificationConfig/runtime')));
  await assertFails(setDoc(doc(dbOwner, 'notificationConfig/runtime'), { deliveryBackend: 'firebase' }, { merge: true }));
});
