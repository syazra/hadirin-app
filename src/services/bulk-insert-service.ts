import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from '@react-native-firebase/firestore';

import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
  AkunDiprosesBulk,
  AlasanGagal,
  BarisBulkAsisten,
  BarisBulkKelasLab,
  BarisBulkPraktikan,
  Hasil,
  HasilSimpanBulk,
  InputBulkAsisten,
  InputBulkKelasLab,
  InputBulkPraktikan,
  KodeLab,
} from '@/types';
import {
  formatNamaPraktikum,
  isKodeLabValid,
  validasiBarisAsisten,
  validasiBarisKelasLab,
  validasiBarisPraktikan,
  type SlotJadwalKelas,
} from '@/utils/bulk-parser';
import {
  cekBentrokJadwalKelas,
  hitungJamSelesaiOtomatis,
} from '@/utils/validasi-form';
import { cekBentrokPraktikanDiKelasTujuan } from './sesi-service';

const KOLEKSI_KELAS = 'kelas';
const KOLEKSI_LABORATORIUM = 'laboratorium';
const MAKS_OPERASI_BATCH = 450;
const TAHUN_SEKARANG = new Date().getFullYear();
export const TIMEOUT_IMPORT_PENGGUNA_MS = 30_000;
export const UKURAN_CHUNK_IMPORT_PENGGUNA = 50;

export type OpsiSimpanBulk = {
  onProgress?: (diproses: number, total: number) => void;
};

type ItemBatchKelas = {
  nomorBaris: number;
  payload: Record<string, unknown>;
};

type ResponsImportPengguna = {
  ok?: boolean;
  pesan?: string;
  data?: {
    totalDiproses?: number;
    berhasil?: number;
    gagal?: number;
    detailGagal?: { nomorBaris: number; pesan: string }[];
    akunDiproses?: AkunDiprosesBulk[];
  };
};

type InfoLabAktif = {
  petaKodeKeId: Map<KodeLab, string>;
  petaIdKeKode: Map<string, KodeLab>;
};
type SetString = Set<string>;
type FirestoreInstance = ReturnType<typeof getFirebaseServices>['db'];

class ErrorApiImportPengguna extends Error {
  readonly alasan: AlasanGagal;

  constructor(alasan: AlasanGagal, pesan: string) {
    super(pesan);
    this.name = 'ErrorApiImportPengguna';
    this.alasan = alasan;
  }
}

function gagalBulk(
  alasan: AlasanGagal,
  pesan: string,
): Hasil<HasilSimpanBulk> {
  return { ok: false, alasan, pesan };
}

function petakanErrorImportPengguna(
  error: unknown,
  pesanFallback: string,
): Hasil<HasilSimpanBulk> {
  if (error instanceof ErrorApiImportPengguna) {
    return gagalBulk(error.alasan, error.message);
  }
  if (error instanceof Error && error.name === 'AbortError') {
    return gagalBulk(
      'TIMEOUT',
      'Permintaan ke server import pengguna melebihi batas waktu. Periksa koneksi lalu coba lagi.',
    );
  }
  return gagalBulk(
    'JARINGAN',
    error instanceof Error ? error.message : pesanFallback,
  );
}

function pecahKeChunk<T>(daftar: T[], ukuranChunk: number): T[][] {
  const hasil: T[][] = [];
  for (let i = 0; i < daftar.length; i += ukuranChunk) {
    hasil.push(daftar.slice(i, i + ukuranChunk));
  }
  return hasil;
}

function cekTahunMinimalSekarang(tahunRaw: unknown): string | null {
  const tahun = Number(tahunRaw);
  if (!Number.isInteger(tahun)) {
    return `Tahun wajib berupa angka bulat minimal ${TAHUN_SEKARANG}.`;
  }
  if (tahun < TAHUN_SEKARANG) {
    return `Tahun minimal adalah ${TAHUN_SEKARANG} (tahun ${tahun} tidak diperbolehkan).`;
  }
  return null;
}

