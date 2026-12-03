import {
  MAKS_ASISTEN_PER_KELAS,
  NOMINAL_DENDA_TETAP_RUPIAH,
} from '@/constants/kelas';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type { AlasanGagal, Hasil, Kelas } from '@/types';
import {
  ambilDaftarAsistenKelas,
  cekBentrokJadwalKelas,
  hitungJamSelesaiOtomatis,
  validasiJadwalKelas,
  validasiMaksAsisten,
} from '@/utils/validasi-form';
import {
  apakahWaktuSesiBentrok,
  formatPesanBentrokSesi,
  hitungWaktuSelesaiDefault,
} from '@/utils/validasi-sesi';
import {
  Timestamp,
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from '@react-native-firebase/firestore';

const PANJANG_MAKS_NAMA = 100;
const GRACE_PERIOD_MAKS_MENIT = 120;
const JEDA_MINIMAL_LAB_MENIT = 10;

export interface InputKelasAslab {
  namaPraktikum: string;
  mataKuliah?: string;
  kodeKelas?: string;
  tahun?: number;
  hari: string;
  jamMulai: string;
  jamSelesai?: string;
  asistenUid?: string;
  asistenUids?: string[];
  labId: string;
  gracePeriodMenit: number;
}

function gagal(alasan: AlasanGagal, pesan: string): Hasil {
  return { ok: false, alasan, pesan };
}

function keDate(nilai: unknown): Date | null {
  if (nilai instanceof Timestamp) {
    return nilai.toDate();
  }
  if (
    nilai !== null &&
    typeof nilai === 'object' &&
    'toDate' in nilai &&
    typeof (nilai as { toDate: unknown }).toDate === 'function'
  ) {
    return (nilai as { toDate: () => Date }).toDate();
  }
  return null;
}

function jamKeMenit(jam: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(jam.trim());
  if (!match) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

function ekstrakKomponenNamaPraktikum(
  namaPraktikum: string,
  mataKuliahInput?: string,
  kodeKelasInput?: string,
  tahunInput?: number,
): {
  mataKuliah: string;
  kodeKelas: string;
  tahun: number | null;
} {
  const match = /^(.+?)\s+([A-Za-z0-9]{2})\s*-\s*(\d{4})$/.exec(
    namaPraktikum.trim(),
  );

  const mataKuliah =
    mataKuliahInput?.trim() || (match ? match[1].trim() : namaPraktikum.trim());
  const kodeKelas =
    kodeKelasInput?.trim().toUpperCase() ||
    (match ? match[2].toUpperCase() : '');
  const tahun =
    typeof tahunInput === 'number' && Number.isInteger(tahunInput)
      ? tahunInput
      : match
        ? Number(match[3])
        : null;

  return { mataKuliah, kodeKelas, tahun };
}

function validasiRentangAngka(
  nilai: unknown,
  label: string,
  maks: number,
): string | null {
  if (
    typeof nilai !== 'number' ||
    !Number.isInteger(nilai) ||
    nilai < 0 ||
    nilai > maks
  ) {
    return `${label} harus berupa bilangan bulat antara 0 hingga ${maks.toLocaleString('id-ID')}.`;
  }
  return null;
}

function normalisasiLabId(labId: string | null | undefined): string | null {
  if (typeof labId !== 'string') return null;
  const trimmed = labId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function normalisasiAsistenUids(
  asistenUids?: string[],
  asistenUid?: string,
): string[] {
  const gabungan = [
    ...(Array.isArray(asistenUids) ? asistenUids : []),
    asistenUid ?? '',
  ]
    .map((uid) => uid.trim())
    .filter(Boolean);

  return Array.from(new Set(gabungan));
}

async function pastikanAslabAktif(
  db: ReturnType<typeof getFirebaseServices>['db'],
  uid: string,
): Promise<Hasil | null> {
  const profil = await getDoc(doc(db, 'pengguna', uid));
  if (!profil.exists() || profil.data()?.peran !== 'ASLAB') {
    return gagal(
      'TIDAK_BERWENANG',
      'Hanya Asisten Laboratorium (Aslab) yang dapat mengelola kelas.',
    );
  }
  return null;
}

async function ambilSemuaKelasAktif(
  db: ReturnType<typeof getFirebaseServices>['db'],
): Promise<Kelas[]> {
  const snap = await getDocs(
    query(collection(db, 'kelas'), where('diarsipkan', '==', false)),
  );
  return snap.docs.map((dok) => petakanDokumenKelas(dok.id, dok.data() ?? {}));
}

function validasiBentrokUntukDaftarAsisten(
  asistenUids: string[],
  kelasTarget: Pick<Kelas, 'idKelas' | 'hari' | 'jamMulai' | 'jamSelesai'>,
  semuaKelasAktif: Kelas[],
): Hasil | null {
  for (const uidAsisten of asistenUids) {
    const kelasMilikAsisten = semuaKelasAktif.filter((k) =>
      ambilDaftarAsistenKelas(k).includes(uidAsisten),
    );
    const bentrok = cekBentrokJadwalKelas(kelasTarget, kelasMilikAsisten);
    if (bentrok) {
      return gagal(
        'JADWAL_BENTROK',
        `Jadwal asisten bentrok untuk Asisten ${uidAsisten} dengan kelas ${bentrok.namaPraktikum} (${bentrok.hari} ${bentrok.jamMulai} - ${bentrok.jamSelesai}).`,
      );
    }
  }
  return null;
}

async function validasiBentrokUntukDaftarAsistenDenganIdentitas(
  db: ReturnType<typeof getFirebaseServices>['db'],
  asistenUids: string[],
  kelasTarget: Pick<Kelas, 'idKelas' | 'hari' | 'jamMulai' | 'jamSelesai'>,
  semuaKelasAktif: Kelas[],
): Promise<Hasil | null> {
  const hasilBentrok = validasiBentrokUntukDaftarAsisten(
    asistenUids,
    kelasTarget,
    semuaKelasAktif,
  );
  if (!hasilBentrok || hasilBentrok.ok) return hasilBentrok;

  for (const uidAsisten of asistenUids) {
    const kelasBentrok = semuaKelasAktif
      .filter((kelas) => ambilDaftarAsistenKelas(kelas).includes(uidAsisten))
      .find((kelas) => cekBentrokJadwalKelas(kelasTarget, [kelas]));
    if (!kelasBentrok) continue;

    const profilSnap = await getDoc(doc(db, 'pengguna', uidAsisten));
    const profil = profilSnap.data();
    const namaAsisten =
      typeof profil?.nama === 'string' && profil.nama.trim()
        ? profil.nama.trim()
        : uidAsisten;
    const idAsisten =
      typeof profil?.nim === 'string' && profil.nim.trim()
        ? profil.nim.trim()
        : uidAsisten;
    const identitasAsisten =
      namaAsisten === uidAsisten
        ? uidAsisten
        : `${namaAsisten} (${idAsisten})`;

    return gagal(
      'JADWAL_BENTROK',
      `Jadwal asisten bentrok untuk Asisten ${identitasAsisten} dengan kelas ${kelasBentrok.namaPraktikum} (${kelasBentrok.hari} ${kelasBentrok.jamMulai} - ${kelasBentrok.jamSelesai}).`,
    );
  }

  return hasilBentrok;
}

function validasiBentrokRuangLab(
  kelasTarget: Pick<
    Kelas,
    'idKelas' | 'labId' | 'hari' | 'jamMulai' | 'jamSelesai'
  >,
  semuaKelasAktif: Kelas[],
): Hasil | null {
  const labTarget = normalisasiLabId(kelasTarget.labId);
  const hariTarget = (kelasTarget.hari ?? '').trim().toLowerCase();
  const mulaiBaru = kelasTarget.jamMulai
    ? jamKeMenit(kelasTarget.jamMulai)
    : null;
  const selesaiBaru = kelasTarget.jamSelesai
    ? jamKeMenit(kelasTarget.jamSelesai)
    : null;

  if (!labTarget || !hariTarget || mulaiBaru === null || selesaiBaru === null) {
    return null;
  }

  for (const kelasLain of semuaKelasAktif) {
    if (kelasTarget.idKelas && kelasLain.idKelas === kelasTarget.idKelas) {
      continue;
    }
    if (normalisasiLabId(kelasLain.labId) !== labTarget) continue;
    if ((kelasLain.hari ?? '').trim().toLowerCase() !== hariTarget) continue;
    if (!kelasLain.jamMulai || !kelasLain.jamSelesai) continue;

    const mulaiLama = jamKeMenit(kelasLain.jamMulai);
    const selesaiLama = jamKeMenit(kelasLain.jamSelesai);
    if (mulaiLama === null || selesaiLama === null) continue;

    if (
      mulaiBaru < selesaiLama + JEDA_MINIMAL_LAB_MENIT &&
      selesaiBaru + JEDA_MINIMAL_LAB_MENIT > mulaiLama
    ) {
      return gagal(
        'JADWAL_BENTROK',
        `Ruang lab ${labTarget} bentrok atau jeda kurang dari ${JEDA_MINIMAL_LAB_MENIT} menit dengan kelas ${kelasLain.namaPraktikum} (${kelasLain.hari} ${kelasLain.jamMulai} - ${kelasLain.jamSelesai}).`,
      );
    }
  }

  return null;
}

/**
 * Mengecek bentrok pada sesi-sesi mendatang ('BELUM_DIBUKA' | 'DIBUKA') milik kelas `idKelas`
 * ketika asisten atau lab pada master kelas diubah.
 */
async function validasiBentrokSesiMendatangKelas(
  db: ReturnType<typeof getFirebaseServices>['db'],
  idKelas: string,
  asistenUidsFinal: string[],
  labIdBaruJikaDiubah?: string | null,
  semuaKelasAktif?: Kelas[],
): Promise<Hasil | null> {
  const [sesiKelasSnap, kelasIniSnap] = await Promise.all([
    getDocs(query(collection(db, 'sesi'), where('kelasId', '==', idKelas))),
    getDoc(doc(db, 'kelas', idKelas)),
  ]);

  const kelasAktifList = semuaKelasAktif ?? (await ambilSemuaKelasAktif(db));
  const petaKelas = new Map(kelasAktifList.map((k) => [k.idKelas, k]));
  const dataKelasIni = kelasIniSnap.data() ?? {};

  const sesiMendatangIni: Array<{
    idSesi: string;
    judul: string;
    labId: string | null;
    mulai: Date;
    selesai: Date;
  }> = [];

  for (const dok of sesiKelasSnap.docs) {
    const d = dok.data();
    if (d.diarsipkan === true) continue;
    if (d.statusSesi !== 'BELUM_DIBUKA' && d.statusSesi !== 'DIBUKA') continue;
    const mulai = keDate(d.waktuMulai);
    if (!mulai) continue;
    const selesai =
      keDate(d.waktuSelesai) ??
      hitungWaktuSelesaiDefault(
        mulai,
        typeof dataKelasIni.jamMulai === 'string'
          ? dataKelasIni.jamMulai
          : undefined,
        typeof dataKelasIni.jamSelesai === 'string'
          ? dataKelasIni.jamSelesai
          : undefined,
      );

    sesiMendatangIni.push({
      idSesi: dok.id,
      judul: typeof d.judul === 'string' ? d.judul : '',
      labId:
        labIdBaruJikaDiubah !== undefined
          ? normalisasiLabId(labIdBaruJikaDiubah)
          : normalisasiLabId(d.labId) ??
            normalisasiLabId(
              typeof dataKelasIni.labId === 'string'
                ? dataKelasIni.labId
                : null,
            ),
      mulai,
      selesai,
    });
  }

  if (sesiMendatangIni.length === 0) {
    return null;
  }

  const semuaSesiSnap = await getDocs(collection(db, 'sesi'));

  for (const dokLain of semuaSesiSnap.docs) {
    const dLain = dokLain.data();
    if (dLain.diarsipkan === true) continue;
    if (dLain.statusSesi !== 'BELUM_DIBUKA' && dLain.statusSesi !== 'DIBUKA') {
      continue;
    }
    const kelasLainId = typeof dLain.kelasId === 'string' ? dLain.kelasId : '';
    if (!kelasLainId || kelasLainId === idKelas) continue;

    const mulaiLain = keDate(dLain.waktuMulai);
    if (!mulaiLain) continue;
    const infoKelasLain = petaKelas.get(kelasLainId);
    const selesaiLain =
      keDate(dLain.waktuSelesai) ??
      hitungWaktuSelesaiDefault(
        mulaiLain,
        infoKelasLain?.jamMulai,
        infoKelasLain?.jamSelesai,
      );

    for (const sesiIni of sesiMendatangIni) {
      if (
        !apakahWaktuSesiBentrok(
          sesiIni.mulai,
          sesiIni.selesai,
          mulaiLain,
          selesaiLain,
        )
      ) {
        continue;
      }

      const labLainId =
        normalisasiLabId(dLain.labId) ??
        normalisasiLabId(infoKelasLain?.labId);
      if (
        sesiIni.labId &&
        labLainId &&
        sesiIni.labId === labLainId
      ) {
        const labSnap = await getDoc(doc(db, 'laboratorium', sesiIni.labId));
        const namaLab =
          labSnap.exists() && typeof labSnap.data()?.nama === 'string'
            ? labSnap.data()!.nama
            : sesiIni.labId;

        return gagal(
          'JADWAL_BENTROK',
          formatPesanBentrokSesi({
            jenis: 'LABORATORIUM',
            namaSumberDaya: namaLab,
            namaKelasPembanding: infoKelasLain?.namaPraktikum ?? kelasLainId,
            judulSesiPembanding:
              typeof dLain.judul === 'string' ? dLain.judul : '',
            waktuMulaiPembanding: mulaiLain,
            waktuSelesaiPembanding: selesaiLain,
          }),
        );
      }

      const asistenKelasLain = infoKelasLain
        ? ambilDaftarAsistenKelas(infoKelasLain)
        : [];
      const asistenBentrok = asistenUidsFinal.find((uid) =>
        asistenKelasLain.includes(uid),
      );

      if (asistenBentrok) {
        const profilSnap = await getDoc(doc(db, 'pengguna', asistenBentrok));
        const profilData = profilSnap.data();
        const namaAsprak =
          profilData &&
          typeof profilData.nama === 'string' &&
          profilData.nama.trim()
            ? profilData.nama.trim()
            : asistenBentrok;
        const nimAsprak =
          profilData &&
          typeof profilData.nim === 'string' &&
          profilData.nim.trim()
            ? ` (${profilData.nim.trim()})`
            : '';

        return gagal(
          'JADWAL_BENTROK',
          formatPesanBentrokSesi({
            jenis: 'ASPRAK',
            namaSumberDaya: `${namaAsprak}${nimAsprak}`,
            namaKelasPembanding: infoKelasLain?.namaPraktikum ?? kelasLainId,
            judulSesiPembanding:
              typeof dLain.judul === 'string' ? dLain.judul : '',
            waktuMulaiPembanding: mulaiLain,
            waktuSelesaiPembanding: selesaiLain,
          }),
        );
      }
    }
  }

  return null;
}

function petakanDokumenKelas(idKelas: string, d: Record<string, unknown>): Kelas {
  const asistenUids = ambilDaftarAsistenKelas({
    asistenUid: String(d.asistenUid ?? ''),
    asistenUids: Array.isArray(d.asistenUids)
      ? d.asistenUids.filter((x): x is string => typeof x === 'string')
      : undefined,
  });

  return {
    idKelas,
    namaPraktikum: String(d.namaPraktikum ?? ''),
    mataKuliah: typeof d.mataKuliah === 'string' ? d.mataKuliah : undefined,
    kodeKelas: typeof d.kodeKelas === 'string' ? d.kodeKelas : undefined,
    tahun: typeof d.tahun === 'number' ? d.tahun : undefined,
    hari: typeof d.hari === 'string' ? d.hari : undefined,
    jamMulai: typeof d.jamMulai === 'string' ? d.jamMulai : undefined,
    jamSelesai: typeof d.jamSelesai === 'string' ? d.jamSelesai : undefined,
    asistenUid: asistenUids[0] ?? String(d.asistenUid ?? ''),
    asistenUids,
    labId: typeof d.labId === 'string' && d.labId.trim() ? d.labId : null,
    gracePeriodMenit:
      typeof d.gracePeriodMenit === 'number' ? d.gracePeriodMenit : 0,
    nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
    diarsipkan: Boolean(d.diarsipkan),
    dibuatPada: keDate(d.dibuatPada),
    diperbaruiPada: keDate(d.diperbaruiPada),
  };
}

function petakanError(error: unknown): Hasil {
  const rawKode =
    error !== null && typeof error === 'object' && 'code' in error
      ? String((error as { code?: unknown }).code)
      : '';
  const kode = rawKode.replace(/^firestore\//, '');

  switch (kode) {
    case 'permission-denied':
      return gagal(
        'TIDAK_BERWENANG',
        'Anda tidak memiliki izin untuk mengelola kelas ini.',
      );
    case 'unauthenticated':
      return gagal(
        'AUTENTIKASI_GAGAL',
        'Sesi login tidak valid. Silakan masuk kembali.',
      );
    case 'not-found':
      return gagal('DATA_TIDAK_DITEMUKAN', 'Data kelas tidak ditemukan.');
    case 'unavailable':
    case 'network-request-failed':
      return gagal(
        'JARINGAN',
        'Koneksi bermasalah. Periksa internet Anda lalu coba lagi.',
      );
    case 'deadline-exceeded':
      return gagal(
        'TIMEOUT',
        'Permintaan melebihi batas waktu. Silakan coba lagi.',
      );
    default:
      return gagal(
        'TIDAK_DIKENAL',
        'Terjadi kesalahan saat memproses data kelas.',
      );
  }
}

async function pastikanTidakAdaSesiDibuka(idKelas: string): Promise<Hasil | null> {
  const { db } = getFirebaseServices();
  const sesiSnap = await getDocs(
    query(collection(db, 'sesi'), where('kelasId', '==', idKelas)),
  );
  const adaSesiDibuka = sesiSnap.docs.some(
    (d) => d.data()?.diarsipkan !== true && d.data()?.statusSesi === 'DIBUKA',
  );
  if (adaSesiDibuka) {
    return gagal(
      'INPUT_TIDAK_VALID',
      'Tutup sesi praktikum yang sedang berlangsung sebelum mengarsipkan kelas.',
    );
  }
  return null;
}

/**
 * Menambahkan kelas baru oleh ASLAB dengan jadwal rutin (hari, jamMulai, jamSelesai)
 * serta maksimal 2 asisten pengampu.
 */
export async function tambahKelasAslab(input: InputKelasAslab): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk menambah kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, user.uid);
  if (akses) return akses;

  const nama = input.namaPraktikum.trim();
  if (nama.length === 0) {
    return gagal('INPUT_TIDAK_VALID', 'Nama praktikum wajib diisi.');
  }
  if (nama.length > PANJANG_MAKS_NAMA) {
    return gagal(
      'INPUT_TIDAK_VALID',
      `Nama praktikum maksimal ${PANJANG_MAKS_NAMA} karakter.`,
    );
  }

  const hari = (input.hari ?? '').trim();
  const jamMulai = (input.jamMulai ?? '').trim();
  const jamSelesai =
    (input.jamSelesai ?? '').trim() || hitungJamSelesaiOtomatis(jamMulai);

  const errJadwal = validasiJadwalKelas(hari, jamMulai, jamSelesai);
  if (errJadwal) {
    return gagal('INPUT_TIDAK_VALID', errJadwal);
  }

  const asistenUids = normalisasiAsistenUids(
    input.asistenUids,
    input.asistenUid,
  );
  if (asistenUids.length === 0) {
    return gagal('INPUT_TIDAK_VALID', 'Minimal pilih 1 asisten pengampu.');
  }
  const errMaksAsisten = validasiMaksAsisten(asistenUids);
  if (errMaksAsisten) {
    return gagal('INPUT_TIDAK_VALID', errMaksAsisten);
  }

  const labId = normalisasiLabId(input.labId);
  if (!labId) {
    return gagal('INPUT_TIDAK_VALID', 'Laboratorium wajib dipilih.');
  }

  const errGrace = validasiRentangAngka(
    input.gracePeriodMenit,
    'Grace period (menit)',
    GRACE_PERIOD_MAKS_MENIT,
  );
  if (errGrace) {
    return gagal('INPUT_TIDAK_VALID', errGrace);
  }

  const komponen = ekstrakKomponenNamaPraktikum(
    nama,
    input.mataKuliah,
    input.kodeKelas,
    input.tahun,
  );

  try {
    const semuaKelasAktif = await ambilSemuaKelasAktif(db);
    const gagalBentrokAsisten =
      await validasiBentrokUntukDaftarAsistenDenganIdentitas(
        db,
        asistenUids,
        { idKelas: '', hari, jamMulai, jamSelesai },
        semuaKelasAktif,
      );
    if (gagalBentrokAsisten) return gagalBentrokAsisten;

    const gagalBentrokLab = validasiBentrokRuangLab(
      { idKelas: '', labId, hari, jamMulai, jamSelesai },
      semuaKelasAktif,
    );
    if (gagalBentrokLab) return gagalBentrokLab;

    await addDoc(collection(db, 'kelas'), {
      namaPraktikum: nama,
      mataKuliah: komponen.mataKuliah,
      ...(komponen.kodeKelas ? { kodeKelas: komponen.kodeKelas } : {}),
      ...(komponen.tahun !== null ? { tahun: komponen.tahun } : {}),
      hari,
      jamMulai,
      jamSelesai,
      asistenUid: asistenUids[0] ?? '',
      asistenUids,
      labId,
      gracePeriodMenit: input.gracePeriodMenit,
      nominalDenda: NOMINAL_DENDA_TETAP_RUPIAH,
      diarsipkan: false,
      dibuatPada: serverTimestamp(),
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

/**
 * Mengubah data kelas oleh ASLAB (lintas asisten).
 */
export async function ubahKelasAslab(
  idKelas: string,
  data: Partial<
    Pick<
      Kelas,
      | 'namaPraktikum'
      | 'mataKuliah'
      | 'kodeKelas'
      | 'tahun'
      | 'hari'
      | 'jamMulai'
      | 'jamSelesai'
      | 'asistenUid'
      | 'asistenUids'
      | 'labId'
      | 'gracePeriodMenit'
      | 'diarsipkan'
    >
  >,
): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk mengubah kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, user.uid);
  if (akses) return akses;

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  const payload: Record<string, unknown> = {};

  if (data.namaPraktikum !== undefined) {
    const nama = data.namaPraktikum.trim();
    if (nama.length === 0) {
      return gagal('INPUT_TIDAK_VALID', 'Nama praktikum wajib diisi.');
    }
    if (nama.length > PANJANG_MAKS_NAMA) {
      return gagal(
        'INPUT_TIDAK_VALID',
        `Nama praktikum maksimal ${PANJANG_MAKS_NAMA} karakter.`,
      );
    }
    const komponen = ekstrakKomponenNamaPraktikum(
      nama,
      data.mataKuliah,
      data.kodeKelas,
      data.tahun,
    );
    payload.namaPraktikum = nama;
    payload.mataKuliah = komponen.mataKuliah;
    if (komponen.kodeKelas) payload.kodeKelas = komponen.kodeKelas;
    if (komponen.tahun !== null) payload.tahun = komponen.tahun;
  }

  if (data.hari !== undefined) {
    payload.hari = data.hari.trim();
  }
  if (data.jamMulai !== undefined) {
    payload.jamMulai = data.jamMulai.trim();
  }
  if (data.jamSelesai !== undefined) {
    payload.jamSelesai = data.jamSelesai.trim();
  }

  if (data.asistenUids !== undefined || data.asistenUid !== undefined) {
    const daftarBaru = normalisasiAsistenUids(
      data.asistenUids,
      data.asistenUid,
    );
    const errMaks = validasiMaksAsisten(daftarBaru);
    if (errMaks) {
      return gagal('INPUT_TIDAK_VALID', errMaks);
    }
    payload.asistenUids = daftarBaru;
    payload.asistenUid = daftarBaru[0] ?? '';
  }

  if (data.labId !== undefined) {
    const labId = normalisasiLabId(data.labId);
    if (!labId) {
      return gagal('INPUT_TIDAK_VALID', 'Laboratorium wajib dipilih.');
    }
    payload.labId = labId;
  }

  if (data.gracePeriodMenit !== undefined) {
    const errGrace = validasiRentangAngka(
      data.gracePeriodMenit,
      'Grace period (menit)',
      GRACE_PERIOD_MAKS_MENIT,
    );
    if (errGrace) {
      return gagal('INPUT_TIDAK_VALID', errGrace);
    }
    payload.gracePeriodMenit = data.gracePeriodMenit;
  }

  if (data.diarsipkan !== undefined) {
    if (!data.diarsipkan) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas yang sudah diarsipkan tidak dapat diaktifkan kembali.',
      );
    }
    payload.diarsipkan = true;
  }

  if (Object.keys(payload).length === 0) {
    return gagal('INPUT_TIDAK_VALID', 'Tidak ada perubahan data kelas.');
  }

  payload.nominalDenda = NOMINAL_DENDA_TETAP_RUPIAH;
  payload.diperbaruiPada = serverTimestamp();

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);

    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const kelasSaatIni = snap.data() ?? {};
    if (kelasSaatIni.diarsipkan === true) {
      return gagal(
        'DATA_DIARSIPKAN',
        'Kelas yang sudah diarsipkan tidak dapat diubah.',
      );
    }

    if (payload.diarsipkan === true) {
      const gagalSesi = await pastikanTidakAdaSesiDibuka(id);
      if (gagalSesi) return gagalSesi;
    }

    const hariFinal = String(payload.hari ?? kelasSaatIni.hari ?? '').trim();
    const jamMulaiFinal = String(
      payload.jamMulai ?? kelasSaatIni.jamMulai ?? '',
    ).trim();
    const jamSelesaiFinal =
      String(payload.jamSelesai ?? kelasSaatIni.jamSelesai ?? '').trim() ||
      hitungJamSelesaiOtomatis(jamMulaiFinal);
    const labIdFinal = normalisasiLabId(
      payload.labId !== undefined
        ? (payload.labId as string | null)
        : typeof kelasSaatIni.labId === 'string'
          ? kelasSaatIni.labId
          : null,
    );

    if (
      payload.hari !== undefined ||
      payload.jamMulai !== undefined ||
      payload.jamSelesai !== undefined
    ) {
      const errJadwal = validasiJadwalKelas(
        hariFinal,
        jamMulaiFinal,
        jamSelesaiFinal,
      );
      if (errJadwal) {
        return gagal('INPUT_TIDAK_VALID', errJadwal);
      }
      payload.jamSelesai = jamSelesaiFinal;
    }

    const asistenUidsFinal: string[] = Array.isArray(payload.asistenUids)
      ? (payload.asistenUids as string[])
      : ambilDaftarAsistenKelas({
          asistenUid: String(kelasSaatIni.asistenUid ?? ''),
          asistenUids: Array.isArray(kelasSaatIni.asistenUids)
            ? kelasSaatIni.asistenUids
            : undefined,
        });

    if (asistenUidsFinal.length > MAKS_ASISTEN_PER_KELAS) {
      return gagal(
        'INPUT_TIDAK_VALID',
        `Maksimal ${MAKS_ASISTEN_PER_KELAS} asisten untuk setiap kelas.`,
      );
    }

    if (payload.diarsipkan !== true) {
      const semuaKelasAktif = await ambilSemuaKelasAktif(db);

      if (asistenUidsFinal.length > 0) {
        const gagalBentrokAsisten =
          await validasiBentrokUntukDaftarAsistenDenganIdentitas(
            db,
            asistenUidsFinal,
            {
              idKelas: id,
              hari: hariFinal,
              jamMulai: jamMulaiFinal,
              jamSelesai: jamSelesaiFinal,
            },
            semuaKelasAktif,
          );
        if (gagalBentrokAsisten) return gagalBentrokAsisten;
      }

      const gagalBentrokLab = validasiBentrokRuangLab(
        {
          idKelas: id,
          labId: labIdFinal,
          hari: hariFinal,
          jamMulai: jamMulaiFinal,
          jamSelesai: jamSelesaiFinal,
        },
        semuaKelasAktif,
      );
      if (gagalBentrokLab) return gagalBentrokLab;

      // Validasi sesi mendatang jika jadwal atau sumber daya kelas berubah
      const jadwalKelasDiubah =
        payload.hari !== undefined ||
        payload.jamMulai !== undefined ||
        payload.jamSelesai !== undefined;
      if (
        payload.asistenUids !== undefined ||
        payload.labId !== undefined ||
        jadwalKelasDiubah
      ) {
        const gagalBentrokSesi = await validasiBentrokSesiMendatangKelas(
          db,
          id,
          asistenUidsFinal,
          payload.labId !== undefined
            ? labIdFinal
            : undefined,
          semuaKelasAktif,
        );
        if (gagalBentrokSesi) return gagalBentrokSesi;
      }
    }

    await updateDoc(kelasRef, payload);
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

export async function arsipkanKelasAslab(idKelas: string): Promise<Hasil> {
  return ubahKelasAslab(idKelas, { diarsipkan: true });
}

export async function pulihkanKelasAslab(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  if (!auth.currentUser) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk memulihkan kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, auth.currentUser.uid);
  if (akses) return akses;

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);
    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }
    const data = snap.data() ?? {};
    if (data.diarsipkan !== true) {
      return gagal('INPUT_TIDAK_VALID', 'Kelas ini tidak sedang diarsipkan.');
    }

    const asistenUids = ambilDaftarAsistenKelas({
      asistenUid: String(data.asistenUid ?? ''),
      asistenUids: Array.isArray(data.asistenUids)
        ? data.asistenUids
        : undefined,
    });

    const semuaKelasAktif = await ambilSemuaKelasAktif(db);

    if (asistenUids.length > 0) {
      const gagalBentrokAsisten =
        await validasiBentrokUntukDaftarAsistenDenganIdentitas(
          db,
          asistenUids,
          {
            idKelas: id,
            hari: typeof data.hari === 'string' ? data.hari : undefined,
            jamMulai:
              typeof data.jamMulai === 'string' ? data.jamMulai : undefined,
            jamSelesai:
              typeof data.jamSelesai === 'string' ? data.jamSelesai : undefined,
          },
          semuaKelasAktif,
        );
      if (gagalBentrokAsisten) return gagalBentrokAsisten;
    }

    const gagalBentrokLab = validasiBentrokRuangLab(
      {
        idKelas: id,
        labId: typeof data.labId === 'string' ? data.labId : null,
        hari: typeof data.hari === 'string' ? data.hari : undefined,
        jamMulai:
          typeof data.jamMulai === 'string' ? data.jamMulai : undefined,
        jamSelesai:
          typeof data.jamSelesai === 'string' ? data.jamSelesai : undefined,
      },
      semuaKelasAktif,
    );
    if (gagalBentrokLab) return gagalBentrokLab;

    const gagalBentrokSesi = await validasiBentrokSesiMendatangKelas(
      db,
      id,
      asistenUids,
      undefined,
      semuaKelasAktif,
    );
    if (gagalBentrokSesi) return gagalBentrokSesi;

    await updateDoc(kelasRef, {
      diarsipkan: false,
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

export async function pulihkanKelasAsisten(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk memulihkan kelas.',
    );
  }

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);
    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const data = snap.data() ?? {};
    if (data.diarsipkan !== true) {
      return gagal('INPUT_TIDAK_VALID', 'Kelas ini tidak sedang diarsipkan.');
    }

    const asistenUids = ambilDaftarAsistenKelas({
      asistenUid: String(data.asistenUid ?? ''),
      asistenUids: Array.isArray(data.asistenUids)
        ? data.asistenUids
        : undefined,
    });

    if (!asistenUids.includes(user.uid)) {
      return gagal(
        'TIDAK_BERWENANG',
        'Anda tidak berwenang memulihkan kelas ini.',
      );
    }

    const semuaKelasAktif = await ambilSemuaKelasAktif(db);
    const gagalBentrokAsisten =
      await validasiBentrokUntukDaftarAsistenDenganIdentitas(
        db,
        asistenUids,
        {
          idKelas: id,
          hari: typeof data.hari === 'string' ? data.hari : undefined,
          jamMulai: typeof data.jamMulai === 'string' ? data.jamMulai : undefined,
          jamSelesai:
            typeof data.jamSelesai === 'string' ? data.jamSelesai : undefined,
        },
        semuaKelasAktif,
      );
    if (gagalBentrokAsisten) return gagalBentrokAsisten;

    const gagalBentrokLab = validasiBentrokRuangLab(
      {
        idKelas: id,
        labId: typeof data.labId === 'string' ? data.labId : null,
        hari: typeof data.hari === 'string' ? data.hari : undefined,
        jamMulai:
          typeof data.jamMulai === 'string' ? data.jamMulai : undefined,
        jamSelesai:
          typeof data.jamSelesai === 'string' ? data.jamSelesai : undefined,
      },
      semuaKelasAktif,
    );
    if (gagalBentrokLab) return gagalBentrokLab;

    const gagalBentrokSesi = await validasiBentrokSesiMendatangKelas(
      db,
      id,
      asistenUids,
      undefined,
      semuaKelasAktif,
    );
    if (gagalBentrokSesi) return gagalBentrokSesi;

    await updateDoc(kelasRef, {
      diarsipkan: false,
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

export async function hapusKelasAslab(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk menghapus kelas.',
    );
  }
  const akses = await pastikanAslabAktif(db, user.uid);
  if (akses) return akses;

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);

    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const [sesiSnap, anggotaSnap, presensiSnap, izinSnap] = await Promise.all([
      getDocs(
        query(collection(db, 'sesi'), where('kelasId', '==', id), limit(1)),
      ),
      getDocs(
        query(
          collection(db, 'keanggotaan'),
          where('kelasId', '==', id),
          where('status', '==', 'AKTIF'),
        ),
      ),
      getDocs(
        query(collection(db, 'presensi'), where('kelasId', '==', id), limit(1)),
      ),
      getDocs(
        query(collection(db, 'izin'), where('kelasId', '==', id), limit(1)),
      ),
    ]);

    if (!sesiSnap.empty) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas sudah memiliki riwayat sesi praktikum sehingga tidak dapat dihapus. Gunakan fitur Arsipkan.',
      );
    }

    const adaPraktikanAktif = anggotaSnap.docs.some((d) => {
      const data = d.data();
      const peran = String(data?.peran ?? 'PRAKTIKAN').toUpperCase();
      return data?.status === 'AKTIF' && peran === 'PRAKTIKAN';
    });

    if (adaPraktikanAktif) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas masih memiliki praktikan aktif sehingga tidak dapat dihapus permanen. Gunakan fitur Arsipkan.',
      );
    }

    if (!presensiSnap.empty || !izinSnap.empty) {
      return gagal(
        'INPUT_TIDAK_VALID',
        'Kelas sudah memiliki riwayat presensi atau izin sehingga tidak dapat dihapus. Gunakan fitur Arsipkan.',
      );
    }

    await deleteDoc(kelasRef);
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

