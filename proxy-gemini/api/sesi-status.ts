import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { randomBytes } from 'node:crypto';
import { firebaseAdminApp } from '../firebase-admin-app.js';

export const MAKS_PRAKTIKAN_PER_SESI = 450;

function timestampMs(nilai: unknown): number | null {
  if (nilai instanceof Date) return Number.isFinite(nilai.getTime()) ? nilai.getTime() : null;
  if (nilai && typeof nilai === 'object') {
    const kandidat = nilai as { toMillis?: () => number; toDate?: () => Date };
    if (typeof kandidat.toMillis === 'function') {
      const ms = kandidat.toMillis();
      return Number.isFinite(ms) ? ms : null;
    }
    if (typeof kandidat.toDate === 'function') {
      const date = kandidat.toDate();
      return Number.isFinite(date.getTime()) ? date.getTime() : null;
    }
  }
  return null;
}

function menitWaktuJakarta(timestamp: number): number {
  const bagian = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(new Date(timestamp));

  const jam = Number(bagian.find((item) => item.type === 'hour')?.value);
  const menit = Number(bagian.find((item) => item.type === 'minute')?.value);
  return jam * 60 + menit;
}

const ALFABET_EVENT_ID =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const PANJANG_EVENT_ID = 20;

export type AksiSesiStatus = 'BUKA' | 'TUTUP';

export type AlasanGagalSesiStatus =
  | 'BELUM_DIBUKA'
  | 'SUDAH_DITUTUP'
  | 'DATA_TIDAK_DITEMUKAN'
  | 'TIDAK_BERWENANG'
  | 'INPUT_TIDAK_VALID'
  | 'DATA_DIARSIPKAN'
  | 'PROFIL_BELUM_LENGKAP'
  | 'AUTENTIKASI_GAGAL'
  | 'JARINGAN'
  | 'TIMEOUT'
  | 'RESPONS_TIDAK_VALID'
  | 'TIDAK_DIKENAL';

export interface SesiStatusPayload {
  sesiId: string;
  aksi: AksiSesiStatus;
}

export interface SesiStatusResponse {
  sesiId: string;
  kelasId: string;
  statusSesi: 'DIBUKA' | 'DITUTUP';
  jumlahLockPraktikan: number;
}

export interface DependensiSesiStatus {
  verifikasiToken: (token: string) => Promise<{ uid: string }>;
  ubahStatusSesi: (
    uid: string,
    payload: SesiStatusPayload,
  ) => Promise<SesiStatusResponse>;
}

export class SesiStatusError extends Error {
  constructor(
    readonly status: number,
    readonly alasan: AlasanGagalSesiStatus,
    message: string,
  ) {
    super(message);
    this.name = 'SesiStatusError';
  }
}

function adalahObjek(nilai: unknown): nilai is Record<string, unknown> {
  return typeof nilai === 'object' && nilai !== null && !Array.isArray(nilai);
}

function tokenDariHeader(authorization: string | null): string | null {
  const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] ?? null;
}

function respons(
  status: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', ...headers },
  });
}

function idDokumenValid(nilai: unknown): nilai is string {
  return (
    typeof nilai === 'string' &&
    nilai.trim().length > 0 &&
    nilai.trim() === nilai &&
    nilai.length <= 256 &&
    !nilai.includes('/') &&
    nilai !== '.' &&
    nilai !== '..'
  );
}

export function buatIdEventNotifikasi(): string {
  const batasUnbiased = 248; // 62 * 4
  let hasil = '';

  while (hasil.length < PANJANG_EVENT_ID) {
    const bytes = randomBytes(PANJANG_EVENT_ID * 2);
    for (const byte of bytes) {
      if (byte >= batasUnbiased) continue;
      hasil += ALFABET_EVENT_ID[byte % ALFABET_EVENT_ID.length];
      if (hasil.length === PANJANG_EVENT_ID) break;
    }
  }

  return hasil;
}

