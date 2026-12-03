import type { Kelas } from '@/types';

export interface GrupPraktikum {
  key: string;
  judulGrup: string;
  mataKuliah: string;
  tahun: number | null;
  daftarKelas: Kelas[];
}

export function ekstrakInfoGrup(kelas: Kelas): {
  mataKuliah: string;
  tahun: number | null;
} {
  if (kelas.mataKuliah && kelas.mataKuliah.trim().length > 0) {
    return {
      mataKuliah: kelas.mataKuliah.trim(),
      tahun: typeof kelas.tahun === 'number' ? kelas.tahun : null,
    };
  }

  const match = /^(.+?)\s+([A-Za-z0-9]+)\s*-\s*(\d{4})$/.exec(
    kelas.namaPraktikum.trim(),
  );
  if (match) {
    return {
      mataKuliah: match[1].trim(),
      tahun: Number(match[3]),
    };
  }

  return {
    mataKuliah: kelas.namaPraktikum.trim(),
    tahun: typeof kelas.tahun === 'number' ? kelas.tahun : null,
  };
}

export function buatKeyGrup(mataKuliah: string, tahun: number | null): string {
  return `${mataKuliah.trim().toLowerCase()}::${tahun ?? 'tanpa-tahun'}`;
}

export function kelompokkanKelasPerPraktikum(
  daftarKelas: Kelas[],
): GrupPraktikum[] {
  const peta = new Map<string, GrupPraktikum>();

  for (const item of daftarKelas) {
    const { mataKuliah, tahun } = ekstrakInfoGrup(item);
    const key = buatKeyGrup(mataKuliah, tahun);
    const judulGrup = tahun ? `${mataKuliah} - ${tahun}` : mataKuliah;

    const grupAda = peta.get(key);
    if (grupAda) {
      grupAda.daftarKelas.push(item);
    } else {
      peta.set(key, {
        key,
        judulGrup,
        mataKuliah,
        tahun,
        daftarKelas: [item],
      });
    }
  }

  return Array.from(peta.values())
    .map((grup) => ({
      ...grup,
      daftarKelas: [...grup.daftarKelas].sort((a, b) =>
        (a.kodeKelas ?? a.namaPraktikum).localeCompare(
          b.kodeKelas ?? b.namaPraktikum,
        ),
      ),
    }))
    .sort((a, b) => {
      if ((b.tahun ?? 0) !== (a.tahun ?? 0)) {
        return (b.tahun ?? 0) - (a.tahun ?? 0);
      }
      return a.mataKuliah.localeCompare(b.mataKuliah);
    });
}