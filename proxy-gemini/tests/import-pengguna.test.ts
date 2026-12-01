import assert from 'node:assert/strict';
import { test } from 'node:test';

import { buatHandlerImportPengguna } from '../api/import-pengguna.js';

type DataDokumen = Record<string, unknown>;

class FakeDb {
  private readonly data = new Map<string, Map<string, DataDokumen>>();

  collection(nama: string) {
    let dokumen = this.data.get(nama);
    if (!dokumen) {
      dokumen = new Map();
      this.data.set(nama, dokumen);
    }

    return {
      doc: (id: string) => ({
        get: async () => {
          const item = dokumen?.get(id);
          return {
            id,
            exists: item !== undefined,
            data: () => item,
            get: (field: string) => item?.[field],
          };
        },
        set: async (item: DataDokumen) => {
          dokumen?.set(id, { ...item });
        },
        update: async (item: DataDokumen) => {
          const existing = dokumen?.get(id);
          if (!existing) throw new Error(`Dokumen ${nama}/${id} tidak ditemukan.`);
          dokumen?.set(id, { ...existing, ...item });
        },
      }),
      where: (field: string, operator: string, value: unknown) =>
        new FakeQuery(dokumen, field, operator, value),
      get: async () => ({
        docs: [...(dokumen?.entries() ?? [])].map(([id, item]) => ({
          id,
          data: () => item,
        })),
      }),
    };
  }

  set(nama: string, id: string, item: DataDokumen) {
    let dokumen = this.data.get(nama);
    if (!dokumen) {
      dokumen = new Map();
      this.data.set(nama, dokumen);
    }
    dokumen.set(id, { ...item });
  }

  get(nama: string, id: string) {
    return this.data.get(nama)?.get(id);
  }

  entries(nama: string) {
    return [...(this.data.get(nama)?.entries() ?? [])];
  }
}

class FakeQuery {
  private readonly filters: Array<[string, string, unknown]>;
  private maxResults: number | undefined;

  constructor(
    private readonly documents: Map<string, DataDokumen> | undefined,
    field: string,
    operator: string,
    value: unknown,
    filters: Array<[string, string, unknown]> = [],
  ) {
    this.filters = [...filters, [field, operator, value]];
  }

  where(field: string, operator: string, value: unknown) {
    return new FakeQuery(
      this.documents,
      field,
      operator,
      value,
      this.filters,
    );
  }

  limit(count: number) {
    this.maxResults = count;
    return this;
  }

  async get() {
    const docs = [...(this.documents?.entries() ?? [])]
      .filter(([, item]) =>
        this.filters.every(([field, operator, value]) =>
          operator === '==' ? item[field] === value : false,
        ),
      )
      .slice(0, this.maxResults)
      .map(([id, item]) => ({ id, data: () => item }));

    return { docs, empty: docs.length === 0 };
  }
}

function buatAuthFake() {
  let akunDibuat = 0;
  return {
    auth: {
      verifyIdToken: async () => ({ uid: 'uid-aslab' }),
      getUserByEmail: async () => {
        const error = new Error('Pengguna tidak ditemukan.') as Error & { code: string };
        error.code = 'auth/user-not-found';
        throw error;
      },
      createUser: async () => {
        akunDibuat += 1;
        return { uid: `uid-asisten-${akunDibuat}` };
      },
    },
    jumlahAkunDibuat: () => akunDibuat,
  };
}

function buatRequest(daftarPengguna: DataDokumen[]) {
  return new Request('https://hadirin.test/api/import-pengguna', {
    method: 'POST',
    headers: {
      authorization: 'Bearer token-aslab',
      'content-type': 'application/json',
    },
    body: JSON.stringify({ peranTarget: 'ASISTEN', daftarPengguna }),
  });
}

function itemAsisten(nomorBaris: number, nim: string) {
  return {
    nomorBaris,
    nim,
    nama: `Asisten ${nomorBaris}`,
    email: `asisten${nomorBaris}@hadirin.test`,
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
  };
}

function siapkanDb(asistenUid = '') {
  const db = new FakeDb();
  db.set('pengguna', 'uid-aslab', { peran: 'ASLAB' });
  db.set('kelas', 'kelas-c1', {
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
    asistenUid,
    diarsipkan: false,
  });
  return db;
}

test('menolak provisioning saat field asistenUid sudah terisi sebelum membuat akun', async () => {
  const db = siapkanDb('uid-asisten-ada');
  const fakeAuth = buatAuthFake();
  const handler = buatHandlerImportPengguna(
    fakeAuth.auth as never,
    db as never,
  );

  const response = await handler(
    buatRequest([itemAsisten(2, '24060123140011')]),
  );
  const body = await response.json() as {
    data: { detailGagal: Array<{ pesan: string }> };
  };

  assert.equal(fakeAuth.jumlahAkunDibuat(), 0);
  assert.equal(db.entries('keanggotaan').length, 0);
  assert.equal(
    body.data.detailGagal[0].pesan,
    'Kelas Jaringan Komputer C1 - 2026 sudah memiliki asisten bertugas. Hanya diperbolehkan 1 asisten per kelas.',
  );
});

test('menolak provisioning saat sudah ada keanggotaan asisten aktif meski field kelas kosong', async () => {
  const db = siapkanDb();
  db.set('keanggotaan', 'anggota-asisten-lama', {
    kelasId: 'kelas-c1',
    peran: 'ASISTEN',
    status: 'AKTIF',
  });
  const fakeAuth = buatAuthFake();
  const handler = buatHandlerImportPengguna(
    fakeAuth.auth as never,
    db as never,
  );

  const response = await handler(
    buatRequest([itemAsisten(2, '24060123140011')]),
  );
  const body = await response.json() as {
    data: { detailGagal: Array<{ pesan: string }> };
  };

  assert.equal(fakeAuth.jumlahAkunDibuat(), 0);
  assert.equal(db.entries('keanggotaan').length, 1);
  assert.match(body.data.detailGagal[0].pesan, /hanya diperbolehkan 1 asisten per kelas/i);
});

test('hanya memproses satu baris untuk kelas yang sama dalam request', async () => {
  const db = siapkanDb();
  const fakeAuth = buatAuthFake();
  const handler = buatHandlerImportPengguna(
    fakeAuth.auth as never,
    db as never,
  );

  const response = await handler(
    buatRequest([
      itemAsisten(2, '24060123140011'),
      itemAsisten(3, '24060123140012'),
    ]),
  );
  const body = await response.json() as {
    data: {
      berhasil: number;
      gagal: number;
      detailGagal: Array<{ pesan: string }>;
    };
  };

  assert.equal(body.data.berhasil, 1);
  assert.equal(body.data.gagal, 1);
  assert.equal(fakeAuth.jumlahAkunDibuat(), 1);
  assert.equal(db.entries('keanggotaan').length, 1);
  assert.equal(db.get('kelas', 'kelas-c1')?.asistenUid, 'uid-asisten-1');
  assert.match(body.data.detailGagal[0].pesan, /hanya diperbolehkan 1 asisten per kelas/i);
});