export function asistenDitugaskanPadaKelas(
  kelasData: Record<string, unknown>,
  uid: string,
): boolean {
  if (kelasData.asistenUid === uid) return true;
  return (
    Array.isArray(kelasData.asistenUids) &&
    kelasData.asistenUids.includes(uid)
  );
}

function bacaRevisiGuard(data: Record<string, unknown> | undefined): number {
  if (!data) return 0;
  const nilai = data.revision;
  return typeof nilai === 'number' && Number.isInteger(nilai) && nilai >= 1
    ? nilai
    : -1;
}

function bacaSesiAktifGuard(
  data: Record<string, unknown> | undefined,
): string | null | undefined {
  if (!data) return null;
  const nilai = data.activeSesiId;
  return nilai === null || typeof nilai === 'string' ? nilai : undefined;
}

const KUNCI_PAYLOAD = new Set(['sesiId', 'aksi']);

export function bacaPayloadSesiStatus(
  body: unknown,
): SesiStatusPayload | null {
  if (!adalahObjek(body)) {
    return null;
  }

  const keys = Object.keys(body);
  if (
    keys.length !== KUNCI_PAYLOAD.size ||
    keys.some((key) => !KUNCI_PAYLOAD.has(key))
  ) {
    return null;
  }

  if (typeof body.sesiId !== 'string') {
    return null;
  }

  const sesiId = body.sesiId.trim();
  if (!idDokumenValid(sesiId)) {
    return null;
  }

  if (body.aksi !== 'BUKA' && body.aksi !== 'TUTUP') {
    return null;
  }

  return {
    sesiId,
    aksi: body.aksi,
  };
}