export async function arsipkanKelas(idKelas: string): Promise<Hasil> {
  if (!isFirebaseAvailable) {
    return gagal(
      'TIDAK_DIKENAL',
      'Firebase Hadir.in saat ini hanya tersedia di Android.',
    );
  }

  const { auth, db } = getFirebaseServices();
  const user = auth.currentUser;
  if (!user) {
    return gagal(
      'AUTENTIKASI_GAGAL',
      'Anda harus login terlebih dahulu untuk mengarsipkan kelas.',
    );
  }

  const id = idKelas.trim();
  if (!id) {
    return gagal('INPUT_TIDAK_VALID', 'ID kelas tidak valid.');
  }

  try {
    const kelasRef = doc(db, 'kelas', id);
    const snap = await getDoc(kelasRef);

    if (!snap.exists()) {
      return gagal('DATA_TIDAK_DITEMUKAN', 'Kelas tidak ditemukan.');
    }

    const kelasSaatIni = snap.data() ?? {};
    const asistenUids = ambilDaftarAsistenKelas({
      asistenUid: String(kelasSaatIni.asistenUid ?? ''),
      asistenUids: Array.isArray(kelasSaatIni.asistenUids)
        ? kelasSaatIni.asistenUids
        : undefined,
    });

    if (!asistenUids.includes(user.uid)) {
      return gagal(
        'TIDAK_BERWENANG',
        'Anda tidak berwenang mengarsipkan kelas ini.',
      );
    }

    if (kelasSaatIni.diarsipkan === true) {
      return gagal(
        'DATA_DIARSIPKAN',
        'Kelas yang sudah diarsipkan tidak dapat diubah.',
      );
    }

    const gagalSesi = await pastikanTidakAdaSesiDibuka(id);
    if (gagalSesi) return gagalSesi;

    await updateDoc(kelasRef, {
      diarsipkan: true,
      diperbaruiPada: serverTimestamp(),
    });
    return { ok: true, data: undefined };
  } catch (error) {
    return petakanError(error);
  }
}