function ambilUrlEndpointImportPengguna(): string {
  const endpointKustom = process.env.EXPO_PUBLIC_IMPORT_PENGGUNA_URL?.trim();
  if (endpointKustom) {
    return endpointKustom.replace(/\/$/, '');
  }

  const proxyBase = process.env.EXPO_PUBLIC_GEMINI_PROXY_URL?.trim();
  if (!proxyBase) {
    throw new ErrorApiImportPengguna(
      'TIDAK_DIKENAL',
      'EXPO_PUBLIC_GEMINI_PROXY_URL belum diatur untuk memanggil API import pengguna.',
    );
  }

  const bersih = proxyBase.replace(/\/$/, '');
  if (bersih.endsWith('/api/import-pengguna')) {
    return bersih;
  }
  if (bersih.endsWith('/api/kategori-izin')) {
    return bersih.replace(/\/api\/kategori-izin$/, '/api/import-pengguna');
  }
  return `${bersih}/api/import-pengguna`;
}

async function muatInfoLabAktif(db: FirestoreInstance): Promise<InfoLabAktif> {
  const snap = await getDocs(
    query(collection(db, KOLEKSI_LABORATORIUM), where('aktif', '==', true)),
  );
  const petaKodeKeId: Map<KodeLab, string> = new Map();
  const petaIdKeKode: Map<string, KodeLab> = new Map();

  snap.forEach((dok) => {
    const data = dok.data();
    const kodeRaw = String(data.kodeLab ?? data.kode ?? '')
      .trim()
      .toUpperCase();
    if (isKodeLabValid(kodeRaw)) {
      if (!petaKodeKeId.has(kodeRaw)) {
        petaKodeKeId.set(kodeRaw, dok.id);
      }
      petaIdKeKode.set(dok.id, kodeRaw);
    }
  });

  return { petaKodeKeId, petaIdKeKode };
}

async function muatKelasEksisting(
  db: FirestoreInstance,
  petaIdKeKode: Map<string, KodeLab>,
): Promise<{
  namaKelasTerpakai: SetString;
  slotJadwalEksisting: SlotJadwalKelas[];
}> {
  const snap = await getDocs(collection(db, KOLEKSI_KELAS));
  const namaKelasTerpakai: SetString = new Set();
  const slotJadwalEksisting: SlotJadwalKelas[] = [];

  snap.forEach((dok) => {
    const data = dok.data();
    if (data.diarsipkan === true) return;

    const nama = String(data.namaPraktikum ?? '').trim();
    if (nama) {
      namaKelasTerpakai.add(nama.toLowerCase());
    }

    const tahunRaw = Number(data.tahun);
    const tahun = Number.isInteger(tahunRaw) ? tahunRaw : undefined;

    const kodeLabDariDok = String(data.kodeLab ?? '')
      .trim()
      .toUpperCase();
    const kodeLab = isKodeLabValid(kodeLabDariDok)
      ? kodeLabDariDok
      : petaIdKeKode.get(String(data.labId ?? '').trim());

    const hari = String(data.hari ?? '').trim();
    const jamMulai = String(data.jamMulai ?? '').trim();
    const jamSelesai = String(data.jamSelesai ?? '').trim();

    if (kodeLab && hari && jamMulai && jamSelesai) {
      slotJadwalEksisting.push({
        idKelas: dok.id,
        namaPraktikum: nama || dok.id,
        tahun,
        kodeLab,
        hari,
        jamMulai,
        jamSelesai,
      });
    }
  });

  return { namaKelasTerpakai, slotJadwalEksisting };
}