export async function prosesBukaSesi(
  db: Firestore,
  uid: string,
  sesiId: string,
  waktuServerMs: number = Date.now(),
): Promise<SesiStatusResponse> {
  const penggunaRef = db.collection('pengguna').doc(uid);
  const sesiRef = db.collection('sesi').doc(sesiId);

  return db.runTransaction(async (tx) => {
    const [penggunaSnap, sesiSnap] = await Promise.all([
      tx.get(penggunaRef),
      tx.get(sesiRef),
    ]);

    if (!penggunaSnap.exists) {
      throw new SesiStatusError(
        403,
        'PROFIL_BELUM_LENGKAP',
        'Profil pengguna belum lengkap.',
      );
    }

    if (penggunaSnap.data()?.peran !== 'ASISTEN') {
      throw new SesiStatusError(
        403,
        'TIDAK_BERWENANG',
        'Hanya asisten yang dapat mengelola sesi.',
      );
    }

    if (!sesiSnap.exists) {
      throw new SesiStatusError(
        404,
        'DATA_TIDAK_DITEMUKAN',
        'Sesi tidak ditemukan.',
      );
    }

    const sesiData = sesiSnap.data() ?? {};
    const waktuMulaiMs = timestampMs(sesiData.waktuMulai);
    const waktuSelesaiMs = timestampMs(sesiData.waktuSelesai);

    if (
      waktuMulaiMs === null ||
      (waktuSelesaiMs !== null && waktuSelesaiMs <= waktuMulaiMs)
    ) {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        'Jadwal sesi belum lengkap atau tidak valid. Minta Aslab memperbaiki jadwal.',
      );
    }

    const menitMulai = menitWaktuJakarta(waktuMulaiMs);
    const menitSelesai = menitWaktuJakarta(waktuSelesaiMs);
    const durasiMs = waktuSelesaiMs - waktuMulaiMs;

    if (
      menitMulai < 480 ||
      menitMulai > 1080 ||
      menitSelesai > 1200 ||
      durasiMs > 120 * 60 * 1000
    ) {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        'Jadwal sesi harus dimulai pukul 08.00–18.00 WIB, berakhir paling lambat pukul 20.00 WIB, dan berdurasi maksimal 2 jam.',
      );
    }
    if (waktuServerMs < waktuMulaiMs) {
      throw new SesiStatusError(
        409,
        'INPUT_TIDAK_VALID',
        'Sesi belum memasuki waktu mulai yang dijadwalkan.',
      );
    }
    if (waktuSelesaiMs !== null && waktuServerMs >= waktuSelesaiMs) {
      throw new SesiStatusError(
        409,
        'SUDAH_DITUTUP',
        'Waktu sesi sudah berakhir dan tidak dapat dibuka.',
      );
    }
    const kelasId =
      typeof sesiData.kelasId === 'string' ? sesiData.kelasId.trim() : '';

    if (!idDokumenValid(kelasId)) {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        'Kelas sesi tidak valid.',
      );
    }

    const kelasRef = db.collection('kelas').doc(kelasId);
    const guardRef = db.collection('sessionMembershipGuards').doc(kelasId);
    const keanggotaanQuery = db
      .collection('keanggotaan')
      .where('kelasId', '==', kelasId)
      .where('status', '==', 'AKTIF');

    const [kelasSnap, guardSnap, anggotaSnap] = await Promise.all([
      tx.get(kelasRef),
      tx.get(guardRef),
      tx.get(keanggotaanQuery),
    ]);

    if (!kelasSnap.exists) {
      throw new SesiStatusError(
        404,
        'DATA_TIDAK_DITEMUKAN',
        'Kelas tidak ditemukan.',
      );
    }

    const kelasData = kelasSnap.data() ?? {};
    if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
      throw new SesiStatusError(
        403,
        'TIDAK_BERWENANG',
        'Anda bukan asisten pemilik kelas ini.',
      );
    }

    if (kelasData.diarsipkan === true || sesiData.diarsipkan === true) {
      throw new SesiStatusError(
        409,
        'DATA_DIARSIPKAN',
        'Data sudah diarsipkan sehingga sesi tidak dapat dibuka.',
      );
    }

    if (sesiData.statusSesi === 'DITUTUP') {
      throw new SesiStatusError(
        409,
        'SUDAH_DITUTUP',
        'Sesi yang sudah ditutup tidak dapat dibuka kembali.',
      );
    }

    if (sesiData.statusSesi === 'DIBUKA') {
      throw new SesiStatusError(
        409,
        'INPUT_TIDAK_VALID',
        'Sesi sudah dalam status dibuka.',
      );
    }

    if (sesiData.statusSesi !== 'BELUM_DIBUKA') {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        'Status sesi tidak valid.',
      );
    }

    const guardData = guardSnap.exists ? guardSnap.data() : undefined;
    const revisiSebelum = bacaRevisiGuard(guardData);
    const sesiAktifSebelum = bacaSesiAktifGuard(guardData);

    if (revisiSebelum < 0 || sesiAktifSebelum === undefined) {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        'Data pengamanan sesi kelas tidak valid.',
      );
    }

    if (sesiAktifSebelum !== null) {
      throw new SesiStatusError(
        409,
        'INPUT_TIDAK_VALID',
        'Kelas ini masih memiliki sesi aktif. Tutup sesi tersebut sebelum membuka sesi baru.',
      );
    }

    const candidateUidSet = new Set<string>();
    for (const docSnap of anggotaSnap.docs) {
      const anggota = docSnap.data() ?? {};
      if (anggota.status !== 'AKTIF') continue;

      const peranAnggota =
        typeof anggota.peran === 'string'
          ? anggota.peran.trim().toUpperCase()
          : '';
      if (peranAnggota === 'ASISTEN') continue;

      const anggotaUid =
        typeof anggota.uid === 'string' ? anggota.uid.trim() : '';
      if (!idDokumenValid(anggotaUid)) {
        throw new SesiStatusError(
          422,
          'INPUT_TIDAK_VALID',
          'Data keanggotaan kelas tidak valid.',
        );
      }

      if (
        anggotaUid === uid ||
        asistenDitugaskanPadaKelas(kelasData, anggotaUid)
      ) {
        continue;
      }

      candidateUidSet.add(anggotaUid);
    }

    const candidateUids = Array.from(candidateUidSet);
    if (candidateUids.length > MAKS_PRAKTIKAN_PER_SESI) {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        `Jumlah praktikan aktif melebihi batas maksimal ${MAKS_PRAKTIKAN_PER_SESI} peserta per sesi.`,
      );
    }

    const asistenLockRef = db.collection('activeSessionLocks').doc(uid);
    const candidateProfileRefs = candidateUids.map((candidateUid) =>
      db.collection('pengguna').doc(candidateUid),
    );
    const candidateLockRefs = candidateUids.map((candidateUid) =>
      db.collection('activeSessionLocks').doc(candidateUid),
    );

    const [asistenLockSnap, ...candidateSnaps] = await Promise.all([
      tx.get(asistenLockRef),
      ...candidateProfileRefs.map((ref) => tx.get(ref)),
      ...candidateLockRefs.map((ref) => tx.get(ref)),
    ]);

    const profileSnaps = candidateSnaps.slice(0, candidateUids.length);
    const lockSnaps = candidateSnaps.slice(candidateUids.length);

    if (asistenLockSnap.exists) {
      throw new SesiStatusError(
        409,
        'INPUT_TIDAK_VALID',
        'Anda masih memiliki sesi presensi aktif. Tutup sesi tersebut sebelum membuka sesi lain.',
      );
    }

    const verifiedPraktikanUids: string[] = [];
    for (let i = 0; i < candidateUids.length; i += 1) {
      const candidateUid = candidateUids[i];
      const profileSnap = profileSnaps[i];
      const lockSnap = lockSnaps[i];

      const peranProfil = profileSnap.exists
        ? profileSnap.data()?.peran
        : undefined;
      if (peranProfil === 'ASISTEN') {
        continue;
      }

      if (!profileSnap.exists || peranProfil !== 'PRAKTIKAN') {
        throw new SesiStatusError(
          422,
          'INPUT_TIDAK_VALID',
          'Profil praktikan pada keanggotaan kelas tidak valid.',
        );
      }

      if (lockSnap.exists) {
        throw new SesiStatusError(
          409,
          'INPUT_TIDAK_VALID',
          'Satu atau beberapa praktikan di kelas ini masih memiliki sesi aktif lain. Tutup sesi tersebut sebelum membuka sesi baru.',
        );
      }

      verifiedPraktikanUids.push(candidateUid);
    }

    const eventId = buatIdEventNotifikasi();
    const waktuSekarang = Timestamp.fromMillis(waktuServerMs);
    const notifIntentRef = db.collection('notificationIntents').doc(eventId);

    tx.update(sesiRef, {
      statusSesi: 'DIBUKA',
      openedAt: waktuSekarang,
      notificationEventId: eventId,
    });

    tx.set(guardRef, {
      kelasId,
      revision: revisiSebelum + 1,
      activeSesiId: sesiId,
    });

    tx.set(asistenLockRef, {
      uid,
      peran: 'ASISTEN',
      sesiId,
      kelasId,
    });

    for (const praktikanUid of verifiedPraktikanUids) {
      tx.set(db.collection('activeSessionLocks').doc(praktikanUid), {
        uid: praktikanUid,
        peran: 'PRAKTIKAN',
        sesiId,
        kelasId,
      });
    }

    tx.set(notifIntentRef, {
      entityId: sesiId,
      type: 'SESI_DIBUKA',
      createdAt: waktuSekarang,
      nextAttemptAt: waktuSekarang,
    });

    return {
      sesiId,
      kelasId,
      statusSesi: 'DIBUKA',
      jumlahLockPraktikan: verifiedPraktikanUids.length,
    };
  });
}

