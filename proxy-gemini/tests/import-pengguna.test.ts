import type { getAuth } from 'firebase-admin/auth';
import type { getFirestore } from 'firebase-admin/firestore';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { buatHandlerImportPengguna } from '../api/import-pengguna.js';

interface MockState {
  authUsers: Map<string, { uid: string; email: string; displayName: string; password?: string }>;
  collections: Map<string, Map<string, Record<string, unknown>>>;
}

function buatMockFirebase(initial?: {
  authUsers?: Array<{ uid: string; email: string; displayName?: string }>;
  pengguna?: Record<string, Record<string, unknown>>;
  kelas?: Record<string, Record<string, unknown>>;
  keanggotaan?: Record<string, Record<string, unknown>>;
  sesi?: Record<string, Record<string, unknown>>;
}) {
  const state: MockState = {
    authUsers: new Map(),
    collections: new Map([
      ['pengguna', new Map()],
      ['kelas', new Map()],
      ['keanggotaan', new Map()],
      ['sesi', new Map()],
    ]),
  };

  for (const u of initial?.authUsers ?? []) {
    state.authUsers.set(u.email.toLowerCase(), {
      uid: u.uid,
      email: u.email.toLowerCase(),
      displayName: u.displayName ?? '',
    });
  }

  for (const [id, data] of Object.entries(initial?.pengguna ?? {})) {
    state.collections.get('pengguna')!.set(id, { ...data });
  }
  for (const [id, data] of Object.entries(initial?.kelas ?? {})) {
    state.collections.get('kelas')!.set(id, { ...data });
  }
  for (const [id, data] of Object.entries(initial?.keanggotaan ?? {})) {
    state.collections.get('keanggotaan')!.set(id, { ...data });
  }
  for (const [id, data] of Object.entries(initial?.sesi ?? {})) {
    state.collections.get('sesi')!.set(id, { ...data });
  }

  let autoUidCounter = 1;

  const mockAuth = {
    async verifyIdToken(token: string) {
      if (token === 'token-aslab') return { uid: 'aslab-01' };
      if (token === 'token-asisten') return { uid: 'asisten-existing' };
      throw new Error('Invalid token');
    },
    async getUserByEmail(email: string) {
      const user = state.authUsers.get(email.toLowerCase());
      if (!user) {
        const err = new Error('User not found') as Error & { code: string };
        err.code = 'auth/user-not-found';
        throw err;
      }
      return user;
    },
    async createUser(payload: { email: string; password: string; displayName: string }) {
      const uid = `uid-baru-${autoUidCounter++}`;
      const record = {
        uid,
        email: payload.email.toLowerCase(),
        displayName: payload.displayName,
        password: payload.password,
      };
      state.authUsers.set(record.email, record);
      return record;
    },
    async deleteUser(uid: string) {
      for (const [email, user] of state.authUsers.entries()) {
        if (user.uid === uid) {
          state.authUsers.delete(email);
          break;
        }
      }
    },
  };

  const getColMap = (name: string) => {
    if (!state.collections.has(name)) {
      state.collections.set(name, new Map());
    }
    return state.collections.get(name)!;
  };

  const buatDocRef = (colName: string, docId: string) => {
    const col = getColMap(colName);
    return {
      id: docId,
      async get() {
        const data = col.get(docId);
        return {
          id: docId,
          exists: data !== undefined,
          data: () => (data ? { ...data } : undefined),
          get: (field: string) => (data ? data[field] : undefined),
        };
      },
      async set(data: Record<string, unknown>) {
        col.set(docId, { ...data });
      },
      async update(patch: Record<string, unknown>) {
        const prev = col.get(docId);
        if (!prev) throw new Error(`Dokumen ${colName}/${docId} tidak ditemukan`);
        col.set(docId, { ...prev, ...patch });
      },
      async delete() {
        col.delete(docId);
      },
    };
  };

  const buatQuery = (
    colName: string,
    filters: Array<{ field: string; op: string; value: unknown }> = [],
    maxLimit?: number,
  ) => {
    return {
      where(field: string, op: string, value: unknown) {
        return buatQuery(colName, [...filters, { field, op, value }], maxLimit);
      },
      limit(n: number) {
        return buatQuery(colName, filters, n);
      },
      async get() {
        const col = getColMap(colName);
        let docs = Array.from(col.entries())
          .filter(([, data]) =>
            filters.every((f) => f.op === '==' && data[f.field] === f.value),
          )
          .map(([id, data]) => ({
            id,
            exists: true,
            data: () => ({ ...data }),
            get: (field: string) => data[field],
          }));

        if (typeof maxLimit === 'number') {
          docs = docs.slice(0, maxLimit);
        }

        return {
          empty: docs.length === 0,
          docs,
        };
      },
    };
  };

  const mockDb = {
    collection(colName: string) {
      return {
        doc: (docId: string) => buatDocRef(colName, docId),
        where: (field: string, op: string, value: unknown) =>
          buatQuery(colName, [{ field, op, value }]),
        limit: (n: number) => buatQuery(colName, [], n),
        get: () => buatQuery(colName).get(),
      };
    },
    async runTransaction<T>(
      fn: (tx: {
        get: (ref: ReturnType<typeof buatDocRef>) => ReturnType<ReturnType<typeof buatDocRef>['get']>;
        update: (ref: ReturnType<typeof buatDocRef>, patch: Record<string, unknown>) => void;
      }) => Promise<T>,
    ): Promise<T> {
      const updates: Array<() => Promise<void>> = [];
      const tx = {
        get: (ref: ReturnType<typeof buatDocRef>) => ref.get(),
        update: (ref: ReturnType<typeof buatDocRef>, patch: Record<string, unknown>) => {
          updates.push(() => ref.update(patch));
        },
      };
      const result = await fn(tx);
      for (const apply of updates) {
        await apply();
      }
      return result;
    },
  };

  return {
    state,
    handler: buatHandlerImportPengguna(
      mockAuth as unknown as ReturnType<typeof getAuth>,
      mockDb as unknown as ReturnType<typeof getFirestore>,
    ),
  };
}