export async function simpanBulkKelasLab(
  daftarBaris: BarisBulkKelasLab[],
  opsi?: OpsiSimpanBulk,
): Promise<Hasil<HasilSimpanBulk>> {
  const hasil: HasilSimpanBulk = {
    totalDiproses: daftarBaris.length,
    berhasil: 0,
    gagal: 0,
    detailGagal: [],
  };

  if (daftarBaris.length === 0) {
    return { ok: true, data: hasil };
  }

  if (!isFirebaseAvailable) {
    return gagalBulk(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  try {
    const { db } = getFirebaseServices();
    const infoLab = await muatInfoLabAktif(db);
    const { namaKelasTerpakai, slotJadwalEksisting } =
      await muatKelasEksisting(db, infoLab.petaIdKeKode);

    const kunciDalamBatch: SetString = new Set();
    const slotTerakumulasi: SlotJadwalKelas[] = [...slotJadwalEksisting];
    const antreanBatch: ItemBatchKelas[] = [];
    let diprosesValidasi = 0;

    for (const baris of daftarBaris) {
      const raw = baris.data ?? {};
      const errTahun = cekTahunMinimalSekarang(raw.tahun);
      const cekValidasi = validasiBarisKelasLab(
        raw,
        kunciDalamBatch,
        slotTerakumulasi,
      );

      const semuaError = [
        ...(errTahun ? [errTahun] : []),
        ...cekValidasi.pesanError,
      ];

      if (semuaError.length > 0 || !cekValidasi.lengkap) {
        hasil.gagal += 1;
        hasil.detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: semuaError.join(' '),
        });
        diprosesValidasi += 1;
        opsi?.onProgress?.(diprosesValidasi, daftarBaris.length);
        continue;
      }

      const kodeLabUpper = String(raw.kodeLab).trim().toUpperCase() as KodeLab;
      const labId = infoLab.petaKodeKeId.get(kodeLabUpper);

      if (!labId) {
        hasil.gagal += 1;
        hasil.detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: `Laboratorium aktif dengan kode "${kodeLabUpper}" tidak ditemukan.`,
        });
        diprosesValidasi += 1;
        opsi?.onProgress?.(diprosesValidasi, daftarBaris.length);
        continue;
      }

      const jamMulaiBersih = String(raw.jamMulai ?? '').trim();
      const jamSelesaiBersih =
        String(raw.jamSelesai ?? '').trim() ||
        hitungJamSelesaiOtomatis(jamMulaiBersih);

      const inputLengkap: InputBulkKelasLab = {
        mataKuliah: String(raw.mataKuliah).trim(),
        kodeKelas: String(raw.kodeKelas).trim().toUpperCase(),
        tahun: Number(raw.tahun),
        hari: String(raw.hari ?? '').trim(),
        jamMulai: jamMulaiBersih,
        jamSelesai: jamSelesaiBersih,
        kodeLab: kodeLabUpper,
        namaLab: raw.namaLab,
        lokasiGedung: raw.lokasiGedung,
        latitude: raw.latitude,
        longitude: raw.longitude,
        radiusPresensi: raw.radiusPresensi,
        gracePeriodMenit: Number(raw.gracePeriodMenit),
      };

      const namaPraktikum = formatNamaPraktikum(
        inputLengkap.mataKuliah,
        inputLengkap.kodeKelas,
        inputLengkap.tahun,
      );
      const kunciNama = namaPraktikum.toLowerCase();

      if (namaKelasTerpakai.has(kunciNama)) {
        hasil.gagal += 1;
        hasil.detailGagal.push({
          nomorBaris: baris.nomorBaris,
          pesan: `Kelas "${namaPraktikum}" sudah terdaftar di sistem.`,
        });
        diprosesValidasi += 1;
        opsi?.onProgress?.(diprosesValidasi, daftarBaris.length);
        continue;
      }

      namaKelasTerpakai.add(kunciNama);

      antreanBatch.push({
        nomorBaris: baris.nomorBaris,
        payload: {
          namaPraktikum,
          mataKuliah: inputLengkap.mataKuliah,
          kodeKelas: inputLengkap.kodeKelas,
          tahun: inputLengkap.tahun,
          hari: inputLengkap.hari,
          jamMulai: inputLengkap.jamMulai,
          jamSelesai: inputLengkap.jamSelesai,
          asistenUid: '',
          asistenUids: [],
          labId,
          kodeLab: inputLengkap.kodeLab,
          gracePeriodMenit: inputLengkap.gracePeriodMenit,
          nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
          diarsipkan: false,
          dibuatPada: serverTimestamp(),
          diperbaruiPada: serverTimestamp(),
        },
      });
    }

    const koleksiKelasRef = collection(db, KOLEKSI_KELAS);

    for (let i = 0; i < antreanBatch.length; i += MAKS_OPERASI_BATCH) {
      const potongan = antreanBatch.slice(i, i + MAKS_OPERASI_BATCH);
      const batch = writeBatch(db);

      for (const item of potongan) {
        const dokBaruRef = doc(koleksiKelasRef);
        batch.set(dokBaruRef, item.payload);
      }

      try {
        await batch.commit();
        hasil.berhasil += potongan.length;
      } catch (error) {
        const pesan =
          error instanceof Error
            ? error.message
            : 'Gagal menyimpan batch data kelas ke Firestore.';
        hasil.gagal += potongan.length;
        for (const item of potongan) {
          hasil.detailGagal.push({
            nomorBaris: item.nomorBaris,
            pesan,
          });
        }
      }

      diprosesValidasi += potongan.length;
      opsi?.onProgress?.(
        Math.min(diprosesValidasi, daftarBaris.length),
        daftarBaris.length,
      );
    }

    return { ok: true, data: hasil };
  } catch (error) {
    return gagalBulk(
      'TIDAK_DIKENAL',
      error instanceof Error
        ? error.message
        : 'Gagal memproses simpan bulk kelas.',
    );
  }
}