export async function prosesTutupSesi(
  db: Firestore,
  uid: string,
  sesiId: string,
): Promise<SesiStatusResponse> {
  const penggunaRef = db.collection('pengguna').doc(uid);
  const sesiRef = db.collection('sesi').doc(sesiId);

  return db.runTransaction(async (tx) => {
    const [penggunaSnap, sesiSnap] = await Promise.all([
      tx.get(penggunaRef),
      tx.get(sesiRef),
    ]);

    if (!penggunaSnap.exists) {
      throw new SesiStatusError(
        403,
        'PROFIL_BELUM_LENGKAP',
        'Profil pengguna belum lengkap.',
      );
    }

    if (penggunaSnap.data()?.peran !== 'ASISTEN') {
      throw new SesiStatusError(
        403,
        'TIDAK_BERWENANG',
        'Hanya asisten yang dapat mengelola sesi.',
      );
    }

    if (!sesiSnap.exists) {
      throw new SesiStatusError(
        404,
        'DATA_TIDAK_DITEMUKAN',
        'Sesi tidak ditemukan.',
      );
    }

    const sesiData = sesiSnap.data() ?? {};
    const kelasId =
      typeof sesiData.kelasId === 'string' ? sesiData.kelasId.trim() : '';

    if (!idDokumenValid(kelasId)) {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        'Kelas sesi tidak valid.',
      );
    }

    const kelasRef = db.collection('kelas').doc(kelasId);
    const guardRef = db.collection('sessionMembershipGuards').doc(kelasId);
    const locksQuery = db
      .collection('activeSessionLocks')
      .where('sesiId', '==', sesiId);

    const [kelasSnap, guardSnap, locksSnap] = await Promise.all([
      tx.get(kelasRef),
      tx.get(guardRef),
      tx.get(locksQuery),
    ]);

    if (!kelasSnap.exists) {
      throw new SesiStatusError(
        404,
        'DATA_TIDAK_DITEMUKAN',
        'Kelas tidak ditemukan.',
      );
    }

    const kelasData = kelasSnap.data() ?? {};
    if (!asistenDitugaskanPadaKelas(kelasData, uid)) {
      throw new SesiStatusError(
        403,
        'TIDAK_BERWENANG',
        'Anda bukan asisten pemilik kelas ini.',
      );
    }

    if (sesiData.diarsipkan === true) {
      throw new SesiStatusError(
        409,
        'DATA_DIARSIPKAN',
        'Sesi yang diarsipkan tidak dapat ditutup.',
      );
    }

    if (sesiData.statusSesi === 'DITUTUP') {
      throw new SesiStatusError(
        409,
        'SUDAH_DITUTUP',
        'Sesi sudah ditutup sebelumnya.',
      );
    }

    if (sesiData.statusSesi === 'BELUM_DIBUKA') {
      throw new SesiStatusError(
        409,
        'BELUM_DIBUKA',
        'Sesi belum dibuka sehingga belum dapat ditutup.',
      );
    }

    if (sesiData.statusSesi !== 'DIBUKA') {
      throw new SesiStatusError(
        422,
        'INPUT_TIDAK_VALID',
        'Status sesi tidak valid.',
      );
    }

    const guardData = guardSnap.exists ? guardSnap.data() : undefined;
    const revisiSebelum = bacaRevisiGuard(guardData);
    const sesiAktifSebelum = bacaSesiAktifGuard(guardData);

    if (
      revisiSebelum < 0 ||
      sesiAktifSebelum === undefined ||
      (sesiAktifSebelum !== null && sesiAktifSebelum !== sesiId)
    ) {
      throw new SesiStatusError(
        409,
        'INPUT_TIDAK_VALID',
        'Penanda sesi aktif kelas tidak cocok. Muat ulang sesi sebelum menutupnya.',
      );
    }

    let jumlahLockPraktikan = 0;
    for (const lockDoc of locksSnap.docs) {
      if (lockDoc.data()?.peran === 'PRAKTIKAN') {
        jumlahLockPraktikan += 1;
      }
      tx.delete(lockDoc.ref);
    }

    tx.update(sesiRef, {
      statusSesi: 'DITUTUP',
      closedAt: Timestamp.now(),
    });
    tx.set(guardRef, {
      kelasId,
      revision: revisiSebelum + 1,
      activeSesiId: null,
    });

    return {
      sesiId,
      kelasId,
      statusSesi: 'DITUTUP',
      jumlahLockPraktikan,
    };
  });
}

