import type { JenisBulkInsert } from '@/types';

export interface DefinisiTemplateBulk {
  jenis: JenisBulkInsert;
  namaFile: string;
  mimeType: string;
  header: readonly string[];
  kontenCsv: string;
}

export const HEADER_TEMPLATE_BULK: Record<JenisBulkInsert, readonly string[]> = {
  KELAS_LAB: [
    'mataKuliah',
    'kodeKelas',
    'tahun',
    'kodeLab',
    'gracePeriodMenit',
    'nominalDenda',
    'namaLab',
    'lokasiGedung',
    'latitude',
    'longitude',
    'radiusPresensi',
  ],
  PRAKTIKAN: ['nim', 'nama', 'email', 'kodePeserta'],
  ASISTEN: ['nim', 'nama', 'email'],
} as const;

function gabungBarisCsv(baris: readonly (readonly string[])[]): string {
  return baris
    .map((kolom) =>
      kolom
        .map((sel) => {
          const bersih = String(sel ?? '');
          if (bersih.includes(',') || bersih.includes('"') || bersih.includes('\n')) {
            return `"${bersih.replace(/"/g, '""')}"`;
          }
          return bersih;
        })
        .join(','),
    )
    .join('\n');
}

export function buatTemplateBulk(jenis: JenisBulkInsert): DefinisiTemplateBulk {
  const header = HEADER_TEMPLATE_BULK[jenis];

  if (jenis === 'KELAS_LAB') {
    const contoh: readonly (readonly string[])[] = [
      header,
      ['Jaringan Komputer', 'C1', '2026', 'B', '15', '10000', '', '', '', '', ''],
      ['Jaringan Komputer', 'C2', '2026', 'C', '15', '10000', '', '', '', '', ''],
    ];

    return {
      jenis,
      namaFile: 'template-bulk-kelas-lab.csv',
      mimeType: 'text/csv',
      header,
      kontenCsv: gabungBarisCsv(contoh),
    };
  }

  if (jenis === 'PRAKTIKAN') {
    const contoh: readonly (readonly string[])[] = [
      header,
      ['24060124130088', 'Syafira Azka Ramadhani', 'azka@hadirin.test', 'PRK-088'],
      ['24060124130089', 'Binar RIdha Wiritanaya', 'binar@hadirin.test', 'PRK-089'],
    ];

    return {
      jenis,
      namaFile: 'template-bulk-praktikan.csv',
      mimeType: 'text/csv',
      header,
      kontenCsv: gabungBarisCsv(contoh),
    };
  }

  const contoh: readonly (readonly string[])[] = [
    header,
    ['24060122140101', 'M Farhan Abdul Azis', 'farhan@hadirin.test'],
    ['24060122140102', 'Shafa Aqilla Zahira', 'aqilla@hadirin.test'],
  ];

  return {
    jenis,
    namaFile: 'template-bulk-asisten.csv',
    mimeType: 'text/csv',
    header,
    kontenCsv: gabungBarisCsv(contoh),
  };
}