type PayloadImportPengguna = {
  peranTarget: 'PRAKTIKAN' | 'ASISTEN';
  kelasId?: string;
  daftarPengguna: Record<string, unknown>[];
};

async function panggilApiImportPengguna(
  payload: PayloadImportPengguna,
): Promise<ResponsImportPengguna> {
  if (!isFirebaseAvailable) {
    throw new ErrorApiImportPengguna(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth } = getFirebaseServices();
  const userAktif = auth.currentUser;
  if (!userAktif) {
    throw new ErrorApiImportPengguna(
      'TIDAK_DIKENAL',
      'Sesi login tidak ditemukan. Silakan masuk ulang.',
    );
  }

  const idToken = await userAktif.getIdToken();
  const url = ambilUrlEndpointImportPengguna();

  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort();
  }, TIMEOUT_IMPORT_PENGGUNA_MS);

  try {
    let respons: Response;
    let teksMentah: string;

    try {
      respons = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      teksMentah = await respons.text();
    } catch (error) {
      if (error instanceof Error && error.name === 'AbortError') {
        throw new ErrorApiImportPengguna(
          'TIMEOUT',
          'Permintaan ke server import pengguna melebihi batas waktu. Periksa koneksi lalu coba lagi.',
        );
      }
      throw new ErrorApiImportPengguna(
        'JARINGAN',
        error instanceof Error
          ? error.message
          : 'Gagal terhubung ke server import pengguna.',
      );
    }

    let data: ResponsImportPengguna | null = null;
    try {
      data = teksMentah.trim()
        ? (JSON.parse(teksMentah) as ResponsImportPengguna)
        : null;
    } catch {
      throw new ErrorApiImportPengguna(
        'RESPONS_TIDAK_VALID',
        `Server import pengguna mengembalikan respons tidak valid (HTTP ${respons.status}).`,
      );
    }

    if (!data || typeof data !== 'object') {
      throw new ErrorApiImportPengguna(
        'RESPONS_TIDAK_VALID',
        `Respons server import pengguna kosong atau tidak valid (HTTP ${respons.status}).`,
      );
    }

    if (!respons.ok || !data.ok) {
      throw new ErrorApiImportPengguna(
        'TIDAK_DIKENAL',
        data.pesan ?? `Gagal memproses import pengguna (HTTP ${respons.status}).`,
      );
    }

    return data;
  } finally {
    clearTimeout(timer);
  }
}

type ItemPayloadPraktikan = {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
};

