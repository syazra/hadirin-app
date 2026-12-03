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
  mataKuliah?: string;
  namaPraktikum?: string;
  kodeKelas?: string;
  tahun?: number | string;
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
  mataKuliah: string;
  kodeKelas: string;
  tahun: string;
  hari: string;
  jamMulai: string;
  jamSelesai: string;
  diarsipkan: boolean;
  asistenUid: string;
  asistenUids: string[];
}

const MAKS_ASISTEN_PER_KELAS = 2;
const NIM_REGEX = /^[0-9]{6,32}$/;
const EMAIL_PRAKTIKAN_REGEX = /^praktikan[a-z0-9._-]+@hadirin\.test$/;
const EMAIL_ASISTEN_REGEX = /^asisten[a-z0-9._-]+@hadirin\.test$/;
const MAKS_BARIS_PER_REQUEST = 200;
const JEDA_ANTAR_SESI_MENIT = 10;
const DURASI_SESI_DEFAULT_MS = 2 * 60 * 60 * 1000;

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

function validasiEmailPeran(email: string, peran: PeranTargetImport): string | null {
  if (!email) {
    return 'Email wajib diisi.';
  }
  if (peran === 'PRAKTIKAN' && !EMAIL_PRAKTIKAN_REGEX.test(email)) {
    return `Format email praktikan wajib menggunakan pola praktikan{no}@hadirin.test (diterima: "${email}").`;
  }
  if (peran === 'ASISTEN' && !EMAIL_ASISTEN_REGEX.test(email)) {
    return `Format email asisten wajib menggunakan pola asisten{no}@hadirin.test (diterima: "${email}").`;
  }
  return null;
}

function buatPasswordDefault(nim: string, peran: PeranTargetImport): string {
  const prefix = peran === 'ASISTEN' ? 'asisten' : 'praktikan';
  return `${prefix}${nim}`;
}

function ekstrakTahunKelas(dataKelas: Record<string, unknown>): string {
  if (typeof dataKelas.tahun === 'number' && Number.isFinite(dataKelas.tahun)) {
    return String(Math.trunc(dataKelas.tahun));
  }
  if (typeof dataKelas.tahun === 'string' && dataKelas.tahun.trim()) {
    return dataKelas.tahun.trim();
  }
  if (typeof dataKelas.tahunAjaran === 'string' && dataKelas.tahunAjaran.trim()) {
    return dataKelas.tahunAjaran.trim();
  }
  const dibuatPada = dataKelas.dibuatPada as { toDate?: () => Date } | undefined;
  if (dibuatPada && typeof dibuatPada.toDate === 'function') {
    return String(dibuatPada.toDate().getFullYear());
  }
  return '';
}

function normalisasiTeks(teks: string): string {
  return teks.trim().replace(/\s+/g, ' ').toLowerCase();
}

function ambilAsistenUidsDariData(raw: Record<string, unknown>): string[] {
  const daftar = [
    ...(Array.isArray(raw.asistenUids)
      ? raw.asistenUids.filter((x): x is string => typeof x === 'string')
      : []),
    typeof raw.asistenUid === 'string' ? raw.asistenUid : '',
  ]
    .map((uid) => uid.trim())
    .filter(Boolean);
  return Array.from(new Set(daftar));
}

