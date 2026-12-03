import {
  collection,
  doc,
  getDoc,
  getDocs,
  query,
  runTransaction,
  serverTimestamp,
  Timestamp,
  where,
} from '@react-native-firebase/firestore';

import { MAKS_ASISTEN_PER_KELAS } from '@/constants/kelas';
import { getFirebaseServices, isFirebaseAvailable } from '@/lib/firebase';
import type {
  AlasanGagal,
  Hasil,
  InputPindahPeserta,
  Keanggotaan,
  Kelas,
} from '@/types';
import {
  ambilDaftarAsistenKelas,
  cekBentrokJadwalKelas,
} from '@/utils/validasi-form';
import {
  apakahWaktuSesiBentrok,
  formatPesanBentrokSesi,
  hitungWaktuSelesaiDefault,
} from '@/utils/validasi-sesi';
import { cekBentrokPraktikanDiKelasTujuan } from './sesi-service';

function gagal(error: unknown): Hasil<never> {
  if (typeof error === 'object' && error !== null && 'code' in error) {
    const kode = String((error as { code?: unknown }).code).replace(/^firestore\//, '');
    const map: Record<string, { alasan: AlasanGagal; pesan: string }> = {
      'permission-denied': {
        alasan: 'TIDAK_BERWENANG',
        pesan:
          'Hanya asisten laboratorium (Aslab) yang memiliki izin untuk memindahkan peserta atau asisten.',
      },
      unauthenticated: {
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
      },
      unavailable: {
        alasan: 'JARINGAN',
        pesan: 'Koneksi ke server terganggu. Periksa jaringan Anda lalu coba lagi.',
      },
      'network-request-failed': {
        alasan: 'JARINGAN',
        pesan: 'Koneksi ke server terganggu. Periksa jaringan Anda lalu coba lagi.',
      },
      'deadline-exceeded': {
        alasan: 'TIMEOUT',
        pesan: 'Permintaan melebihi batas waktu. Silakan coba lagi.',
      },
    };
    if (kode in map) {
      return { ok: false, ...map[kode] };
    }
  }

  return {
    ok: false,
    alasan: 'TIDAK_DIKENAL',
    pesan:
      error instanceof Error
        ? error.message
        : 'Terjadi kesalahan saat memproses distribusi kelas.',
  };
}

function normalisasiTeks(teks: string): string {
  return teks.trim().replace(/\s+/g, ' ').toLowerCase();
}

function ekstrakTahunKelas(dataKelas: Record<string, unknown>): string {
  if (typeof dataKelas.tahun === 'number' && Number.isFinite(dataKelas.tahun)) {
    return String(Math.trunc(dataKelas.tahun));
  }
  if (typeof dataKelas.tahun === 'string' && dataKelas.tahun.trim()) {
    return dataKelas.tahun.trim();
  }
  const dibuatPada = dataKelas.dibuatPada as { toDate?: () => Date } | undefined;
  if (dibuatPada && typeof dibuatPada.toDate === 'function') {
    return String(dibuatPada.toDate().getFullYear());
  }
  return '';
}

function ekstrakNamaDasarMatkul(dataKelas: Record<string, unknown>): string {
  const mataKuliah = String(dataKelas.mataKuliah ?? '').trim();
  if (mataKuliah) {
    return normalisasiTeks(mataKuliah);
  }
  let bersih = String(dataKelas.namaPraktikum ?? '').trim();
  const tahun = ekstrakTahunKelas(dataKelas);
  const kodeKelas = String(dataKelas.kodeKelas ?? '').trim();
  if (tahun) {
    bersih = bersih.replace(new RegExp(`\\s*-\\s*${tahun}\\s*$`, 'i'), '');
  }
  if (kodeKelas) {
    bersih = bersih.replace(new RegExp(`\\s+${kodeKelas}\\s*$`, 'i'), '');
  }
  return normalisasiTeks(bersih);
}

function konversiKeDate(nilai: unknown): Date | null {
  if (nilai instanceof Timestamp) return nilai.toDate();
  if (nilai instanceof Date) return Number.isNaN(nilai.getTime()) ? null : nilai;
  if (
    typeof nilai === 'object' &&
    nilai !== null &&
    'toDate' in nilai &&
    typeof (nilai as { toDate: unknown }).toDate === 'function'
  ) {
    const d = (nilai as { toDate: () => Date }).toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  return null;
}

/**
 * Mengecek apakah memindahkan asisten `uidAsisten` ke `kelasIdTujuan` (meninggalkan `kelasIdAsal`)
 * menyebabkan bentrok pada level sesi mendatang ('BELUM_DIBUKA' | 'DIBUKA') ±10 menit.
 */
async function cekBentrokSesiAsistenPindah(
  db: ReturnType<typeof getFirebaseServices>['db'],
  uidAsisten: string,
  kelasIdTujuan: string,
  kelasIdAsal: string,
): Promise<Hasil> {
  const [sesiTujuanSnap, semuaKelasAktifSnap, profilAsistenSnap] = await Promise.all([
    getDocs(
      query(
        collection(db, 'sesi'),
        where('kelasId', '==', kelasIdTujuan),
      ),
    ),
    getDocs(query(collection(db, 'kelas'), where('diarsipkan', '==', false))),
    getDoc(doc(db, 'pengguna', uidAsisten)),
  ]);

  const petaKelas = new Map<string, Record<string, unknown>>();
  for (const dok of semuaKelasAktifSnap.docs) {
    petaKelas.set(dok.id, dok.data() ?? {});
  }

  const dataTujuan = petaKelas.get(kelasIdTujuan) ?? {};
  const jamMulaiTujuan =
    typeof dataTujuan.jamMulai === 'string' ? dataTujuan.jamMulai : undefined;
  const jamSelesaiTujuan =
    typeof dataTujuan.jamSelesai === 'string' ? dataTujuan.jamSelesai : undefined;

  const sesiTujuanAktif: Array<{ mulai: Date; selesai: Date }> = [];
  for (const dok of sesiTujuanSnap.docs) {
    const d = dok.data();
    if (d.diarsipkan === true) continue;
    if (d.statusSesi !== 'BELUM_DIBUKA' && d.statusSesi !== 'DIBUKA') continue;
    const mulai = konversiKeDate(d.waktuMulai);
    if (!mulai) continue;
    const selesai =
      konversiKeDate(d.waktuSelesai) ??
      hitungWaktuSelesaiDefault(mulai, jamMulaiTujuan, jamSelesaiTujuan);
    sesiTujuanAktif.push({ mulai, selesai });
  }

  if (sesiTujuanAktif.length === 0) {
    return { ok: true, data: undefined };
  }

  const kelasLainMilikAsisten: string[] = [];
  for (const [kId, kData] of petaKelas.entries()) {
    if (kId === kelasIdTujuan || kId === kelasIdAsal) continue;
    const daftarAsisten = ambilDaftarAsistenKelas({
      asistenUid: String(kData.asistenUid ?? ''),
      asistenUids: Array.isArray(kData.asistenUids) ? kData.asistenUids : undefined,
    });
    if (daftarAsisten.includes(uidAsisten)) {
      kelasLainMilikAsisten.push(kId);
    }
  }

  if (kelasLainMilikAsisten.length === 0) {
    return { ok: true, data: undefined };
  }

  const profilData = profilAsistenSnap.data();
  const namaAsisten =
    profilData && typeof profilData.nama === 'string' && profilData.nama.trim()
      ? profilData.nama.trim()
      : uidAsisten;
  const nimAsisten =
    profilData && typeof profilData.nim === 'string' && profilData.nim.trim()
      ? ` (${profilData.nim.trim()})`
      : '';
  const labelAsisten = `${namaAsisten}${nimAsisten}`;

  for (const kelasLainId of kelasLainMilikAsisten) {
    const kDataLain = petaKelas.get(kelasLainId) ?? {};
    const namaKelasLain =
      typeof kDataLain.namaPraktikum === 'string' && kDataLain.namaPraktikum.trim()
        ? kDataLain.namaPraktikum.trim()
        : kelasLainId;
    const jamMulaiLain =
      typeof kDataLain.jamMulai === 'string' ? kDataLain.jamMulai : undefined;
    const jamSelesaiLain =
      typeof kDataLain.jamSelesai === 'string' ? kDataLain.jamSelesai : undefined;

    const sesiLainSnap = await getDocs(
      query(
        collection(db, 'sesi'),
        where('kelasId', '==', kelasLainId),
      ),
    );

    for (const dokSesi of sesiLainSnap.docs) {
      const d = dokSesi.data();
      if (d.diarsipkan === true) continue;
      if (d.statusSesi !== 'BELUM_DIBUKA' && d.statusSesi !== 'DIBUKA') continue;
      const mulaiLain = konversiKeDate(d.waktuMulai);
      if (!mulaiLain) continue;
      const selesaiLain =
        konversiKeDate(d.waktuSelesai) ??
        hitungWaktuSelesaiDefault(mulaiLain, jamMulaiLain, jamSelesaiLain);

      for (const sesiTujuan of sesiTujuanAktif) {
        if (
          apakahWaktuSesiBentrok(
            sesiTujuan.mulai,
            sesiTujuan.selesai,
            mulaiLain,
            selesaiLain,
          )
        ) {
          return {
            ok: false,
            alasan: 'JADWAL_BENTROK',
            pesan: formatPesanBentrokSesi({
              jenis: 'ASPRAK',
              namaSumberDaya: labelAsisten,
              namaKelasPembanding: namaKelasLain,
              judulSesiPembanding: typeof d.judul === 'string' ? d.judul : '',
              waktuMulaiPembanding: mulaiLain,
              waktuSelesaiPembanding: selesaiLain,
            }),
          };
        }
      }
    }
  }

  return { ok: true, data: undefined };
}

/**
 * Mengambil seluruh anggota aktif pada suatu kelas:
 * - PRAKTIKAN dari koleksi `keanggotaan` (status === 'AKTIF')
 * - ASISTEN (maksimal 2 orang) dari array `kelas.asistenUids` / `kelas.asistenUid`
 */
export async function ambilAnggotaAktifKelas(
  kelasId: string,
): Promise<Hasil<Keanggotaan[]>> {
  const kelasIdBersih = kelasId.trim();
  if (!kelasIdBersih) {
    return { ok: true, data: [] };
  }
  if (!isFirebaseAvailable) {
    return {
      ok: false,
      alasan: 'TIDAK_DIKENAL',
      pesan: 'Firebase hanya tersedia di Android.',
    };
  }

  try {
    const { db } = getFirebaseServices();
    const [snapPraktikan, snapKelas] = await Promise.all([
      getDocs(
        query(
          collection(db, 'keanggotaan'),
          where('kelasId', '==', kelasIdBersih),
          where('peran', '==', 'PRAKTIKAN'),
          where('status', '==', 'AKTIF'),
        ),
      ),
      getDoc(doc(db, 'kelas', kelasIdBersih)),
    ]);

    const daftar: Keanggotaan[] = snapPraktikan.docs.map((item) => {
      const raw = item.data();
      return {
        idKeanggotaan: item.id,
        kelasId: String(raw.kelasId ?? kelasIdBersih),
        uid: String(raw.uid ?? ''),
        nama: String(raw.nama ?? ''),
        nim: String(raw.nim ?? ''),
        peran: 'PRAKTIKAN',
        status: 'AKTIF',
      };
    });

    if (snapKelas.exists()) {
      const dataKelas = snapKelas.data() ?? {};
      const daftarUidAsisten = ambilDaftarAsistenKelas({
        asistenUid: String(dataKelas.asistenUid ?? ''),
        asistenUids: Array.isArray(dataKelas.asistenUids)
          ? dataKelas.asistenUids
          : undefined,
      });

      const profilAsistenList = await Promise.all(
        daftarUidAsisten.map((uid) => getDoc(doc(db, 'pengguna', uid))),
      );

      daftarUidAsisten.forEach((asistenUid, idx) => {
        const snapAsisten = profilAsistenList[idx];
        const dataAsisten = snapAsisten?.exists() ? snapAsisten.data() ?? {} : {};
        daftar.push({
          idKeanggotaan: `asisten_${kelasIdBersih}_${asistenUid}`,
          kelasId: kelasIdBersih,
          uid: asistenUid,
          nama: String(dataAsisten.nama ?? 'Asisten Praktikum'),
          nim: String(dataAsisten.nim ?? '-'),
          peran: 'ASISTEN',
          status: 'AKTIF',
        });
      });
    }

    daftar.sort((a, b) => {
      if (a.peran !== b.peran) {
        return a.peran === 'ASISTEN' ? -1 : 1;
      }
      return a.nama.localeCompare(b.nama, 'id');
    });

    return { ok: true, data: daftar };
  } catch (error) {
    return gagal(error);
  }
}

/**
 * S4-05: Memindahkan PRAKTIKAN atau ASISTEN dari satu kelas ke kelas lain
 * secara atomic tanpa mengubah jadwal ataupun dokumen sesi praktikum.
 */
export async function pindahkanAnggotaKelas(
  input: InputPindahPeserta,
): Promise<Hasil<{ idKeanggotaanBaru: string }>> {
  if (
    !input.idKeanggotaan.trim() ||
    !input.uidPengguna.trim() ||
    !input.kelasIdAsal.trim() ||
    !input.kelasIdTujuan.trim()
  ) {
    return {
      ok: false,
      alasan: 'INPUT_TIDAK_VALID',
      pesan: 'Data anggota, kelas asal, dan kelas tujuan wajib diisi.',
    };
  }

  if (input.kelasIdAsal === input.kelasIdTujuan) {
    return {
      ok: false,
      alasan: 'INPUT_TIDAK_VALID',
      pesan: 'Kelas tujuan harus berbeda dari kelas asal.',
    };
  }

  if (!isFirebaseAvailable) {
    return {
      ok: false,
      alasan: 'TIDAK_DIKENAL',
      pesan: 'Firebase hanya tersedia di Android.',
    };
  }

  try {
    const { auth, db } = getFirebaseServices();
    if (!auth.currentUser?.uid) {
      return {
        ok: false,
        alasan: 'AUTENTIKASI_GAGAL',
        pesan: 'Sesi login Anda telah berakhir. Silakan masuk kembali.',
      };
    }

    const profil = await getDoc(doc(db, 'pengguna', auth.currentUser.uid));
    if (!profil.exists() || profil.data()?.peran !== 'ASLAB') {
      return {
        ok: false,
        alasan: 'TIDAK_BERWENANG',
        pesan:
          'Hanya Asisten Laboratorium (Aslab) yang dapat memindahkan anggota antar-kelas.',
      };
    }

    const refKelasAsal = doc(db, 'kelas', input.kelasIdAsal);
    const refKelasTujuan = doc(db, 'kelas', input.kelasIdTujuan);

    // =========================================================================
    // ALUR PEMINDAHAN ASISTEN (array `asistenUids` maks. 2 + anti-bentrok jadwal)
    // =========================================================================
    if (input.peran === 'ASISTEN') {
      const [snapKelasTujuanAwal, snapSemuaKelasAktif] = await Promise.all([
        getDoc(refKelasTujuan),
        getDocs(query(collection(db, 'kelas'), where('diarsipkan', '==', false))),
      ]);

      if (!snapKelasTujuanAwal.exists()) {
        return {
          ok: false,
          alasan: 'DATA_TIDAK_DITEMUKAN',
          pesan: 'Kelas tujuan tidak ditemukan.',
        };
      }

      const dataTujuanAwal = snapKelasTujuanAwal.data() ?? {};
      if (dataTujuanAwal.diarsipkan === true) {
        return {
          ok: false,
          alasan: 'DATA_DIARSIPKAN',
          pesan: 'Kelas tujuan sudah diarsipkan dan tidak menerima perpindahan.',
        };
      }

      const asistenTujuanAwal = ambilDaftarAsistenKelas({
        asistenUid: String(dataTujuanAwal.asistenUid ?? ''),
        asistenUids: Array.isArray(dataTujuanAwal.asistenUids)
          ? dataTujuanAwal.asistenUids
          : undefined,
      });

      if (asistenTujuanAwal.includes(input.uidPengguna)) {
        return {
          ok: false,
          alasan: 'PESERTA_SUDAH_AKTIF',
          pesan: 'Asisten tersebut sudah bertugas pada kelas tujuan.',
        };
      }

      if (asistenTujuanAwal.length >= MAKS_ASISTEN_PER_KELAS) {
        return {
          ok: false,
          alasan: 'PESERTA_SUDAH_AKTIF',
          pesan: `Kelas tujuan sudah memiliki maksimal ${MAKS_ASISTEN_PER_KELAS} asisten.`,
        };
      }

      const kelasAktifAsisten: Pick<
        Kelas,
        'idKelas' | 'namaPraktikum' | 'hari' | 'jamMulai' | 'jamSelesai' | 'diarsipkan'
      >[] = snapSemuaKelasAktif.docs
        .filter((dok) => dok.id !== input.kelasIdAsal)
        .map((dok) => {
          const d = dok.data() ?? {};
          return {
            idKelas: dok.id,
            namaPraktikum: String(d.namaPraktikum ?? ''),
            hari: typeof d.hari === 'string' ? d.hari : undefined,
            jamMulai: typeof d.jamMulai === 'string' ? d.jamMulai : undefined,
            jamSelesai: typeof d.jamSelesai === 'string' ? d.jamSelesai : undefined,
            diarsipkan: Boolean(d.diarsipkan),
            asistenUid: String(d.asistenUid ?? ''),
            asistenUids: Array.isArray(d.asistenUids) ? d.asistenUids : undefined,
          };
        })
        .filter((k) => ambilDaftarAsistenKelas(k).includes(input.uidPengguna));

      const bentrok = cekBentrokJadwalKelas(
        {
          idKelas: input.kelasIdTujuan,
          hari:
            typeof dataTujuanAwal.hari === 'string'
              ? dataTujuanAwal.hari
              : undefined,
          jamMulai:
            typeof dataTujuanAwal.jamMulai === 'string'
              ? dataTujuanAwal.jamMulai
              : undefined,
          jamSelesai:
            typeof dataTujuanAwal.jamSelesai === 'string'
              ? dataTujuanAwal.jamSelesai
              : undefined,
        },
        kelasAktifAsisten,
      );

      if (bentrok) {
        const profilAsistenSnap = await getDoc(
          doc(db, 'pengguna', input.uidPengguna),
        );
        const profilAsisten = profilAsistenSnap.data();
        const namaAsisten =
          typeof profilAsisten?.nama === 'string' && profilAsisten.nama.trim()
            ? profilAsisten.nama.trim()
            : input.uidPengguna;
        const nimAsisten =
          typeof profilAsisten?.nim === 'string' && profilAsisten.nim.trim()
            ? profilAsisten.nim.trim()
            : '';
        const identitasAsisten =
          namaAsisten === input.uidPengguna
            ? input.uidPengguna
            : `${namaAsisten} (${nimAsisten || input.uidPengguna})`;

        return {
          ok: false,
          alasan: 'JADWAL_BENTROK',
          pesan: `Jadwal asisten ${identitasAsisten} bentrok dengan kelas ${bentrok.namaPraktikum} (${bentrok.hari} ${bentrok.jamMulai} - ${bentrok.jamSelesai}).`,
        };
      }

      // Cek juga bentrok pada level sesi mendatang (±10 menit)
      const bentrokSesiAsisten = await cekBentrokSesiAsistenPindah(
        db,
        input.uidPengguna,
        input.kelasIdTujuan,
        input.kelasIdAsal,
      );
      if (!bentrokSesiAsisten.ok) {
        return bentrokSesiAsisten;
      }

      await runTransaction(db, async (tx) => {
        const [snapKelasAsal, snapKelasTujuan] = await Promise.all([
          tx.get(refKelasAsal),
          tx.get(refKelasTujuan),
        ]);

        if (!snapKelasAsal.exists() || !snapKelasTujuan.exists()) {
          throw new Error('Kelas asal atau kelas tujuan tidak ditemukan.');
        }

        const dataKelasAsal = snapKelasAsal.data() ?? {};
        const dataKelasTujuan = snapKelasTujuan.data() ?? {};

        const asistenAsal = ambilDaftarAsistenKelas({
          asistenUid: String(dataKelasAsal.asistenUid ?? ''),
          asistenUids: Array.isArray(dataKelasAsal.asistenUids)
            ? dataKelasAsal.asistenUids
            : undefined,
        });

        if (!asistenAsal.includes(input.uidPengguna)) {
          throw new Error('Asisten tersebut sudah tidak bertugas pada kelas asal.');
        }

        if (dataKelasTujuan.diarsipkan === true) {
          throw new Error('Kelas tujuan sudah diarsipkan dan tidak menerima perpindahan.');
        }

        const asistenTujuan = ambilDaftarAsistenKelas({
          asistenUid: String(dataKelasTujuan.asistenUid ?? ''),
          asistenUids: Array.isArray(dataKelasTujuan.asistenUids)
            ? dataKelasTujuan.asistenUids
            : undefined,
        });

        if (asistenTujuan.includes(input.uidPengguna)) {
          throw new Error('Asisten tersebut sudah bertugas pada kelas tujuan.');
        }

        if (asistenTujuan.length >= MAKS_ASISTEN_PER_KELAS) {
          throw new Error(
            `Kelas tujuan sudah memiliki maksimal ${MAKS_ASISTEN_PER_KELAS} asisten.`,
          );
        }

        const sisaAsistenAsal = asistenAsal.filter(
          (uid) => uid !== input.uidPengguna,
        );
        const gabunganAsistenTujuan = [...asistenTujuan, input.uidPengguna];

        tx.update(refKelasAsal, {
          asistenUid: sisaAsistenAsal[0] ?? '',
          asistenUids: sisaAsistenAsal,
          diperbaruiPada: serverTimestamp(),
        });

        tx.update(refKelasTujuan, {
          asistenUid: gabunganAsistenTujuan[0] ?? '',
          asistenUids: gabunganAsistenTujuan,
          diperbaruiPada: serverTimestamp(),
        });
      });

      return {
        ok: true,
        data: {
          idKeanggotaanBaru: `asisten_${input.kelasIdTujuan}_${input.uidPengguna}`,
        },
      };
    }

    // =========================================================================
    // ALUR PEMINDAHAN PRAKTIKAN (koleksi `keanggotaan`)
    // =========================================================================
    const [snapKelasTujuanAwal, snapKeanggotaanAktifUser] = await Promise.all([
      getDoc(refKelasTujuan),
      getDocs(
        query(
          collection(db, 'keanggotaan'),
          where('uid', '==', input.uidPengguna),
          where('peran', '==', 'PRAKTIKAN'),
          where('status', '==', 'AKTIF'),
        ),
      ),
    ]);

    if (!snapKelasTujuanAwal.exists()) {
      return {
        ok: false,
        alasan: 'DATA_TIDAK_DITEMUKAN',
        pesan: 'Kelas tujuan tidak ditemukan.',
      };
    }

    const dataTujuanAwal = snapKelasTujuanAwal.data() ?? {};
    const matkulTujuan = ekstrakNamaDasarMatkul(dataTujuanAwal);
    const tahunTujuan = ekstrakTahunKelas(dataTujuanAwal);
    const kelasAktifPraktikan: Array<
      Pick<
        Kelas,
        'idKelas' | 'namaPraktikum' | 'hari' | 'jamMulai' | 'jamSelesai' | 'diarsipkan'
      >
    > = [];

    for (const dokAnggota of snapKeanggotaanAktifUser.docs) {
      const kelasTerdaftarId = String(dokAnggota.data()?.kelasId ?? '').trim();
      if (!kelasTerdaftarId || kelasTerdaftarId === input.kelasIdAsal) continue;

      if (kelasTerdaftarId === input.kelasIdTujuan) {
        return {
          ok: false,
          alasan: 'PESERTA_SUDAH_AKTIF',
          pesan: 'Praktikan tersebut sudah terdaftar aktif pada kelas tujuan.',
        };
      }

      const snapKelasLain = await getDoc(doc(db, 'kelas', kelasTerdaftarId));
      if (!snapKelasLain.exists()) continue;

      const dataLain = snapKelasLain.data() ?? {};
      const matkulSama = ekstrakNamaDasarMatkul(dataLain) === matkulTujuan;
      const tahunSama = ekstrakTahunKelas(dataLain) === tahunTujuan;

      if (matkulSama && tahunSama) {
        return {
          ok: false,
          alasan: 'PESERTA_SUDAH_AKTIF',
          pesan: `Praktikan sudah terdaftar aktif di ${String(dataLain.namaPraktikum ?? 'kelas lain')}. Tidak boleh terdaftar di dua rombel mata kuliah yang sama pada tahun ${tahunTujuan}.`,
        };
      }

      if (dataLain.diarsipkan !== true) {
        kelasAktifPraktikan.push({
          idKelas: kelasTerdaftarId,
          namaPraktikum: String(dataLain.namaPraktikum ?? kelasTerdaftarId),
          hari: typeof dataLain.hari === 'string' ? dataLain.hari : undefined,
          jamMulai:
            typeof dataLain.jamMulai === 'string' ? dataLain.jamMulai : undefined,
          jamSelesai:
            typeof dataLain.jamSelesai === 'string'
              ? dataLain.jamSelesai
              : undefined,
          diarsipkan: false,
        });
      }
    }

    // Cek bentrok jadwal rutin kelas praktikan dengan kelas aktif lainnya
    const bentrokRutinPraktikan = cekBentrokJadwalKelas(
      {
        idKelas: input.kelasIdTujuan,
        hari:
          typeof dataTujuanAwal.hari === 'string'
            ? dataTujuanAwal.hari
            : undefined,
        jamMulai:
          typeof dataTujuanAwal.jamMulai === 'string'
            ? dataTujuanAwal.jamMulai
            : undefined,
        jamSelesai:
          typeof dataTujuanAwal.jamSelesai === 'string'
            ? dataTujuanAwal.jamSelesai
            : undefined,
      },
      kelasAktifPraktikan,
    );

    if (bentrokRutinPraktikan) {
      const profilSnap = await getDoc(doc(db, 'pengguna', input.uidPengguna));
      const profil = profilSnap.data();
      const namaPraktikan =
        typeof profil?.nama === 'string' && profil.nama.trim()
          ? profil.nama.trim()
          : input.uidPengguna;
      const idPraktikan =
        typeof profil?.nim === 'string' && profil.nim.trim()
          ? profil.nim.trim()
          : input.uidPengguna;
      const identitasPraktikan =
        namaPraktikan === input.uidPengguna
          ? input.uidPengguna
          : `${namaPraktikan} (${idPraktikan})`;
      return {
        ok: false,
        alasan: 'JADWAL_BENTROK',
        pesan: `Jadwal praktikan bentrok untuk Praktikan ${identitasPraktikan} dengan kelas ${bentrokRutinPraktikan.namaPraktikum} (${bentrokRutinPraktikan.hari} ${bentrokRutinPraktikan.jamMulai} - ${bentrokRutinPraktikan.jamSelesai}).`,
      };
    }

    // Cek bentrok jadwal sesi mendatang praktikan di kelas tujuan (±10 menit)
    const cekBentrokSesiPraktikan = await cekBentrokPraktikanDiKelasTujuan(
      db,
      input.uidPengguna,
      input.kelasIdTujuan,
      input.kelasIdAsal,
    );
    if (!cekBentrokSesiPraktikan.ok) {
      return cekBentrokSesiPraktikan;
    }

    const refKeanggotaanLama = doc(db, 'keanggotaan', input.idKeanggotaan);
    const refKeanggotaanBaru = doc(
      db,
      'keanggotaan',
      `${input.kelasIdTujuan}_${input.uidPengguna}`,
    );

    await runTransaction(db, async (tx) => {
      const [
        snapAnggotaLama,
        snapKelasAsal,
        snapKelasTujuan,
        snapAnggotaTujuan,
      ] = await Promise.all([
        tx.get(refKeanggotaanLama),
        tx.get(refKelasAsal),
        tx.get(refKelasTujuan),
        tx.get(refKeanggotaanBaru),
      ]);

      if (!snapAnggotaLama.exists()) {
        throw new Error('Data keanggotaan asal tidak ditemukan.');
      }

      const dataAnggotaLama = snapAnggotaLama.data() ?? {};
      if (dataAnggotaLama.status !== 'AKTIF') {
        throw new Error('Keanggotaan pada kelas asal sudah tidak aktif.');
      }
      if (String(dataAnggotaLama.kelasId ?? '') !== input.kelasIdAsal) {
        throw new Error('Keanggotaan tidak sesuai dengan kelas asal yang dipilih.');
      }

      if (!snapKelasAsal.exists() || !snapKelasTujuan.exists()) {
        throw new Error('Kelas asal atau kelas tujuan tidak ditemukan.');
      }

      const dataKelasTujuan = snapKelasTujuan.data() ?? {};
      if (dataKelasTujuan.diarsipkan === true) {
        throw new Error('Kelas tujuan sudah diarsipkan dan tidak menerima perpindahan.');
      }
      if (snapAnggotaTujuan.exists()) {
        const dataTujuan = snapAnggotaTujuan.data() ?? {};
        if (dataTujuan.status === 'AKTIF') {
          throw new Error('Praktikan tersebut sudah terdaftar aktif pada kelas tujuan.');
        }
        if (dataTujuan.peran && dataTujuan.peran !== 'PRAKTIKAN') {
          throw new Error('Peran anggota pada kelas tujuan tidak sesuai.');
        }
      }

      tx.update(refKeanggotaanLama, {
        status: 'NONAKTIF',
      });

      if (snapAnggotaTujuan.exists()) {
        tx.update(refKeanggotaanBaru, {
          status: 'AKTIF',
          peran: 'PRAKTIKAN',
          nama: String(dataAnggotaLama.nama ?? ''),
          nim: String(dataAnggotaLama.nim ?? ''),
        });
      } else {
        tx.set(refKeanggotaanBaru, {
          kelasId: input.kelasIdTujuan,
          uid: input.uidPengguna,
          nama: String(dataAnggotaLama.nama ?? ''),
          nim: String(dataAnggotaLama.nim ?? ''),
          peran: 'PRAKTIKAN',
          status: 'AKTIF',
        });
      }
    });

    return {
      ok: true,
      data: { idKeanggotaanBaru: refKeanggotaanBaru.id },
    };
  } catch (error) {
    if (error instanceof Error) {
      const pesan = error.message;
      if (pesan.includes('diarsipkan')) {
        return { ok: false, alasan: 'DATA_DIARSIPKAN', pesan };
      }
      if (pesan.includes('tidak ditemukan')) {
        return { ok: false, alasan: 'DATA_TIDAK_DITEMUKAN', pesan };
      }
      if (
        pesan.includes('maksimal') ||
        pesan.includes('sudah bertugas') ||
        pesan.includes('sudah memiliki asisten') ||
        pesan.includes('sudah terdaftar aktif') ||
        pesan.includes('dua rombel')
      ) {
        return { ok: false, alasan: 'PESERTA_SUDAH_AKTIF', pesan };
      }
      if (
        pesan.includes('sudah tidak aktif') ||
        pesan.includes('sudah tidak bertugas') ||
        pesan.includes('tidak sesuai')
      ) {
        return { ok: false, alasan: 'INPUT_TIDAK_VALID', pesan };
      }
    }
    return gagal(error);
  }
}