async function cekBentrokJadwalRutinPraktikan(
  db: FirestoreInstance,
  uidPraktikan: string,
  kelasIdTujuan: string,
): Promise<string | null> {
  const kelasTujuanSnap = await getDoc(doc(db, KOLEKSI_KELAS, kelasIdTujuan));
  if (!kelasTujuanSnap.exists()) return null;

  const dataTujuan = kelasTujuanSnap.data() ?? {};
  const hariTujuan = String(dataTujuan.hari ?? '').trim();
  const jamMulaiTujuan = String(dataTujuan.jamMulai ?? '').trim();
  const jamSelesaiTujuan = String(dataTujuan.jamSelesai ?? '').trim();

  if (!hariTujuan || !jamMulaiTujuan || !jamSelesaiTujuan) return null;

  const keanggotaanSnap = await getDocs(
    query(
      collection(db, 'keanggotaan'),
      where('uid', '==', uidPraktikan),
      where('status', '==', 'AKTIF'),
    ),
  );

  const kelasAktifDiikuti: {
    idKelas: string;
    namaPraktikum: string;
    hari?: string;
    jamMulai?: string;
    jamSelesai?: string;
    diarsipkan: boolean;
  }[] = [];

  for (const dokAnggota of keanggotaanSnap.docs) {
    const dataAnggota = dokAnggota.data();
    const peran = String(dataAnggota.peran ?? 'PRAKTIKAN').toUpperCase();
    if (peran !== 'PRAKTIKAN') continue;

    const kelasIdLain = String(dataAnggota.kelasId ?? '').trim();
    if (!kelasIdLain || kelasIdLain === kelasIdTujuan) continue;

    const kelasLainSnap = await getDoc(doc(db, KOLEKSI_KELAS, kelasIdLain));
    if (!kelasLainSnap.exists()) continue;

    const dataKelasLain = kelasLainSnap.data() ?? {};
    if (dataKelasLain.diarsipkan === true) continue;

    kelasAktifDiikuti.push({
      idKelas: kelasIdLain,
      namaPraktikum: String(dataKelasLain.namaPraktikum ?? kelasIdLain),
      hari:
        typeof dataKelasLain.hari === 'string' ? dataKelasLain.hari : undefined,
      jamMulai:
        typeof dataKelasLain.jamMulai === 'string'
          ? dataKelasLain.jamMulai
          : undefined,
      jamSelesai:
        typeof dataKelasLain.jamSelesai === 'string'
          ? dataKelasLain.jamSelesai
          : undefined,
      diarsipkan: false,
    });
  }

  const bentrokRutin = cekBentrokJadwalKelas(
    {
      idKelas: kelasIdTujuan,
      hari: hariTujuan,
      jamMulai: jamMulaiTujuan,
      jamSelesai: jamSelesaiTujuan,
    },
    kelasAktifDiikuti,
  );

  if (bentrokRutin) {
    const profilSnap = await getDoc(doc(db, 'pengguna', uidPraktikan));
    const profil = profilSnap.data();
    const namaPraktikan =
      typeof profil?.nama === 'string' && profil.nama.trim()
        ? profil.nama.trim()
        : uidPraktikan;
    const idPraktikan =
      typeof profil?.nim === 'string' && profil.nim.trim()
        ? profil.nim.trim()
        : uidPraktikan;
    const identitasPraktikan =
      namaPraktikan === uidPraktikan
        ? uidPraktikan
        : `${namaPraktikan} (${idPraktikan})`;
    return `Jadwal praktikan bentrok untuk Praktikan ${identitasPraktikan} dengan kelas ${bentrokRutin.namaPraktikum} (${bentrokRutin.hari} ${bentrokRutin.jamMulai} - ${bentrokRutin.jamSelesai}).`;
  }

  return null;
}

