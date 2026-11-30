const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const ts = require('typescript');

function loadModule(relativeFromSrc) {
  const source = fs.readFileSync(
    path.join(__dirname, '../../src', relativeFromSrc),
    'utf8',
  );
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  });
  const mod = { exports: {} };
  vm.runInNewContext(outputText, {
    module: mod,
    exports: mod.exports,
    require: () => {
      throw new Error('Unexpected require inside pure utility');
    },
  });
  return mod.exports;
}

const {
  dapatkanRentangPeriodeWib,
  termasukDalamPeriodeWib,
  formatRupiah,
  hitungRingkasanKeuangan,
} = loadModule('utils/periode-waktu.ts');

test('dapatkanRentangPeriodeWib uses explicit Asia/Jakarta UTC+7 day boundaries across UTC midnight', () => {
  // 2026-06-15 02:30 WIB == 2026-06-14 19:30 UTC
  const referensiWibDiniHari = new Date('2026-06-14T19:30:00.000Z');
  const hari = dapatkanRentangPeriodeWib('HARI', referensiWibDiniHari);

  // 2026-06-15 00:00:00.000 WIB == 2026-06-14T17:00:00.000Z
  assert.equal(new Date(hari.mulaiMs).toISOString(), '2026-06-14T17:00:00.000Z');
  // 2026-06-15 23:59:59.999 WIB == 2026-06-15T16:59:59.999Z
  assert.equal(new Date(hari.selesaiMs).toISOString(), '2026-06-15T16:59:59.999Z');

  // Inside same WIB day vs 1ms earlier (yesterday WIB 23:59:59.999)
  assert.equal(
    termasukDalamPeriodeWib(
      new Date('2026-06-14T17:00:00.000Z'),
      'HARI',
      referensiWibDiniHari,
    ),
    true,
  );
  assert.equal(
    termasukDalamPeriodeWib(
      new Date('2026-06-14T16:59:59.999Z'),
      'HARI',
      referensiWibDiniHari,
    ),
    false,
  );
});

test('dapatkanRentangPeriodeWib computes Monday-Sunday week and full calendar month in WIB', () => {
  // 2026-06-17 is Wednesday in WIB
  const ref = new Date('2026-06-17T05:00:00.000Z');
  const minggu = dapatkanRentangPeriodeWib('MINGGU', ref);
  // Monday 2026-06-15 00:00 WIB == 2026-06-14T17:00:00.000Z
  assert.equal(new Date(minggu.mulaiMs).toISOString(), '2026-06-14T17:00:00.000Z');
  // Sunday 2026-06-21 23:59:59.999 WIB == 2026-06-21T16:59:59.999Z
  assert.equal(new Date(minggu.selesaiMs).toISOString(), '2026-06-21T16:59:59.999Z');

  const bulan = dapatkanRentangPeriodeWib('BULAN', ref);
  // 2026-06-01 00:00 WIB == 2026-05-31T17:00:00.000Z
  assert.equal(new Date(bulan.mulaiMs).toISOString(), '2026-05-31T17:00:00.000Z');
  // 2026-06-30 23:59:59.999 WIB == 2026-06-30T16:59:59.999Z
  assert.equal(new Date(bulan.selesaiMs).toISOString(), '2026-06-30T16:59:59.999Z');
});

test('hitungRingkasanKeuangan separates totals with zero double counting', () => {
  const summary = hitungRingkasanKeuangan([
    { nominal: 10_000, statusPembayaran: 'PAID' },
    { nominal: 15_000, statusPembayaran: 'PAID' },
    { nominal: 20_000, statusPembayaran: 'PENDING' },
    { nominal: 12_000, statusPembayaran: 'UNPAID' },
    { nominal: 8_000, statusPembayaran: 'FAILED' },
  ]);

  assert.equal(summary.totalTertagih, 65_000);
  assert.equal(summary.totalLunas, 25_000);
  assert.equal(summary.totalPending, 20_000);
  assert.equal(summary.totalBelumDibayar, 12_000);
  assert.equal(summary.totalGagal, 8_000);
  assert.equal(
    summary.totalLunas +
      summary.totalPending +
      summary.totalBelumDibayar +
      summary.totalGagal,
    summary.totalTertagih,
  );
  assert.deepEqual(
    {
      tert: summary.jumlahTertagih,
      lun: summary.jumlahLunas,
      pend: summary.jumlahPending,
      unp: summary.jumlahBelumDibayar,
      gag: summary.jumlahGagal,
    },
    { tert: 5, lun: 2, pend: 1, unp: 1, gag: 1 },
  );
});

test('formatRupiah formats Indonesian thousands cleanly', () => {
  assert.equal(formatRupiah(0), 'Rp 0');
  assert.equal(formatRupiah(15000), 'Rp 15.000');
  assert.equal(formatRupiah(1000000), 'Rp 1.000.000');
});