export function listenSemuaKelas(
  callback: (kelas: Kelas[]) => void,
  onError: (error: Error) => void,
  sertakanArsip = false,
): () => void {
  if (!isFirebaseAvailable) {
    onError(
      new Error('Firebase Hadir.in saat ini hanya tersedia di Android.'),
    );
    return () => {};
  }

  const { db } = getFirebaseServices();
  const q = sertakanArsip
    ? query(collection(db, 'kelas'))
    : query(collection(db, 'kelas'), where('diarsipkan', '==', false));

  return onSnapshot(
    q,
    (snapshot) => {
      const daftarKelas: Kelas[] = snapshot.docs.map((docSnap) =>
        petakanDokumenKelas(docSnap.id, docSnap.data()),
      );

      daftarKelas.sort((a, b) => {
        const waktuA = a.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
        const waktuB = b.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
        return waktuB - waktuA;
      });

      callback(daftarKelas);
    },
    (error) => {
      onError(error);
    },
  );
}

/**
 * Mendengarkan daftar kelas milik asisten (mendukung array asistenUids maupun field tunggal asistenUid).
 */
export function listenKelasAsisten(
  uid: string,
  callback: (kelas: Kelas[]) => void,
  onError: (error: Error) => void,
  sertakanArsip = false,
): () => void {
  const uidBersih = uid.trim();
  if (!uidBersih) {
    callback([]);
    return () => {};
  }

  if (!isFirebaseAvailable) {
    onError(
      new Error('Firebase Hadir.in saat ini hanya tersedia di Android.'),
    );
    return () => {};
  }

  const { db } = getFirebaseServices();
  const syaratArsip = sertakanArsip
    ? []
    : [where('diarsipkan', '==', false)];

  const qArray = query(
    collection(db, 'kelas'),
    where('asistenUids', 'array-contains', uidBersih),
    ...syaratArsip,
  );
  const qTunggal = query(
    collection(db, 'kelas'),
    where('asistenUid', '==', uidBersih),
    ...syaratArsip,
  );

  const hasilArray = new Map<string, Kelas>();
  const hasilTunggal = new Map<string, Kelas>();

  const gabungDanKirim = () => {
    const gabungan = new Map<string, Kelas>([...hasilTunggal, ...hasilArray]);
    const daftarKelas = Array.from(gabungan.values());
    daftarKelas.sort((a, b) => {
      const waktuA = a.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
      const waktuB = b.dibuatPada?.getTime() ?? Number.MAX_SAFE_INTEGER;
      return waktuB - waktuA;
    });
    callback(daftarKelas);
  };

  const unsubArray = onSnapshot(
    qArray,
    (snapshot) => {
      hasilArray.clear();
      for (const docSnap of snapshot.docs) {
        hasilArray.set(
          docSnap.id,
          petakanDokumenKelas(docSnap.id, docSnap.data()),
        );
      }
      gabungDanKirim();
    },
    onError,
  );

  const unsubTunggal = onSnapshot(
    qTunggal,
    (snapshot) => {
      hasilTunggal.clear();
      for (const docSnap of snapshot.docs) {
        hasilTunggal.set(
          docSnap.id,
          petakanDokumenKelas(docSnap.id, docSnap.data()),
        );
      }
      gabungDanKirim();
    },
    onError,
  );

  return () => {
    unsubArray();
    unsubTunggal();
  };
}