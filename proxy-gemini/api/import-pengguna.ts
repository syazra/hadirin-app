import type { App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { firebaseAdminApp } from '../firebase-admin-app.js';

export type PeranTargetImport = 'PRAKTIKAN' | 'ASISTEN';

export interface ItemPenggunaRequest {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
  namaPraktikum?: string;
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
  peran: PeranTargetImport;
  passwordDefault: string;
  akunBaru: boolean;
}

interface InfoKelasTarget {
  idKelas: string;
  namaPraktikum: string;
  diarsipkan: boolean;
  asistenUtama: string;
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

export function buatHandlerImportPengguna(
  auth: ReturnType<typeof getAuth>,
  db: ReturnType<typeof getFirestore>,
): (request: Request) => Promise<Response> {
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
        pesan: 'Hanya Asisten Laboratorium (Aslab) yang berwenang melakukan import pengguna.',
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

    const peranTarget: PeranTargetImport =
      body.peranTarget === 'ASISTEN' ? 'ASISTEN' : 'PRAKTIKAN';

    const daftarMentah = Array.isArray(body.daftarPengguna)
      ? body.daftarPengguna
      : Array.isArray(body.daftarPraktikan)
        ? body.daftarPraktikan
        : null;

    if (!daftarMentah || daftarMentah.length === 0) {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: `Daftar ${peranTarget === 'ASISTEN' ? 'asisten' : 'praktikan'} tidak boleh kosong.`,
      });
    }

    if (daftarMentah.length > MAKS_BARIS_PER_REQUEST) {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: `Maksimal ${MAKS_BARIS_PER_REQUEST} pengguna per sekali import.`,
      });
    }

    const kelasIdPayload = typeof body.kelasId === 'string' ? body.kelasId.trim() : '';
    let kelasDefault: InfoKelasTarget | null = null;
    const petaKelasByNama = new Map<string, InfoKelasTarget>();

    if (kelasIdPayload) {
      if (kelasIdPayload.includes('/')) {
        return responsJson(400, {
          ok: false,
          alasan: 'INPUT_TIDAK_VALID',
          pesan: 'ID kelas tujuan tidak valid.',
        });
      }

      const kelasSnap = await db.collection('kelas').doc(kelasIdPayload).get();
      if (!kelasSnap.exists) {
        return responsJson(404, {
          ok: false,
          alasan: 'DATA_TIDAK_DITEMUKAN',
          pesan: 'Kelas praktikum tujuan tidak ditemukan.',
        });
      }

      const dataKelas = kelasSnap.data() ?? {};
      if (dataKelas.diarsipkan === true) {
        return responsJson(400, {
          ok: false,
          alasan: 'DATA_DIARSIPKAN',
          pesan: 'Kelas sudah diarsipkan dan tidak dapat menerima anggota baru.',
        });
      }

      kelasDefault = {
        idKelas: kelasSnap.id,
        namaPraktikum: String(dataKelas.namaPraktikum ?? ''),
        diarsipkan: false,
        asistenUtama: String(dataKelas.asistenUid ?? '').trim(),
      };
    } else if (peranTarget === 'PRAKTIKAN') {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'ID kelas tujuan wajib diisi untuk import praktikan.',
      });
    } else {
      // ASISTEN multi-kelas berdasarkan kolom namaPraktikum pada tiap baris CSV
      const semuaKelasSnap = await db.collection('kelas').get();
      semuaKelasSnap.docs.forEach((dok) => {
        const raw = dok.data() ?? {};
        const nama = String(raw.namaPraktikum ?? '').trim();
        if (!nama) return;
        const key = nama.toLowerCase();
        const existing = petaKelasByNama.get(key);
        if (!existing || (existing.diarsipkan && raw.diarsipkan !== true)) {
          petaKelasByNama.set(key, {
            idKelas: dok.id,
            namaPraktikum: nama,
            diarsipkan: raw.diarsipkan === true,
            asistenUtama: String(raw.asistenUid ?? '').trim(),
          });
        }
      });
    }

    const daftar = daftarMentah as ItemPenggunaRequest[];
    let berhasil = 0;
    const detailGagal: DetailGagalItem[] = [];
    const akunDiproses: AkunDiprosesItem[] = [];

    for (const item of daftar) {
      const nomorBaris = Number(item?.nomorBaris ?? 0);
      const nim = String(item?.nim ?? '').trim();
      const nama = String(item?.nama ?? '').trim();
      const email = String(item?.email ?? '').trim().toLowerCase();
      const namaPraktikumBaris = String(item?.namaPraktikum ?? '').trim();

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

      let targetKelas: InfoKelasTarget | null = kelasDefault;
      if (!targetKelas) {
        if (!namaPraktikumBaris) {
          detailGagal.push({
            nomorBaris,
            pesan: 'Nama praktikum / kelas tujuan wajib diisi.',
          });
          continue;
        }
        const ditemukan = petaKelasByNama.get(namaPraktikumBaris.toLowerCase());
        if (!ditemukan) {
          detailGagal.push({
            nomorBaris,
            pesan: `Kelas "${namaPraktikumBaris}" tidak ditemukan.`,
          });
          continue;
        }
        if (ditemukan.diarsipkan) {
          detailGagal.push({
            nomorBaris,
            pesan: `Kelas "${namaPraktikumBaris}" sudah diarsipkan dan tidak menerima asisten baru.`,
          });
          continue;
        }
        targetKelas = ditemukan;
      }

      let uidTarget = '';
      let akunBaru = false;
      let profilBaru = false;
      try {
        if (peranTarget === 'ASISTEN') {
          const asistenAktifSnap = await db
            .collection('keanggotaan')
            .where('kelasId', '==', targetKelas.idKelas)
            .where('peran', '==', 'ASISTEN')
            .where('status', '==', 'AKTIF')
            .limit(1)
            .get();

          if (targetKelas.asistenUtama || !asistenAktifSnap.empty) {
            detailGagal.push({
              nomorBaris,
              pesan: `Kelas ${targetKelas.namaPraktikum} sudah memiliki asisten bertugas. Hanya diperbolehkan 1 asisten per kelas.`,
            });
            continue;
          }
        }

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
            peran: peranTarget,
            dibuatPada: FieldValue.serverTimestamp(),
          });
          profilBaru = true;
        } else {
          const dataProfil = penggunaSnap.data() ?? {};
          if (dataProfil.peran !== peranTarget) {
            detailGagal.push({
              nomorBaris,
              pesan: `Email ${email} terdaftar dengan peran ${dataProfil.peran}, bukan ${peranTarget}.`,
            });
            continue;
          }
          namaFinal = String(dataProfil.nama ?? nama);
          nimFinal = String(dataProfil.nim ?? nim);
        }

        // Daftarkan atau aktifkan kembali keanggotaan kelas
        const anggotaRef = db
          .collection('keanggotaan')
          .doc(`${targetKelas.idKelas}_${uidTarget}`);

        if (peranTarget === 'ASISTEN') {
          const kelasRef = db.collection('kelas').doc(targetKelas.idKelas);
          const queryAsistenAktif = db
            .collection('keanggotaan')
            .where('kelasId', '==', targetKelas.idKelas)
            .where('peran', '==', 'ASISTEN')
            .where('status', '==', 'AKTIF')
            .limit(2);

          try {
            await db.runTransaction(async (transaction) => {
              const [kelasSnap, asistenAktif, anggotaSnap] = await Promise.all([
                transaction.get(kelasRef),
                transaction.get(queryAsistenAktif),
                transaction.get(anggotaRef),
              ]);

              if (!kelasSnap.exists) {
                throw new Error(`Kelas "${targetKelas.namaPraktikum}" tidak ditemukan.`);
              }
              const kelasData = kelasSnap.data() ?? {};
              if (kelasData.diarsipkan === true) {
                throw new Error(`Kelas "${targetKelas.namaPraktikum}" sudah diarsipkan.`);
              }

              const asistenUidAktif = String(kelasData.asistenUid ?? '').trim();
              const adaAsistenAktifLain = asistenAktif.docs.some(
                (dokumen) => dokumen.id !== anggotaRef.id,
              );
              if (
                (asistenUidAktif && asistenUidAktif !== uidTarget)
                || adaAsistenAktifLain
              ) {
                throw new Error(
                  `Kelas ${targetKelas.namaPraktikum} sudah memiliki asisten bertugas. Hanya diperbolehkan 1 asisten per kelas.`,
                );
              }

              if (anggotaSnap.exists && anggotaSnap.data()?.status === 'AKTIF') {
                throw new Error(
                  `Asisten ${namaFinal} (${nimFinal}) sudah terdaftar aktif di kelas ${targetKelas.namaPraktikum}.`,
                );
              }

              transaction.set(anggotaRef, {
                kelasId: targetKelas.idKelas,
                uid: uidTarget,
                nama: namaFinal,
                nim: nimFinal,
                peran: 'ASISTEN',
                status: 'AKTIF',
              });
              transaction.update(kelasRef, {
                asistenUid: uidTarget,
                diperbaruiPada: FieldValue.serverTimestamp(),
              });
            });
          } catch (error) {
            const cleanupErrors: string[] = [];
            if (profilBaru) {
              try {
                await penggunaRef.delete();
              } catch (cleanupError) {
                cleanupErrors.push(
                  cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
                );
              }
            }
            if (akunBaru) {
              try {
                await auth.deleteUser(uidTarget);
              } catch (cleanupError) {
                cleanupErrors.push(
                  cleanupError instanceof Error ? cleanupError.message : String(cleanupError),
                );
              }
            }
            if (cleanupErrors.length > 0) {
              const pesanAwal = error instanceof Error ? error.message : String(error);
              throw new Error(
                `${pesanAwal} Pembersihan akun gagal: ${cleanupErrors.join('; ')}`,
              );
            }
            throw error;
          }
          targetKelas.asistenUtama = uidTarget;
        } else {
          const anggotaSnap = await anggotaRef.get();
          if (anggotaSnap.exists) {
            if (anggotaSnap.data()?.status === 'AKTIF') {
              detailGagal.push({
                nomorBaris,
                pesan: `Praktikan ${namaFinal} (${nimFinal}) sudah terdaftar aktif di kelas ${targetKelas.namaPraktikum}.`,
              });
              continue;
            }
            await anggotaRef.update({ status: 'AKTIF', peran: peranTarget });
          } else {
            await anggotaRef.set({
              kelasId: targetKelas.idKelas,
              uid: uidTarget,
              nama: namaFinal,
              nim: nimFinal,
              peran: peranTarget,
              status: 'AKTIF',
            });
          }
        }

        berhasil += 1;
        akunDiproses.push({
          nomorBaris,
          nim: nimFinal,
          nama: namaFinal,
          email,
          peran: peranTarget,
          passwordDefault,
          akunBaru,
        });
      } catch (errBaris) {
        detailGagal.push({
          nomorBaris,
          pesan:
            errBaris instanceof Error
              ? errBaris.message
              : `Gagal memproses akun ${peranTarget.toLowerCase()}.`,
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

function buatHandlerProduksi(): (request: Request) => Promise<Response> {
  const app: App = firebaseAdminApp('hadirin-aslab-provisioning');
  return buatHandlerImportPengguna(getAuth(app), getFirestore(app));
}

let handlerProduksi: ((request: Request) => Promise<Response>) | null = null;

export default {
  async fetch(request: Request): Promise<Response> {
    try {
      handlerProduksi ??= buatHandlerProduksi();
      return await handlerProduksi(request);
    } catch (error) {
      console.error('[import-pengguna] fatal:', error);
      return responsJson(503, {
        ok: false,
        alasan: 'JARINGAN',
        pesan: 'Layanan import pengguna belum dikonfigurasi dengan benar.',
      });
    }
  },
};