function buatRequestJson(
  body: unknown,
  options?: { method?: string; token?: string | null },
): Request {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
  };
  if (options?.token !== null) {
    headers.authorization = `Bearer ${options?.token ?? 'token-aslab'}`;
  }
  return new Request('http://localhost/api/import-pengguna', {
    method: options?.method ?? 'POST',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

describe('POST /api/import-pengguna', () => {
  it('menolak request tanpa token otorisasi atau peran non-ASLAB', async () => {
    const { handler } = buatMockFirebase({
      pengguna: {
        'aslab-01': { peran: 'ASLAB', nama: 'Admin Lab' },
        'asisten-existing': { peran: 'ASISTEN', nama: 'Asprak Lama' },
      },
    });

    const resNoToken = await handler(buatRequestJson({}, { token: null }));
    assert.equal(resNoToken.status, 401);

    const resNonAslab = await handler(
      buatRequestJson(
        {
          peranTarget: 'PRAKTIKAN',
          kelasId: 'kelas-c1',
          daftarPengguna: [],
        },
        { token: 'token-asisten' },
      ),
    );
    assert.equal(resNonAslab.status, 403);
    const jsonNonAslab = (await resNonAslab.json()) as { alasan: string };
    assert.equal(jsonNonAslab.alasan, 'TIDAK_BERWENANG');
  });

  it('berhasil mengimpor PRAKTIKAN baru dan menolak praktikan lintas rombel pada mataKuliah & tahun yang sama', async () => {
    const { handler, state } = buatMockFirebase({
      pengguna: {
        'aslab-01': { peran: 'ASLAB', nama: 'Admin Lab' },
      },
      kelas: {
        'kelas-jk-c1': {
          namaPraktikum: 'Jaringan Komputer C1 - 2026',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C1',
          tahun: 2026,
          asistenUid: '',
          diarsipkan: false,
        },
        'kelas-jk-c2': {
          namaPraktikum: 'Jaringan Komputer C2 - 2026',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C2',
          tahun: 2026,
          asistenUid: '',
          diarsipkan: false,
        },
      },
    });

    // 1. Import praktikan ke rombel C1
    const resC1 = await handler(
      buatRequestJson({
        peranTarget: 'PRAKTIKAN',
        kelasId: 'kelas-jk-c1',
        daftarPengguna: [
          {
            nomorBaris: 2,
            nim: '24060124130088',
            nama: 'Syafira Azka Ramadhani',
            email: 'praktikan01@hadirin.test',
          },
          {
            nomorBaris: 3,
            nim: '24060124120024',
            nama: 'Ruth Septriana Sipangkar',
            email: 'praktikan02@hadirin.test',
          },
        ],
      }),
    );

    assert.equal(resC1.status, 200);
    const jsonC1 = (await resC1.json()) as {
      ok: boolean;
      data: {
        berhasil: number;
        gagal: number;
        akunDiproses: Array<{ uid?: string; email: string; passwordDefault: string }>;
      };
    };
    assert.equal(jsonC1.ok, true);
    assert.equal(jsonC1.data.berhasil, 2);
    assert.equal(jsonC1.data.gagal, 0);
    assert.equal(jsonC1.data.akunDiproses[0].passwordDefault, 'praktikan24060124130088');
    assert.equal(state.collections.get('keanggotaan')!.size, 2);

    // 2. Coba daftarkan praktikan01 yang sama ke rombel C2 (matkul & tahun sama) -> harus ditolak
    const resC2 = await handler(
      buatRequestJson({
        peranTarget: 'PRAKTIKAN',
        kelasId: 'kelas-jk-c2',
        daftarPengguna: [
          {
            nomorBaris: 2,
            nim: '24060124130088',
            nama: 'Syafira Azka Ramadhani',
            email: 'praktikan01@hadirin.test',
          },
        ],
      }),
    );

    const jsonC2 = (await resC2.json()) as {
      ok: boolean;
      data: {
        berhasil: number;
        gagal: number;
        detailGagal: Array<{ nomorBaris: number; pesan: string }>;
      };
    };
    assert.equal(jsonC2.ok, true);
    assert.equal(jsonC2.data.berhasil, 0);
    assert.equal(jsonC2.data.gagal, 1);
    assert.match(jsonC2.data.detailGagal[0].pesan, /dua rombel/i);
  });

  it('berhasil mengimpor ASISTEN berdasarkan mataKuliah, kodeKelas, tahun dan menyimpan penugasan multi-asisten', async () => {
    const { handler, state } = buatMockFirebase({
      pengguna: {
        'aslab-01': { peran: 'ASLAB', nama: 'Admin Lab' },
      },
      kelas: {
        'kelas-jk-c1': {
          namaPraktikum: 'Jaringan Komputer C1 - 2026',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C1',
          tahun: 2026,
          asistenUid: '',
          diarsipkan: false,
        },
        'kelas-jk-c2': {
          namaPraktikum: 'Jaringan Komputer C2 - 2026',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C2',
          tahun: 2026,
          asistenUid: '',
          diarsipkan: false,
        },
      },
    });

    const res = await handler(
      buatRequestJson({
        peranTarget: 'ASISTEN',
        daftarPengguna: [
          {
            nomorBaris: 2,
            nim: '24060123140011',
            nama: 'Binar Pratama',
            email: 'asisten01@hadirin.test',
            mataKuliah: 'Jaringan Komputer',
            kodeKelas: 'C1',
            tahun: 2026,
          },
          {
            nomorBaris: 3,
            nim: '24060123140012',
            nama: 'Qilla Ananda',
            email: 'asisten02@hadirin.test',
            mataKuliah: 'Jaringan Komputer',
            kodeKelas: 'C2',
            tahun: 2026,
          },
        ],
      }),
    );

    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      ok: boolean;
      data: {
        berhasil: number;
        gagal: number;
        akunDiproses: Array<{ email: string; passwordDefault: string }>;
      };
    };
    assert.equal(json.ok, true);
    assert.equal(json.data.berhasil, 2);
    assert.equal(json.data.gagal, 0);
    assert.equal(json.data.akunDiproses[0].passwordDefault, 'asisten24060123140011');

    // Field lama tetap menunjuk asisten utama; daftar lengkap tersimpan di asistenUids.
    const kelasC1 = state.collections.get('kelas')!.get('kelas-jk-c1')!;
    const kelasC2 = state.collections.get('kelas')!.get('kelas-jk-c2')!;
    assert.equal(kelasC1.asistenUid, 'uid-baru-1');
    assert.equal(kelasC2.asistenUid, 'uid-baru-2');
    assert.deepEqual(kelasC1.asistenUids, ['uid-baru-1']);
    assert.deepEqual(kelasC2.asistenUids, ['uid-baru-2']);

    // Pastikan tidak ada dokumen keanggotaan yang dibuat untuk ASISTEN
    assert.equal(state.collections.get('keanggotaan')!.size, 0);
  });

  it('menolak ASISTEN jika kelas sudah terisi asisten lain atau asisten sudah mengampu rombel lain di matkul & tahun sama', async () => {
    const { handler, state } = buatMockFirebase({
      authUsers: [
        {
          uid: 'uid-binar',
          email: 'asisten01@hadirin.test',
          displayName: 'Binar Pratama',
        },
      ],
      pengguna: {
        'aslab-01': { peran: 'ASLAB', nama: 'Admin Lab' },
        'uid-binar': {
          uid: 'uid-binar',
          nim: '24060123140011',
          nama: 'Binar Pratama',
          email: 'asisten01@hadirin.test',
          peran: 'ASISTEN',
        },
      },
      kelas: {
        'kelas-jk-c1': {
          namaPraktikum: 'Jaringan Komputer C1 - 2026',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C1',
          tahun: 2026,
          asistenUid: 'uid-binar',
          asistenUids: ['uid-binar', 'uid-asisten-kedua'],
          hari: 'Senin',
          jamMulai: '08:00',
          jamSelesai: '10:00',
          diarsipkan: false,
        },
        'kelas-jk-c2': {
          namaPraktikum: 'Jaringan Komputer C2 - 2026',
          mataKuliah: 'Jaringan Komputer',
          kodeKelas: 'C2',
          tahun: 2026,
          asistenUid: '',
          asistenUids: [],
          hari: 'Senin',
          jamMulai: '09:00',
          jamSelesai: '11:00',
          diarsipkan: false,
        },
      },
    });

    const res = await handler(
      buatRequestJson({
        peranTarget: 'ASISTEN',
        daftarPengguna: [
          // Baris 2: Kelas C1 sudah memiliki dua asisten -> harus ditolak
          {
            nomorBaris: 2,
            nim: '24060123140012',
            nama: 'Qilla Ananda',
            email: 'asisten02@hadirin.test',
            mataKuliah: 'Jaringan Komputer',
            kodeKelas: 'C1',
            tahun: 2026,
          },
          // Baris 3: jadwal C2 bentrok dengan kelas C1 yang diampu Binar -> harus ditolak
          {
            nomorBaris: 3,
            nim: '24060123140011',
            nama: 'Binar Pratama',
            email: 'asisten01@hadirin.test',
            mataKuliah: 'Jaringan Komputer',
            kodeKelas: 'C2',
            tahun: 2026,
          },
          // Baris 4: Kelas tidak ditemukan -> harus ditolak
          {
            nomorBaris: 4,
            nim: '24060123140013',
            nama: 'Asisten Baru',
            email: 'asisten03@hadirin.test',
            mataKuliah: 'Sistem Operasi',
            kodeKelas: 'A1',
            tahun: 2026,
          },
        ],
      }),
    );

    assert.equal(res.status, 200);
    const json = (await res.json()) as {
      ok: boolean;
      data: {
        berhasil: number;
        gagal: number;
        detailGagal: Array<{ nomorBaris: number; pesan: string }>;
      };
    };

    assert.equal(json.ok, true);
    assert.equal(json.data.berhasil, 0);
    assert.equal(json.data.gagal, 3);
    assert.match(json.data.detailGagal[0].pesan, /maksimal 2 asisten/i);
    assert.match(json.data.detailGagal[1].pesan, /jadwal asisten.*bentrok/i);
    assert.match(json.data.detailGagal[2].pesan, /tidak ditemukan/i);

    // Pastikan akun asisten02 dan asisten03 di-rollback bersih saat gagal penugasan kelas
    assert.equal(state.authUsers.has('asisten02@hadirin.test'), false);
    assert.equal(state.authUsers.has('asisten03@hadirin.test'), false);
  });

  it('menolak PRAKTIKAN pada server saat jadwal rutin kelas berjarak kurang dari 10 menit', async () => {
    const { handler, state } = buatMockFirebase({
      authUsers: [
        {
          uid: 'uid-praktikan',
          email: 'praktikan01@hadirin.test',
          displayName: 'Praktikan Uji',
        },
      ],
      pengguna: {
        'aslab-01': { peran: 'ASLAB', nama: 'Admin Lab' },
        'uid-praktikan': {
          peran: 'PRAKTIKAN',
          nim: '24060124130088',
          nama: 'Praktikan Uji',
          email: 'praktikan01@hadirin.test',
        },
      },
      kelas: {
        target: {
          namaPraktikum: 'Algoritma C1 - 2026',
          mataKuliah: 'Algoritma',
          kodeKelas: 'C1',
          tahun: 2026,
          hari: 'Senin',
          jamMulai: '10:09',
          jamSelesai: '12:09',
          asistenUids: [],
          diarsipkan: false,
        },
        existing: {
          namaPraktikum: 'Struktur Data A1 - 2026',
          mataKuliah: 'Struktur Data',
          kodeKelas: 'A1',
          tahun: 2026,
          hari: 'Senin',
          jamMulai: '08:00',
          jamSelesai: '10:00',
          asistenUids: [],
          diarsipkan: false,
        },
      },
      keanggotaan: {
        existing: {
          kelasId: 'existing',
          uid: 'uid-praktikan',
          peran: 'PRAKTIKAN',
          status: 'AKTIF',
        },
      },
    });

    const response = await handler(
      buatRequestJson({
        peranTarget: 'PRAKTIKAN',
        kelasId: 'target',
        daftarPengguna: [
          {
            nomorBaris: 2,
            nim: '24060124130088',
            nama: 'Praktikan Uji',
            email: 'praktikan01@hadirin.test',
          },
        ],
      }),
    );
    const json = (await response.json()) as {
      data: { berhasil: number; gagal: number; detailGagal: Array<{ pesan: string }> };
    };

    assert.equal(json.data.berhasil, 0);
    assert.equal(json.data.gagal, 1);
    assert.match(json.data.detailGagal[0].pesan, /jadwal praktikan bentrok/i);
    assert.match(json.data.detailGagal[0].pesan, /Praktikan Uji/i);
    assert.match(json.data.detailGagal[0].pesan, /24060124130088/);
    assert.equal(state.collections.get('keanggotaan')!.has('target_uid-praktikan'), false);
  });

  it('menolak PRAKTIKAN pada server saat sesi mendatang kelas berbeda berbenturan', async () => {
    const mulai = new Date('2026-12-07T08:00:00+07:00');
    const selesai = new Date('2026-12-07T10:00:00+07:00');
    const { handler, state } = buatMockFirebase({
      authUsers: [
        {
          uid: 'uid-praktikan',
          email: 'praktikan01@hadirin.test',
          displayName: 'Praktikan Uji',
        },
      ],
      pengguna: {
        'aslab-01': { peran: 'ASLAB', nama: 'Admin Lab' },
        'uid-praktikan': {
          peran: 'PRAKTIKAN',
          nim: '24060124130088',
          nama: 'Praktikan Uji',
          email: 'praktikan01@hadirin.test',
        },
      },
      kelas: {
        target: {
          namaPraktikum: 'Algoritma C1 - 2026',
          mataKuliah: 'Algoritma',
          kodeKelas: 'C1',
          tahun: 2026,
          hari: 'Selasa',
          jamMulai: '08:00',
          jamSelesai: '10:00',
          asistenUids: [],
          diarsipkan: false,
        },
        existing: {
          namaPraktikum: 'Struktur Data A1 - 2026',
          mataKuliah: 'Struktur Data',
          kodeKelas: 'A1',
          tahun: 2026,
          hari: 'Rabu',
          jamMulai: '08:00',
          jamSelesai: '10:00',
          asistenUids: [],
          diarsipkan: false,
        },
      },
      keanggotaan: {
        existing: {
          kelasId: 'existing',
          uid: 'uid-praktikan',
          peran: 'PRAKTIKAN',
          status: 'AKTIF',
        },
      },
      sesi: {
        'target-sesi': {
          kelasId: 'target',
          judul: 'Pertemuan Target',
          waktuMulai: mulai,
          waktuSelesai: selesai,
          statusSesi: 'BELUM_DIBUKA',
        },
        'existing-sesi': {
          kelasId: 'existing',
          judul: 'Pertemuan Pembanding',
          waktuMulai: mulai,
          waktuSelesai: selesai,
          statusSesi: 'DIBUKA',
          diarsipkan: false,
        },
      },
    });

    const response = await handler(
      buatRequestJson({
        peranTarget: 'PRAKTIKAN',
        kelasId: 'target',
        daftarPengguna: [
          {
            nomorBaris: 2,
            nim: '24060124130088',
            nama: 'Praktikan Uji',
            email: 'praktikan01@hadirin.test',
          },
        ],
      }),
    );
    const json = (await response.json()) as {
      data: { berhasil: number; gagal: number; detailGagal: Array<{ pesan: string }> };
    };

    assert.equal(json.data.berhasil, 0);
    assert.equal(json.data.gagal, 1);
    assert.match(json.data.detailGagal[0].pesan, /bentrok sesi praktikan/i);
    assert.match(json.data.detailGagal[0].pesan, /Praktikan Uji \(24060124130088\)/);
    assert.match(json.data.detailGagal[0].pesan, /Pertemuan Pembanding/);
    assert.equal(state.collections.get('keanggotaan')!.has('target_uid-praktikan'), false);
  });

  it('menolak ASISTEN pada server saat sesi aktual kelas tujuan bertabrakan', async () => {
    const mulai = new Date('2026-12-07T08:00:00+07:00');
    const selesai = new Date('2026-12-07T10:00:00+07:00');
    const { handler, state } = buatMockFirebase({
      authUsers: [
        {
          uid: 'uid-asisten',
          email: 'asisten01@hadirin.test',
          displayName: 'Asisten Uji',
        },
      ],
      pengguna: {
        'aslab-01': { peran: 'ASLAB', nama: 'Admin Lab' },
        'uid-asisten': {
          peran: 'ASISTEN',
          nim: '24060123140011',
          nama: 'Asisten Uji',
          email: 'asisten01@hadirin.test',
        },
      },
      kelas: {
        target: {
          namaPraktikum: 'Algoritma C1 - 2026',
          mataKuliah: 'Algoritma',
          kodeKelas: 'C1',
          tahun: 2026,
          hari: 'Selasa',
          jamMulai: '08:00',
          jamSelesai: '10:00',
          asistenUid: '',
          asistenUids: [],
          diarsipkan: false,
        },
        existing: {
          namaPraktikum: 'Struktur Data A1 - 2026',
          mataKuliah: 'Struktur Data',
          kodeKelas: 'A1',
          tahun: 2026,
          hari: 'Rabu',
          jamMulai: '08:00',
          jamSelesai: '10:00',
          asistenUid: 'uid-asisten',
          asistenUids: ['uid-asisten'],
          diarsipkan: false,
        },
      },
      sesi: {
        'target-sesi': {
          kelasId: 'target',
          judul: 'Pertemuan Target',
          waktuMulai: mulai,
          waktuSelesai: selesai,
          statusSesi: 'BELUM_DIBUKA',
          diarsipkan: false,
        },
        'existing-sesi': {
          kelasId: 'existing',
          judul: 'Pertemuan Pembanding',
          waktuMulai: mulai,
          waktuSelesai: selesai,
          statusSesi: 'DIBUKA',
        },
      },
    });

    const response = await handler(
      buatRequestJson({
        peranTarget: 'ASISTEN',
        daftarPengguna: [
          {
            nomorBaris: 2,
            nim: '24060123140011',
            nama: 'Asisten Uji',
            email: 'asisten01@hadirin.test',
            mataKuliah: 'Algoritma',
            kodeKelas: 'C1',
            tahun: 2026,
          },
        ],
      }),
    );
    const json = (await response.json()) as {
      data: { berhasil: number; gagal: number; detailGagal: Array<{ pesan: string }> };
    };

    assert.equal(json.data.berhasil, 0);
    assert.equal(json.data.gagal, 1);
    assert.match(json.data.detailGagal[0].pesan, /bentrok sesi asisten/i);
    assert.match(json.data.detailGagal[0].pesan, /Asisten Uji \(24060123140011\)/);
    assert.match(json.data.detailGagal[0].pesan, /Pertemuan Pembanding/);
    assert.deepEqual(state.collections.get('kelas')!.get('target')!.asistenUids, []);
  });
});