function parseJamKeMenit(jam: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(jam.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function apakahJadwalBentrok(a: InfoKelasTarget, b: InfoKelasTarget): boolean {
  if (!a.hari || !a.jamMulai || !a.jamSelesai) return false;
  if (!b.hari || !b.jamMulai || !b.jamSelesai) return false;
  if (normalisasiTeks(a.hari) !== normalisasiTeks(b.hari)) return false;

  const mulaiA = parseJamKeMenit(a.jamMulai);
  const selesaiA = parseJamKeMenit(a.jamSelesai);
  const mulaiB = parseJamKeMenit(b.jamMulai);
  const selesaiB = parseJamKeMenit(b.jamSelesai);

  if (mulaiA === null || selesaiA === null || mulaiB === null || selesaiB === null) {
    return false;
  }

  return (
    mulaiA < selesaiB + JEDA_ANTAR_SESI_MENIT &&
    selesaiA + JEDA_ANTAR_SESI_MENIT > mulaiB
  );
}

interface RentangSesiImport {
  judul: string;
  mulai: Date;
  selesai: Date;
}

function konversiKeDate(nilai: unknown): Date | null {
  if (nilai instanceof Date) {
    return Number.isNaN(nilai.getTime()) ? null : nilai;
  }
  if (
    typeof nilai === 'object' &&
    nilai !== null &&
    'toDate' in nilai &&
    typeof nilai.toDate === 'function'
  ) {
    const hasil = nilai.toDate();
    return hasil instanceof Date && !Number.isNaN(hasil.getTime())
      ? hasil
      : null;
  }
  return null;
}

function hitungWaktuSelesaiSesi(
  mulai: Date,
  kelas: InfoKelasTarget,
): Date {
  const jamMulai = parseJamKeMenit(kelas.jamMulai);
  const jamSelesai = parseJamKeMenit(kelas.jamSelesai);
  const durasiMs =
    jamMulai !== null && jamSelesai !== null && jamSelesai > jamMulai
      ? (jamSelesai - jamMulai) * 60 * 1000
      : DURASI_SESI_DEFAULT_MS;
  return new Date(mulai.getTime() + durasiMs);
}

function apakahRentangSesiBentrok(
  a: RentangSesiImport,
  b: RentangSesiImport,
): boolean {
  const jedaMs = JEDA_ANTAR_SESI_MENIT * 60 * 1000;
  return (
    a.mulai.getTime() - jedaMs < b.selesai.getTime() &&
    a.selesai.getTime() + jedaMs > b.mulai.getTime()
  );
}

function formatWaktuSesi(sesi: RentangSesiImport): string {
  const tanggal = sesi.mulai.toLocaleDateString('id-ID', {
    timeZone: 'Asia/Jakarta',
    weekday: 'long',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const formatJam = (waktu: Date) =>
    waktu
      .toLocaleTimeString('id-ID', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      })
      .replace(':', '.');
  return `${tanggal} pukul ${formatJam(sesi.mulai)}–${formatJam(sesi.selesai)} WIB`;
}

async function ambilIdentitasPengguna(
  db: ReturnType<typeof getFirestore>,
  uid: string,
): Promise<string> {
  const profilSnap = await db.collection('pengguna').doc(uid).get();
  const profil = profilSnap.data() ?? {};
  const nama =
    typeof profil.nama === 'string' && profil.nama.trim()
      ? profil.nama.trim()
      : uid;
  const nim =
    typeof profil.nim === 'string' && profil.nim.trim()
      ? profil.nim.trim()
      : '';
  return nim ? `${nama} (${nim})` : nama === uid ? uid : `${nama} (${uid})`;
}

async function ambilSesiMendatangKelas(
  db: ReturnType<typeof getFirestore>,
  kelas: InfoKelasTarget,
  cache: Map<string, Promise<RentangSesiImport[]>>,
): Promise<RentangSesiImport[]> {
  const cached = cache.get(kelas.idKelas);
  if (cached) return cached;

  const promise = (async () => {
    const snap = await db
      .collection('sesi')
      .where('kelasId', '==', kelas.idKelas)
      .get();
    const hasil: RentangSesiImport[] = [];

    for (const dok of snap.docs) {
      const data = dok.data() ?? {};
      if (data.diarsipkan === true) continue;
      if (data.statusSesi !== 'BELUM_DIBUKA' && data.statusSesi !== 'DIBUKA') {
        continue;
      }

      const mulai = konversiKeDate(data.waktuMulai);
      if (!mulai) continue;
      hasil.push({
        judul: typeof data.judul === 'string' ? data.judul : '',
        mulai,
        selesai:
          konversiKeDate(data.waktuSelesai) ??
          hitungWaktuSelesaiSesi(mulai, kelas),
      });
    }

    return hasil;
  })();
  cache.set(kelas.idKelas, promise);
  return promise;
}

async function cekBentrokSesiAsistenImport(
  db: ReturnType<typeof getFirestore>,
  uidAsisten: string,
  kelasTujuan: InfoKelasTarget,
  semuaKelas: Map<string, InfoKelasTarget>,
  cacheSesi: Map<string, Promise<RentangSesiImport[]>>,
): Promise<string | null> {
  const sesiTujuan = await ambilSesiMendatangKelas(
    db,
    kelasTujuan,
    cacheSesi,
  );
  if (sesiTujuan.length === 0) return null;

  for (const kelasLain of semuaKelas.values()) {
    if (
      kelasLain.diarsipkan ||
      kelasLain.idKelas === kelasTujuan.idKelas ||
      !kelasLain.asistenUids.includes(uidAsisten)
    ) {
      continue;
    }

    const sesiLain = await ambilSesiMendatangKelas(db, kelasLain, cacheSesi);
    for (const kandidat of sesiTujuan) {
      for (const pembanding of sesiLain) {
        if (!apakahRentangSesiBentrok(kandidat, pembanding)) continue;
      const identitasAsisten = await ambilIdentitasPengguna(db, uidAsisten);
      const judulSesi = pembanding.judul.trim() || 'tanpa judul';
      return `Bentrok sesi Asisten ${identitasAsisten} dengan sesi "${judulSesi}" pada kelas ${formatLabelKelas(kelasLain)} (${formatWaktuSesi(pembanding)}; jeda minimal ${JEDA_ANTAR_SESI_MENIT} menit).`;
      }
    }
  }

  return null;
}

async function cekBentrokPraktikanImport(
  db: ReturnType<typeof getFirestore>,
  uidPraktikan: string,
  kelasTujuan: InfoKelasTarget,
  semuaKelas: Map<string, InfoKelasTarget>,
  cacheSesi: Map<string, Promise<RentangSesiImport[]>>,
): Promise<string | null> {
  const identitasPraktikan = await ambilIdentitasPengguna(db, uidPraktikan);
  const anggotaSnap = await db
    .collection('keanggotaan')
    .where('uid', '==', uidPraktikan)
    .where('status', '==', 'AKTIF')
    .get();

  const kelasDiikuti: InfoKelasTarget[] = [];
  for (const dokAnggota of anggotaSnap.docs) {
    const anggota = dokAnggota.data() ?? {};
    const peran =
      typeof anggota.peran === 'string' ? anggota.peran : 'PRAKTIKAN';
    const kelasId = String(anggota.kelasId ?? '').trim();
    if (
      peran !== 'PRAKTIKAN' ||
      !kelasId ||
      kelasId === kelasTujuan.idKelas
    ) {
      continue;
    }

    const kelasLain = semuaKelas.get(kelasId);
    if (!kelasLain || kelasLain.diarsipkan) continue;
    kelasDiikuti.push(kelasLain);

    if (apakahJadwalBentrok(kelasTujuan, kelasLain)) {
      return `Jadwal praktikan bentrok untuk Praktikan ${identitasPraktikan} dengan kelas ${formatLabelKelas(kelasLain)} (${kelasLain.hari} ${kelasLain.jamMulai} - ${kelasLain.jamSelesai}; jeda minimal ${JEDA_ANTAR_SESI_MENIT} menit).`;
    }
  }

  const sesiTujuan = await ambilSesiMendatangKelas(
    db,
    kelasTujuan,
    cacheSesi,
  );
  for (const kelasLain of kelasDiikuti) {
    const sesiLain = await ambilSesiMendatangKelas(db, kelasLain, cacheSesi);
    for (const kandidat of sesiTujuan) {
      for (const pembanding of sesiLain) {
        if (!apakahRentangSesiBentrok(kandidat, pembanding)) continue;
        const judulSesi = pembanding.judul.trim() || 'tanpa judul';
        return `Bentrok sesi Praktikan ${identitasPraktikan} dengan sesi "${judulSesi}" pada kelas ${formatLabelKelas(kelasLain)} (${formatWaktuSesi(pembanding)}; jeda minimal ${JEDA_ANTAR_SESI_MENIT} menit).`;
      }
    }
  }

  return null;
}

function ekstrakNamaDasarMatkul(
  info: Pick<InfoKelasTarget, 'mataKuliah' | 'namaPraktikum' | 'kodeKelas' | 'tahun'>,
): string {
  if (info.mataKuliah.trim()) {
    return normalisasiTeks(info.mataKuliah);
  }
  let bersih = info.namaPraktikum.trim();
  if (info.tahun) {
    bersih = bersih.replace(new RegExp(`\\s*-\\s*${info.tahun}\\s*$`, 'i'), '');
  }
  if (info.kodeKelas) {
    bersih = bersih.replace(new RegExp(`\\s+${info.kodeKelas}\\s*$`, 'i'), '');
  }
  return normalisasiTeks(bersih);
}

function formatLabelKelas(
  info: Pick<InfoKelasTarget, 'namaPraktikum' | 'mataKuliah' | 'kodeKelas' | 'tahun'>,
): string {
  if (info.namaPraktikum) return info.namaPraktikum;
  const bagianKode = info.kodeKelas ? ` ${info.kodeKelas}` : '';
  const bagianTahun = info.tahun ? ` - ${info.tahun}` : '';
  return `${info.mataKuliah}${bagianKode}${bagianTahun}`.trim();
}

function buatKunciKompositKelas(mataKuliah: string, kodeKelas: string, tahun: string): string {
  return `${normalisasiTeks(mataKuliah)}|${normalisasiTeks(kodeKelas)}|${tahun.trim()}`;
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

    const semuaKelasSnap = await db.collection('kelas').get();
    const petaKelasById = new Map<string, InfoKelasTarget>();
    const petaKelasKomposit = new Map<string, InfoKelasTarget>();
    const petaKelasByNamaLengkap = new Map<string, InfoKelasTarget>();

    const simpanKePetaPrioritasAktif = (
      peta: Map<string, InfoKelasTarget>,
      kunci: string,
      info: InfoKelasTarget,
    ) => {
      if (!kunci) return;
      const existing = peta.get(kunci);
      if (!existing || (existing.diarsipkan && !info.diarsipkan)) {
        peta.set(kunci, info);
      }
    };

    semuaKelasSnap.docs.forEach((dok) => {
      const raw = dok.data() ?? {};
      const namaPraktikum = String(raw.namaPraktikum ?? '').trim();
      const mataKuliah = String(raw.mataKuliah ?? '').trim();
      const kodeKelas = String(raw.kodeKelas ?? '').trim().toUpperCase();
      const tahun = ekstrakTahunKelas(raw);
      const asistenUids = ambilAsistenUidsDariData(raw);

      const info: InfoKelasTarget = {
        idKelas: dok.id,
        namaPraktikum,
        mataKuliah,
        kodeKelas,
        tahun,
        hari: String(raw.hari ?? '').trim(),
        jamMulai: String(raw.jamMulai ?? '').trim(),
        jamSelesai: String(raw.jamSelesai ?? '').trim(),
        diarsipkan: raw.diarsipkan === true,
        asistenUid: asistenUids[0] ?? '',
        asistenUids,
      };

      petaKelasById.set(dok.id, info);

      if (namaPraktikum) {
        simpanKePetaPrioritasAktif(
          petaKelasByNamaLengkap,
          normalisasiTeks(namaPraktikum),
          info,
        );
      }

      if (kodeKelas && tahun) {
        if (mataKuliah) {
          simpanKePetaPrioritasAktif(
            petaKelasKomposit,
            buatKunciKompositKelas(mataKuliah, kodeKelas, tahun),
            info,
          );
        }
        const namaDasar = ekstrakNamaDasarMatkul(info);
        if (namaDasar) {
          simpanKePetaPrioritasAktif(
            petaKelasKomposit,
            buatKunciKompositKelas(namaDasar, kodeKelas, tahun),
            info,
          );
        }
        if (namaPraktikum) {
          simpanKePetaPrioritasAktif(
            petaKelasKomposit,
            buatKunciKompositKelas(namaPraktikum, kodeKelas, tahun),
            info,
          );
        }
      }
    });

    const kelasIdPayload = typeof body.kelasId === 'string' ? body.kelasId.trim() : '';
    let kelasDefault: InfoKelasTarget | null = null;

    if (kelasIdPayload) {
      if (kelasIdPayload.includes('/')) {
        return responsJson(400, {
          ok: false,
          alasan: 'INPUT_TIDAK_VALID',
          pesan: 'ID kelas tujuan tidak valid.',
        });
      }

      const ditemukan = petaKelasById.get(kelasIdPayload);
      if (!ditemukan) {
        return responsJson(404, {
          ok: false,
          alasan: 'DATA_TIDAK_DITEMUKAN',
          pesan: 'Kelas praktikum tujuan tidak ditemukan.',
        });
      }

      if (ditemukan.diarsipkan) {
        return responsJson(400, {
          ok: false,
          alasan: 'DATA_DIARSIPKAN',
          pesan: 'Kelas sudah diarsipkan dan tidak dapat menerima anggota baru.',
        });
      }

      kelasDefault = ditemukan;
    } else if (peranTarget === 'PRAKTIKAN') {
      return responsJson(400, {
        ok: false,
        alasan: 'INPUT_TIDAK_VALID',
        pesan: 'ID kelas tujuan wajib diisi untuk import praktikan.',
      });
    }

    const daftar = daftarMentah as ItemPenggunaRequest[];
    let berhasil = 0;
    const detailGagal: DetailGagalItem[] = [];
    const akunDiproses: AkunDiprosesItem[] = [];
    const cacheSesiKelas = new Map<
      string,
      Promise<RentangSesiImport[]>
    >();

    for (const item of daftar) {
      const nomorBaris = Number(item?.nomorBaris ?? 0);
      const nim = String(item?.nim ?? '').trim();
      const nama = String(item?.nama ?? '').trim();
      const email = String(item?.email ?? '').trim().toLowerCase();

      const mataKuliahBaris = String(item?.mataKuliah ?? item?.namaPraktikum ?? '').trim();
      const kodeKelasBaris = String(item?.kodeKelas ?? '').trim().toUpperCase();
      const tahunBaris =
        item?.tahun !== undefined && item?.tahun !== null ? String(item.tahun).trim() : '';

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

      const errorEmail = validasiEmailPeran(email, peranTarget);
      if (errorEmail) {
        detailGagal.push({ nomorBaris, pesan: errorEmail });
        continue;
      }

      let targetKelas: InfoKelasTarget | null = kelasDefault;
      if (!targetKelas) {
        if (!mataKuliahBaris || !kodeKelasBaris || !tahunBaris) {
          detailGagal.push({
            nomorBaris,
            pesan: 'Kolom mataKuliah, kodeKelas, dan tahun wajib diisi untuk mapping asisten ke kelas.',
          });
          continue;
        }

        const formatGabungan = `${mataKuliahBaris} ${kodeKelasBaris} - ${tahunBaris}`;
        const ditemukan =
          petaKelasKomposit.get(
            buatKunciKompositKelas(mataKuliahBaris, kodeKelasBaris, tahunBaris),
          ) ?? petaKelasByNamaLengkap.get(normalisasiTeks(formatGabungan));

        if (!ditemukan) {
          detailGagal.push({
            nomorBaris,
            pesan: `Kelas "${formatGabungan}" tidak ditemukan.`,
          });
          continue;
        }
        if (ditemukan.diarsipkan) {
          detailGagal.push({
            nomorBaris,
            pesan: `Kelas "${formatLabelKelas(ditemukan)}" sudah diarsipkan.`,
          });
          continue;
        }
        targetKelas = ditemukan;
      }

      let uidTarget = '';
      let akunBaru = false;
      let profilBaru = false;

      try {
        if (
          peranTarget === 'ASISTEN' &&
          targetKelas.asistenUids.length >= MAKS_ASISTEN_PER_KELAS
        ) {
          detailGagal.push({
            nomorBaris,
            pesan: `Kelas ${formatLabelKelas(targetKelas)} sudah memiliki maksimal ${MAKS_ASISTEN_PER_KELAS} asisten bertugas.`,
          });
          continue;
        }

        const cekNimSnap = await db
          .collection('pengguna')
          .where('nim', '==', nim)
          .where('peran', '==', peranTarget)
          .limit(2)
          .get();

        const pemilikNimLain = cekNimSnap.docs.find(
          (docSnap) => String(docSnap.data()?.email ?? '').toLowerCase() !== email,
        );
        if (pemilikNimLain) {
          detailGagal.push({
            nomorBaris,
            pesan: `NIM ${nim} untuk peran ${peranTarget} sudah terdaftar dengan email ${pemilikNimLain.data()?.email}.`,
          });
          continue;
        }

        const cekEmailFirestoreSnap = await db
          .collection('pengguna')
          .where('email', '==', email)
          .limit(1)
          .get();

        if (!cekEmailFirestoreSnap.empty) {
          const profilExisting = cekEmailFirestoreSnap.docs[0].data() ?? {};
          if (profilExisting.peran !== peranTarget) {
            detailGagal.push({
              nomorBaris,
              pesan: `Email ${email} sudah terdaftar dengan peran ${profilExisting.peran}, bukan ${peranTarget}.`,
            });
            continue;
          }
          if (String(profilExisting.nim ?? '').trim() !== nim) {
            detailGagal.push({
              nomorBaris,
              pesan: `Email ${email} sudah terdaftar atas NIM ${profilExisting.nim}, bukan ${nim}.`,
            });
            continue;
          }
        }

        const passwordDefault = buatPasswordDefault(nim, peranTarget);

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
            if (akunBaru) await auth.deleteUser(uidTarget).catch(() => {});
            detailGagal.push({
              nomorBaris,
              pesan: `Email ${email} terdaftar dengan peran ${dataProfil.peran}, bukan ${peranTarget}.`,
            });
            continue;
          }
          if (String(dataProfil.nim ?? '').trim() !== nim) {
            if (akunBaru) await auth.deleteUser(uidTarget).catch(() => {});
            detailGagal.push({
              nomorBaris,
              pesan: `Email ${email} terdaftar dengan NIM ${dataProfil.nim}, bukan ${nim}.`,
            });
            continue;
          }
          namaFinal = String(dataProfil.nama ?? nama);
          nimFinal = String(dataProfil.nim ?? nim);
        }

        const matkulTarget = ekstrakNamaDasarMatkul(targetKelas);

        if (peranTarget === 'ASISTEN') {
          let kelasBentrok: InfoKelasTarget | null = null;
          let alasanBentrok: 'SUDAH_TERDAFTAR' | 'JADWAL' | null = null;

          for (const infoKelas of petaKelasById.values()) {
            if (infoKelas.diarsipkan) continue;
            if (!infoKelas.asistenUids.includes(uidTarget)) continue;

            if (infoKelas.idKelas === targetKelas.idKelas) {
              kelasBentrok = infoKelas;
              alasanBentrok = 'SUDAH_TERDAFTAR';
              break;
            }

            if (apakahJadwalBentrok(targetKelas, infoKelas)) {
              kelasBentrok = infoKelas;
              alasanBentrok = 'JADWAL';
              break;
            }
          }

          if (kelasBentrok) {
            if (profilBaru) await penggunaRef.delete().catch(() => {});
            if (akunBaru) await auth.deleteUser(uidTarget).catch(() => {});

            const pesanBentrok =
              alasanBentrok === 'SUDAH_TERDAFTAR'
                ? `Asisten ${namaFinal} (${nimFinal}) sudah ditugaskan di kelas ${formatLabelKelas(targetKelas)}.`
                : `Jadwal asisten ${namaFinal} (${nimFinal}) bentrok dengan ${formatLabelKelas(kelasBentrok)} (${kelasBentrok.hari} ${kelasBentrok.jamMulai} - ${kelasBentrok.jamSelesai}).`;

            detailGagal.push({ nomorBaris, pesan: pesanBentrok });
            continue;
          }

          const bentrokSesiAsisten = await cekBentrokSesiAsistenImport(
            db,
            uidTarget,
            targetKelas,
            petaKelasById,
            cacheSesiKelas,
          );
          if (bentrokSesiAsisten) {
            if (profilBaru) await penggunaRef.delete().catch(() => {});
            if (akunBaru) await auth.deleteUser(uidTarget).catch(() => {});
            detailGagal.push({ nomorBaris, pesan: bentrokSesiAsisten });
            continue;
          }

          const kelasRef = db.collection('kelas').doc(targetKelas.idKelas);
          try {
            await db.runTransaction(async (transaction) => {
              const kelasSnap = await transaction.get(kelasRef);
              if (!kelasSnap.exists) {
                throw new Error(`Kelas "${formatLabelKelas(targetKelas)}" tidak ditemukan.`);
              }
              const kelasData = kelasSnap.data() ?? {};
              if (kelasData.diarsipkan === true) {
                throw new Error(`Kelas "${formatLabelKelas(targetKelas)}" sudah diarsipkan.`);
              }

              const asistenAktif = ambilAsistenUidsDariData(kelasData);
              if (asistenAktif.includes(uidTarget)) {
                throw new Error(
                  `Asisten ${namaFinal} (${nimFinal}) sudah ditugaskan di kelas ${formatLabelKelas(targetKelas)}.`,
                );
              }
              if (asistenAktif.length >= MAKS_ASISTEN_PER_KELAS) {
                throw new Error(
                  `Kelas ${formatLabelKelas(targetKelas)} sudah memiliki maksimal ${MAKS_ASISTEN_PER_KELAS} asisten bertugas.`,
                );
              }

              const gabunganAsisten = [...asistenAktif, uidTarget];
              transaction.update(kelasRef, {
                asistenUid: gabunganAsisten[0] ?? '',
                asistenUids: gabunganAsisten,
                diperbaruiPada: FieldValue.serverTimestamp(),
              });
            });
          } catch (error) {
            if (profilBaru) await penggunaRef.delete().catch(() => {});
            if (akunBaru) await auth.deleteUser(uidTarget).catch(() => {});
            throw error;
          }

          targetKelas.asistenUids = [...targetKelas.asistenUids, uidTarget];
          targetKelas.asistenUid = targetKelas.asistenUids[0] ?? '';
        } else {
          const keanggotaanAktifPenggunaSnap = await db
            .collection('keanggotaan')
            .where('uid', '==', uidTarget)
            .where('peran', '==', 'PRAKTIKAN')
            .where('status', '==', 'AKTIF')
            .get();

          let kelasBentrok: InfoKelasTarget | null = null;
          for (const dokAnggota of keanggotaanAktifPenggunaSnap.docs) {
            const kelasTerdaftarId = String(dokAnggota.data()?.kelasId ?? '').trim();
            if (!kelasTerdaftarId) continue;

            if (kelasTerdaftarId === targetKelas.idKelas) {
              kelasBentrok = targetKelas;
              break;
            }

            const infoKelasTerdaftar = petaKelasById.get(kelasTerdaftarId);
            if (!infoKelasTerdaftar) continue;

            const matkulSama = ekstrakNamaDasarMatkul(infoKelasTerdaftar) === matkulTarget;
            const tahunSama = infoKelasTerdaftar.tahun === targetKelas.tahun;

            if (matkulSama && tahunSama) {
              kelasBentrok = infoKelasTerdaftar;
              break;
            }
          }

          if (kelasBentrok) {
            if (profilBaru) await penggunaRef.delete().catch(() => {});
            if (akunBaru) await auth.deleteUser(uidTarget).catch(() => {});

            const pesanBentrok =
              kelasBentrok.idKelas === targetKelas.idKelas
                ? `Praktikan ${namaFinal} (${nimFinal}) sudah terdaftar aktif di kelas ${formatLabelKelas(targetKelas)}.`
                : `Praktikan ${namaFinal} (${nimFinal}) sudah terdaftar aktif di ${formatLabelKelas(kelasBentrok)}. Tidak boleh terdaftar di dua rombel ${targetKelas.mataKuliah || targetKelas.namaPraktikum} pada tahun ${targetKelas.tahun || 'yang sama'}.`;

            detailGagal.push({ nomorBaris, pesan: pesanBentrok });
            continue;
          }

          const bentrokJadwalPraktikan = await cekBentrokPraktikanImport(
            db,
            uidTarget,
            targetKelas,
            petaKelasById,
            cacheSesiKelas,
          );
          if (bentrokJadwalPraktikan) {
            if (profilBaru) await penggunaRef.delete().catch(() => {});
            if (akunBaru) await auth.deleteUser(uidTarget).catch(() => {});
            detailGagal.push({
              nomorBaris,
              pesan: bentrokJadwalPraktikan,
            });
            continue;
          }

          const anggotaRef = db
            .collection('keanggotaan')
            .doc(`${targetKelas.idKelas}_${uidTarget}`);
          const anggotaSnap = await anggotaRef.get();

          if (anggotaSnap.exists) {
            if (anggotaSnap.data()?.status === 'AKTIF') {
              detailGagal.push({
                nomorBaris,
                pesan: `Praktikan ${namaFinal} (${nimFinal}) sudah terdaftar aktif di kelas ${formatLabelKelas(targetKelas)}.`,
              });
              continue;
            }
            await anggotaRef.update({ status: 'AKTIF', peran: 'PRAKTIKAN' });
          } else {
            await anggotaRef.set({
              kelasId: targetKelas.idKelas,
              uid: uidTarget,
              nama: namaFinal,
              nim: nimFinal,
              peran: 'PRAKTIKAN',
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