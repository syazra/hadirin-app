import { getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { prosesDendaPresensi } from './create-fine.js';

if (!getApps().length) initializeApp();

export const processAttendanceFine = onDocumentCreated(
  {
    region: 'asia-southeast2',
    document: 'presensi/{presensiId}',
    minInstances: 0,
    maxInstances: 5,
    concurrency: 1,
    retry: false,
    timeoutSeconds: 60,
  },
  async (event) => {
    await prosesDendaPresensi(getFirestore(), event.params.presensiId);
  },
);