export async function simpanBulkPraktikan(
  kelasId: string,
  daftarBaris: BarisBulkPraktikan[],
  opsi?: OpsiSimpanBulk,
): Promise<Hasil<HasilSimpanBulk>> {
  const hasil: HasilSimpanBulk = {
    totalDiproses: daftarBaris.length,
    berhasil: 0,
    gagal: 0,
    detailGagal: [],
    akunDiproses: [],
  };

  if (daftarBaris.length === 0) {
    return { ok: true, data: hasil };
  }

  const kelasIdBersih = kelasId.trim();
  const nimTerpakai: SetString = new Set();
  const payloadKandidat: ItemPayloadPraktikan[] = [];

  for (const baris of daftarBaris) {
    const raw = baris.data ?? {};
    const cek = validasiBarisPraktikan(raw, nimTerpakai);

    if (!cek.lengkap) {
      hasil.gagal += 1;
      hasil.detailGagal.push({
        nomorBaris: baris.nomorBaris,
        pesan: cek.pesanError.join(' '),
      });
      continue;
    }

    payloadKandidat.push({
      nomorBaris: baris.nomorBaris,
      nim: String(raw.nim).trim(),
      nama: String(raw.nama).trim(),
      email: String(raw.email).trim().toLowerCase(),
    });
  }

  if (payloadKandidat.length === 0) {
    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  }

  // Cek bentrok jadwal rutin kelas maupun sesi mendatang (±10 menit) bagi praktikan eksisting
  const payloadValid: ItemPayloadPraktikan[] = [];
  if (isFirebaseAvailable && kelasIdBersih) {
    const { db } = getFirebaseServices();
    for (const item of payloadKandidat) {
      try {
        const penggunaSnap = await getDocs(
          query(
            collection(db, 'pengguna'),
            where('peran', '==', 'PRAKTIKAN'),
            where('nim', '==', item.nim),
            limit(1),
          ),
        );

        if (!penggunaSnap.empty) {
          const uidPraktikan = penggunaSnap.docs[0].id;
          const pesanBentrokRutin = await cekBentrokJadwalRutinPraktikan(
            db,
            uidPraktikan,
            kelasIdBersih,
          );
          if (pesanBentrokRutin) {
            hasil.gagal += 1;
            hasil.detailGagal.push({
              nomorBaris: item.nomorBaris,
              pesan: pesanBentrokRutin,
            });
            continue;
          }

          const cekBentrokSesi = await cekBentrokPraktikanDiKelasTujuan(
            db,
            uidPraktikan,
            kelasIdBersih,
          );
          if (!cekBentrokSesi.ok) {
            hasil.gagal += 1;
            hasil.detailGagal.push({
              nomorBaris: item.nomorBaris,
              pesan: cekBentrokSesi.pesan,
            });
            continue;
          }
        }
      } catch (error) {
        hasil.gagal += 1;
        hasil.detailGagal.push({
          nomorBaris: item.nomorBaris,
          pesan:
            error instanceof Error
              ? `Validasi bentrok gagal: ${error.message}`
              : 'Validasi bentrok gagal. Baris tidak dikirim ke server.',
        });
        continue;
      }

      payloadValid.push(item);
    }
  } else {
    payloadValid.push(...payloadKandidat);
  }

  if (payloadValid.length === 0) {
    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  }

  try {
    let sudahDiproses = hasil.gagal;
    opsi?.onProgress?.(sudahDiproses, daftarBaris.length);

    const daftarChunk = pecahKeChunk(payloadValid, UKURAN_CHUNK_IMPORT_PENGGUNA);
    for (const chunk of daftarChunk) {
      const respons = await panggilApiImportPengguna({
        peranTarget: 'PRAKTIKAN',
        kelasId: kelasIdBersih,
        daftarPengguna: chunk,
      });

      const dataHasil = respons.data;
      hasil.berhasil += Number(dataHasil?.berhasil ?? 0);
      hasil.gagal += Number(dataHasil?.gagal ?? 0);
      if (Array.isArray(dataHasil?.detailGagal)) {
        hasil.detailGagal.push(...dataHasil.detailGagal);
      }
      if (Array.isArray(dataHasil?.akunDiproses)) {
        hasil.akunDiproses?.push(...dataHasil.akunDiproses);
      }

      sudahDiproses = Math.min(daftarBaris.length, sudahDiproses + chunk.length);
      opsi?.onProgress?.(sudahDiproses, daftarBaris.length);
    }

    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  } catch (error) {
    return petakanErrorImportPengguna(
      error,
      'Gagal menyimpan bulk praktikan.',
    );
  }
}

type ItemPayloadAsisten = {
  nomorBaris: number;
  nim: string;
  nama: string;
  email: string;
  mataKuliah: string;
  kodeKelas: string;
  tahun: number;
};

