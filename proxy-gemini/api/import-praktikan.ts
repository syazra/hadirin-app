import type { App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { firebaseAdminApp } from '../firebase-admin-app.js';

export interface ItemPraktikanRequest {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
}

export interface DetailGagalItem {
  nomorBaris: number;
  pesan: string;
}

export interface AkunDiprosesItem {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
  passwordDefault: string;
  akunBaru: boolean;
}

const NIM_REGEX = /^[0-9]{6,32}$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAKS_BARIS_PER_REQUEST = 200;

function responsJson(
  status: number,
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

function tokenDariHeader(authorization: string | null): string | null {
  const match = authorization?.match(/^Bearer\s+([^\s]+)$/i);
  return match?.[1] ?? null;
}

function adalahObjek(nilai: unknown): nilai is Record<string, unknown> {
  return typeof nilai === 'object' && nilai !== null && !Array.isArray(nilai);
}

function buatPasswordDefault(nim: string): string {
  return `hadirin${nim}`;
}

function buatHandlerProduksi(): (request: Request) => Promise<Response> {
  const app: App = firebaseAdminApp('hadirin-aslab-provisioning');
  const auth = getAuth(app);
  const db = getFirestore(app);

  return async (request: Request): Promise<Response> => {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204 });
    }

    if (request.method !== 'POST') {
      return responsJson(
        405,
        { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan: 'Gunakan metode POST.' },
        { Allow: 'POST' },
      );
    }

    const token = tokenDariHeader(request.headers.get('authorization'));
    if (!token) {
      return responsJson(401, {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Token otorisasi tidak ditemukan.',
      });
    }

    let uidPemanggil: string;
    try {
      const decoded = await auth.verifyIdToken(token);
      uidPemanggil = decoded.uid;
    } catch {
      return responsJson(401, {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login tidak valid atau kedaluwarsa.',
      });
    }

    let peranPemanggil: string | null = null;
    try {
      const profilSnap = await db.collection('pengguna').doc(uidPemanggil).get();
      peranPemanggil = profilSnap.exists ? String(profilSnap.get('peran') ?? '') : null;
    } catch {
      return responsJson(503, {
        ok: false,
        alasan: 'JARINGAN',
        pesan: 'Profil akun Aslab belum dapat diperiksa. Coba lagi.',
      });
    }

    if (peranPemanggil !== 'ASLAB') {
      return responsJson(403, {
        ok: false,
        alasan: 'TIDAK_BERWENANG',
        pesan: 'Hanya Asisten Laboratorium (Aslab) yang berwenang melakukan import praktikan.',
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'Body request harus berupa JSON yang valid.',
      });
    }

    if (!adalahObjek(body)) {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'Payload request tidak valid.',
      });
    }

    const kelasId = typeof body.kelasId === 'string' ? body.kelasId.trim() : '';
    if (!kelasId || kelasId.includes('/')) {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'ID kelas tujuan wajib diisi dan valid.',
      });
    }

    if (!Array.isArray(body.daftarPraktikan) || body.daftarPraktikan.length === 0) {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'Daftar praktikan tidak boleh kosong.',
      });
    }

    if (body.daftarPraktikan.length > MAKS_BARIS_PER_REQUEST) {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: `Maksimal ${MAKS_BARIS_PER_REQUEST} praktikan per sekali import.`,
      });
    }

    const kelasSnap = await db.collection('kelas').doc(kelasId).get();
    if (!kelasSnap.exists) {
      return responsJson(404, {
        ok: false,
        alasan: 'DATA_TIDAK_DITEMUKAN',
        pesan: 'Kelas praktikum tujuan tidak ditemukan.',
      });
    }

    if (kelasSnap.data()?.diarsipkan === true) {
      return responsJson(400, {
        ok: false,
        alasan: 'DATA_DIARSIPKAN',
        pesan: 'Kelas sudah diarsipkan dan tidak dapat menerima praktikan baru.',
      });
    }

    const daftar = body.daftarPraktikan as ItemPraktikanRequest[];
    let berhasil = 0;
    const detailGagal: DetailGagalItem[] = [];
    const akunDiproses: AkunDiprosesItem[] = [];

    for (const item of daftar) {
      const nomorBaris = Number(item?.nomorBaris ?? 0);
      const nim = String(item?.nim ?? '').trim();
      const nama = String(item?.nama ?? '').trim();
      const email = String(item?.email ?? '').trim().toLowerCase();

      if (!NIM_REGEX.test(nim)) {
        detailGagal.push({ nomorBaris, pesan: `NIM "${nim}" tidak valid.` });
        continue;
      }
      if (!nama || nama.length > 100) {
        detailGagal.push({
          nomorBaris,
          pesan: 'Nama lengkap wajib diisi (maksimal 100 karakter).',
        });
        continue;
      }
      if (!EMAIL_REGEX.test(email)) {
        detailGagal.push({ nomorBaris, pesan: `Format email "${email}" tidak valid.` });
        continue;
      }

      try {
        // Pastikan NIM belum dipakai oleh email lain
        const cekNimSnap = await db
          .collection('pengguna')
          .where('nim', '==', nim)
          .limit(2)
          .get();

        const pemilikNimLain = cekNimSnap.docs.find(
          (docSnap) => String(docSnap.data()?.email ?? '').toLowerCase() !== email,
        );
        if (pemilikNimLain) {
          detailGagal.push({
            nomorBaris,
            pesan: `NIM ${nim} sudah terdaftar dengan email ${pemilikNimLain.data()?.email}.`,
          });
          continue;
        }

        // Cari atau buat akun Firebase Auth
        let uidTarget = '';
        let akunBaru = false;
        const passwordDefault = buatPasswordDefault(nim);

        try {
          const existingAuth = await auth.getUserByEmail(email);
          uidTarget = existingAuth.uid;
        } catch (errAuth: unknown) {
          const code =
            typeof errAuth === 'object' && errAuth !== null && 'code' in errAuth
              ? String((errAuth as { code?: unknown }).code)
              : '';
          if (code === 'auth/user-not-found') {
            const createdUser = await auth.createUser({
              email,
              password: passwordDefault,
              displayName: nama,
            });
            uidTarget = createdUser.uid;
            akunBaru = true;
          } else {
            throw errAuth;
          }
        }

        // Simpan atau validasi profil /pengguna/{uidTarget}
        const penggunaRef = db.collection('pengguna').doc(uidTarget);
        const penggunaSnap = await penggunaRef.get();

        let namaFinal = nama;
        let nimFinal = nim;

        if (!penggunaSnap.exists) {
          await penggunaRef.set({
            nama,
            nim,
            email,
            peran: 'PRAKTIKAN',
            dibuatPada: FieldValue.serverTimestamp(),
          });
        } else {
          const dataProfil = penggunaSnap.data() ?? {};
          if (dataProfil.peran !== 'PRAKTIKAN') {
            detailGagal.push({
              nomorBaris,
              pesan: `Email ${email} terdaftar dengan peran ${dataProfil.peran}, bukan PRAKTIKAN.`,
            });
            continue;
          }
          namaFinal = String(dataProfil.nama ?? nama);
          nimFinal = String(dataProfil.nim ?? nim);
        }

        // Daftarkan atau aktifkan kembali keanggotaan kelas
        const anggotaRef = db
          .collection('keanggotaan')
          .doc(`${kelasId}_${uidTarget}`);
        const anggotaSnap = await anggotaRef.get();

        if (anggotaSnap.exists) {
          if (anggotaSnap.data()?.status === 'AKTIF') {
            detailGagal.push({
              nomorBaris,
              pesan: `Praktikan ${namaFinal} (${nimFinal}) sudah terdaftar aktif di kelas ini.`,
            });
            continue;
          }
          await anggotaRef.update({ status: 'AKTIF' });
        } else {
          await anggotaRef.set({
            kelasId,
            uid: uidTarget,
            nama: namaFinal,
            nim: nimFinal,
            peran: 'PRAKTIKAN',
            status: 'AKTIF',
          });
        }

        berhasil += 1;
        akunDiproses.push({
          nomorBaris,
          nim: nimFinal,
          nama: namaFinal,
          email,
          passwordDefault,
          akunBaru,
        });
      } catch (errBaris) {
        detailGagal.push({
          nomorBaris,
          pesan:
            errBaris instanceof Error
              ? errBaris.message
              : 'Gagal memproses akun praktikan.',
        });
      }
    }

    return responsJson(200, {
      ok: true,
      data: {
        totalDiproses: daftar.length,
        berhasil,
        gagal: detailGagal.length,
        detailGagal,
        akunDiproses,
      },
    });
  };
}

let handlerProduksi: ((request: Request) => Promise<Response>) | null = null;

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      handlerProduksi ??= buatHandlerProduksi();
      return await handlerProduksi(request);
    } catch (error) {
      console.error('[import-praktikan] fatal:', error);
      return responsJson(503, {
        ok: false,
        alasan: 'JARINGAN',
        pesan: 'Layanan import praktikan belum dikonfigurasi dengan benar.',
      });
    }
  },
};