function petakanErrorServer(error: unknown): {
  status: number;
  alasan: AlasanGagalSesiStatus;
  pesan: string;
} {
  if (error instanceof SesiStatusError) {
    return {
      status: error.status,
      alasan: error.alasan,
      pesan: error.message,
    };
  }

  if (adalahObjek(error)) {
    const kode = String(error.code ?? '').toLowerCase();
    const pesan =
      typeof error.message === 'string' ? error.message.toLowerCase() : '';
    if (
      kode.includes('unavailable') ||
      kode.includes('deadline-exceeded') ||
      pesan.includes('unavailable') ||
      pesan.includes('deadline')
    ) {
      return {
        status: 503,
        alasan: 'JARINGAN',
        pesan: 'Layanan database belum dapat dijangkau. Silakan coba lagi.',
      };
    }
  }

  return {
    status: 500,
    alasan: 'TIDAK_DIKENAL',
    pesan: 'Terjadi kesalahan pada server saat memperbarui status sesi.',
  };
}

export function buatHandlerSesiStatus(
  dependensi: DependensiSesiStatus,
): (request: Request) => Promise<Response> {
  return async (request) => {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204 });
    }

    if (request.method === 'GET') {
      return respons(
        200,
        { ok: true, data: { layanan: 'sesi-status', aktif: true } },
        { 'Cache-Control': 'no-store' },
      );
    }

    if (request.method !== 'POST') {
      return respons(
        405,
        {
          ok: false,
          alasan: 'INPUT_TIDAK_VALID',
          pesan: 'Gunakan metode GET atau POST.',
        },
        { Allow: 'GET, POST' },
      );
    }

    const token = tokenDariHeader(request.headers.get('authorization'));
    if (!token) {
      return respons(401, {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Firebase ID token diperlukan.',
      });
    }

    let isi: unknown;
    try {
      isi = await request.json();
    } catch {
      return respons(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'Body harus berupa JSON yang valid.',
      });
    }

    const payload = bacaPayloadSesiStatus(isi);
    if (!payload) {
      return respons(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'ID sesi atau aksi perubahan status tidak valid.',
      });
    }

    let uid: string;
    try {
      const verified = await dependensi.verifikasiToken(token);
      uid = typeof verified?.uid === 'string' ? verified.uid.trim() : '';
      if (!uid) {
        return respons(401, {
          ok: false,
          alasan: 'AUTENTIKASI_GAGAL',
          pesan: 'Firebase ID token tidak valid.',
        });
      }
    } catch {
      return respons(401, {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Firebase ID token tidak valid atau kedaluwarsa.',
      });
    }

    try {
      const hasil = await dependensi.ubahStatusSesi(uid, payload);
      return respons(200, { ok: true, data: hasil });
    } catch (error) {
      const mapped = petakanErrorServer(error);
      return respons(mapped.status, {
        ok: false,
        alasan: mapped.alasan,
        pesan: mapped.pesan,
      });
    }
  };
}

function buatHandlerProduksi(): (request: Request) => Promise<Response> {
  const app = firebaseAdminApp('hadirin-sesi-status-proxy');
  const auth = getAuth(app);
  const db = getFirestore(app);

  return buatHandlerSesiStatus({
    verifikasiToken: async (token) => {
      const decoded = await auth.verifyIdToken(token);
      return { uid: decoded.uid };
    },
    ubahStatusSesi: (uid, payload) =>
      payload.aksi === 'BUKA'
        ? prosesBukaSesi(db, uid, payload.sesiId)
        : prosesTutupSesi(db, uid, payload.sesiId),
  });
}

let handlerProduksi: ((request: Request) => Promise<Response>) | null = null;

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      handlerProduksi ??= buatHandlerProduksi();
      return await handlerProduksi(request);
    } catch {
      return respons(503, {
        ok: false,
        alasan: 'JARINGAN',
        pesan: 'Layanan status sesi belum dikonfigurasi dengan benar.',
      });
    }
  },
};