export async function simpanBulkAsisten(
  daftarBaris: BarisBulkAsisten[],
  opsi?: OpsiSimpanBulk,
): Promise<Hasil<HasilSimpanBulk>> {
  const hasil: HasilSimpanBulk = {
    totalDiproses: daftarBaris.length,
    berhasil: 0,
    gagal: 0,
    detailGagal: [],
    akunDiproses: [],
  };

  if (daftarBaris.length === 0) {
    return { ok: true, data: hasil };
  }

  const jumlahPerKelas: Map<string, number> = new Map();
  const asistenKelasTerpakai: SetString = new Set();
  const kunciTerpakai = {
    jumlahPerKelas,
    asistenKelasTerpakai,
  };

  const payloadValid: ItemPayloadAsisten[] = [];

  for (const baris of daftarBaris) {
    const raw = baris.data ?? {};
    const errTahun = cekTahunMinimalSekarang(raw.tahun);
    const cek = validasiBarisAsisten(raw, kunciTerpakai);

    const semuaError = [
      ...(errTahun ? [errTahun] : []),
      ...cek.pesanError,
    ];

    if (semuaError.length > 0 || !cek.lengkap) {
      hasil.gagal += 1;
      hasil.detailGagal.push({
        nomorBaris: baris.nomorBaris,
        pesan: semuaError.join(' '),
      });
      continue;
    }

    payloadValid.push({
      nomorBaris: baris.nomorBaris,
      nim: String(raw.nim).trim(),
      nama: String(raw.nama).trim(),
      email: String(raw.email).trim().toLowerCase(),
      mataKuliah: String(raw.mataKuliah).trim(),
      kodeKelas: String(raw.kodeKelas).trim().toUpperCase(),
      tahun: Number(raw.tahun),
    });
  }

  if (payloadValid.length === 0) {
    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  }

  try {
    let sudahDiproses = hasil.gagal;
    opsi?.onProgress?.(sudahDiproses, daftarBaris.length);

    const daftarChunk = pecahKeChunk(payloadValid, UKURAN_CHUNK_IMPORT_PENGGUNA);
    for (const chunk of daftarChunk) {
      const respons = await panggilApiImportPengguna({
        peranTarget: 'ASISTEN',
        daftarPengguna: chunk,
      });

      const dataHasil = respons.data;
      hasil.berhasil += Number(dataHasil?.berhasil ?? 0);
      hasil.gagal += Number(dataHasil?.gagal ?? 0);
      if (Array.isArray(dataHasil?.detailGagal)) {
        hasil.detailGagal.push(...dataHasil.detailGagal);
      }
      if (Array.isArray(dataHasil?.akunDiproses)) {
        hasil.akunDiproses?.push(...dataHasil.akunDiproses);
      }

      sudahDiproses = Math.min(daftarBaris.length, sudahDiproses + chunk.length);
      opsi?.onProgress?.(sudahDiproses, daftarBaris.length);
    }

    opsi?.onProgress?.(daftarBaris.length, daftarBaris.length);
    return { ok: true, data: hasil };
  } catch (error) {
    return petakanErrorImportPengguna(
      error,
      'Gagal menyimpan bulk asisten.',
    );
  }
}

export async function simpanSingleKelasLab(
  input: Partial<InputBulkKelasLab>,
): Promise<Hasil<HasilSimpanBulk>> {
  return simpanBulkKelasLab([
    {
      idBaris: 'kelas-lab-single',
      nomorBaris: 1,
      data: input,
      status: 'PENDING',
      pesanError: [],
      lengkap: true,
    },
  ]);
}

export async function simpanSinglePraktikan(
  kelasId: string,
  input: Partial<InputBulkPraktikan>,
): Promise<Hasil<HasilSimpanBulk>> {
  return simpanBulkPraktikan(kelasId, [
    {
      idBaris: 'praktikan-single',
      nomorBaris: 1,
      data: input,
      status: 'PENDING',
      pesanError: [],
      lengkap: true,
    },
  ]);
}

export async function simpanSingleAsisten(
  input: Partial<InputBulkAsisten>,
): Promise<Hasil<HasilSimpanBulk>> {
  return simpanBulkAsisten([
    {
      idBaris: 'asisten-single',
      nomorBaris: 1,
      data: input,
      status: 'PENDING',
      pesanError: [],
      lengkap: true,
    },
  ]);
}

export const simpanSatuKelasLab = simpanSingleKelasLab;
export const simpanSatuPraktikan = simpanSinglePraktikan;
export const simpanSatuAsisten = simpanSingleAsisten;
export type HasilBulkInsert = HasilSimpanBulk;