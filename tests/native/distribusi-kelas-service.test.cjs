const { describe, it, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

try {
  require('tsx/cjs');
} catch {
  // Sudah aktif jika dijalankan lewat `tsx --test`
}

const projectRoot = path.resolve(__dirname, '../..');
const srcRoot = path.join(projectRoot, 'src');

const state = {
  firebaseAvailable: true,
  currentUser: { uid: 'uid-aslab-1' },
  collections: {
    kelas: new Map(),
    keanggotaan: new Map(),
    sesi: new Map(),
    pengguna: new Map(),
  },
  autoIdCounter: 1,
};

function resetState() {
  state.firebaseAvailable = true;
  state.currentUser = { uid: 'uid-aslab-1' };
  state.collections.kelas.clear();
  state.collections.keanggotaan.clear();
  state.collections.sesi.clear();
  state.collections.pengguna.clear();
  state.collections.pengguna.set('uid-aslab-1', { peran: 'ASLAB' });
  state.autoIdCounter = 1;

  state.collections.kelas.set('kelas-c1', {
    namaPraktikum: 'Jaringan Komputer C1 - 2026',
    hari: 'Senin',
    jamMulai: '08:00',
    jamSelesai: '10:00',
    asistenUid: 'uid-asp-1',
    asistenUids: ['uid-asp-1'],
    labId: 'lab-b',
    kodeLab: 'B',
    diarsipkan: false,
  });

  state.collections.kelas.set('kelas-c2', {
    namaPraktikum: 'Jaringan Komputer C2 - 2026',
    hari: 'Selasa',
    jamMulai: '10:00',
    jamSelesai: '12:00',
    asistenUid: '',
    asistenUids: [],
    labId: 'lab-c',
    kodeLab: 'C',
    diarsipkan: false,
  });

  state.collections.kelas.set('kelas-bentrok', {
    namaPraktikum: 'Basis Data A1 - 2026',
    hari: 'Senin',
    jamMulai: '09:00',
    jamSelesai: '11:00',
    asistenUid: '',
    asistenUids: [],
    labId: 'lab-d',
    kodeLab: 'D',
    diarsipkan: false,
  });

  state.collections.kelas.set('kelas-penuh', {
    namaPraktikum: 'Sistem Operasi B1 - 2026',
    hari: 'Rabu',
    jamMulai: '13:00',
    jamSelesai: '15:00',
    asistenUid: 'uid-asp-2',
    asistenUids: ['uid-asp-2', 'uid-asp-3'],
    labId: 'lab-ap',
    kodeLab: 'AP',
    diarsipkan: false,
  });

  state.collections.keanggotaan.set('angg-prk-1', {
    kelasId: 'kelas-c1',
    uid: 'uid-prk-1',
    nama: 'Syafira Azka Ramadhani',
    nim: '24060124130088',
    peran: 'PRAKTIKAN',
    status: 'AKTIF',
  });

  state.collections.keanggotaan.set('angg-asp-1', {
    kelasId: 'kelas-c1',
    uid: 'uid-asp-1',
    nama: 'Farhan Pratama',
    nim: '24060122140101',
    peran: 'ASISTEN',
    status: 'AKTIF',
  });

  state.collections.sesi.set('sesi-1', {
    kelasId: 'kelas-c1',
    judul: 'Pertemuan 1 - Routing',
    statusSesi: 'BELUM_DIBUKA',
  });
}

function applyPatch(lama, patch) {
  const baru = { ...lama };
  for (const [key, val] of Object.entries(patch)) {
    if (val && typeof val === 'object' && Array.isArray(val.__arrayUnion)) {
      const arrLama = Array.isArray(lama[key]) ? lama[key] : [];
      baru[key] = Array.from(new Set([...arrLama, ...val.__arrayUnion]));
    } else if (val && typeof val === 'object' && Array.isArray(val.__arrayRemove)) {
      const arrLama = Array.isArray(lama[key]) ? lama[key] : [];
      baru[key] = arrLama.filter((x) => !val.__arrayRemove.includes(x));
    } else {
      baru[key] = val;
    }
  }
  return baru;
}

const firestoreMock = {
  collection(_db, namaKoleksi) {
    return { tipe: 'collection', namaKoleksi };
  },
  doc(dbOrCol, namaKoleksi, id) {
    if (
      typeof dbOrCol === 'object' &&
      dbOrCol !== null &&
      dbOrCol.tipe === 'collection'
    ) {
      const autoId = `auto-${dbOrCol.namaKoleksi}-${state.autoIdCounter++}`;
      return { tipe: 'doc', namaKoleksi: dbOrCol.namaKoleksi, id: autoId };
    }
    return { tipe: 'doc', namaKoleksi, id };
  },
  where(field, op, value) {
    return { tipe: 'where', field, op, value };
  },
  query(colRef, ...clauses) {
    return { tipe: 'query', namaKoleksi: colRef.namaKoleksi, clauses };
  },
  serverTimestamp() {
    return new Date('2026-11-29T09:00:00.000Z');
  },
  arrayUnion(...items) {
    return { __arrayUnion: items };
  },
  arrayRemove(...items) {
    return { __arrayRemove: items };
  },
  async getDocs(queryOrCol) {
    const namaKoleksi = queryOrCol.namaKoleksi;
    const clauses = queryOrCol.clauses ?? [];
    const col = state.collections[namaKoleksi] ?? new Map();
    const docs = [];

    for (const [id, raw] of col.entries()) {
      const cocok = clauses.every((c) => {
        if (c.tipe !== 'where') return true;
        if (c.op === '==') return raw[c.field] === c.value;
        if (c.op === 'array-contains') {
          return Array.isArray(raw[c.field]) && raw[c.field].includes(c.value);
        }
        return true;
      });
      if (cocok) {
        docs.push({ id, data: () => ({ ...raw }) });
      }
    }

    return { empty: docs.length === 0, docs };
  },
  async getDoc(docRef) {
    const col = state.collections[docRef.namaKoleksi];
    const data = col ? col.get(docRef.id) : undefined;
    return {
      id: docRef.id,
      exists: () => data !== undefined,
      data: () => (data ? { ...data } : undefined),
    };
  },
  async runTransaction(_db, callback) {
    const tx = {
      async get(docRef) {
        const col = state.collections[docRef.namaKoleksi];
        const data = col ? col.get(docRef.id) : undefined;
        return {
          id: docRef.id,
          exists: () => data !== undefined,
          data: () => (data ? { ...data } : undefined),
        };
      },
      update(docRef, patch) {
        const col = state.collections[docRef.namaKoleksi];
        const lama = col.get(docRef.id) ?? {};
        col.set(docRef.id, applyPatch(lama, patch));
      },
      set(docRef, payload) {
        const col = state.collections[docRef.namaKoleksi];
        col.set(docRef.id, { ...payload });
      },
    };

    await callback(tx);
  },
};

const firebaseLibMock = {
  get isFirebaseAvailable() {
    return state.firebaseAvailable;
  },
  getFirebaseServices() {
    return {
      db: { __mockDb: true },
      auth: {
        get currentUser() {
          return state.currentUser;
        },
      },
    };
  },
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (
    request === './sesi-service' &&
    parent?.filename?.endsWith('distribusi-kelas-service.ts')
  ) {
    return {
      cekBentrokPraktikanDiKelasTujuan: async () => ({
        ok: true,
        data: undefined,
      }),
    };
  }

  if (request === '@react-native-firebase/firestore') {
    return firestoreMock;
  }
  if (request === '@/lib/firebase') {
    return firebaseLibMock;
  }
  if (request.startsWith('@/')) {
    const resolvedPath = path.join(srcRoot, request.slice(2));
    return originalLoad.call(this, resolvedPath, parent, isMain);
  }
  return originalLoad.call(this, request, parent, isMain);
};

const {
  ambilAnggotaAktifKelas,
  pindahkanAnggotaKelas,
} = require('../../src/services/distribusi-kelas-service.ts');

Module._load = originalLoad;

describe('Fase 4: Distribusi & Perpindahan Praktikan / Asprak', () => {
  beforeEach(() => {
    resetState();
  });

  it('memindahkan PRAKTIKAN dari kelas-c1 ke kelas-c2 tanpa mengubah jadwal/sesi', async () => {
    const hasil = await pindahkanAnggotaKelas({
      idKeanggotaan: 'angg-prk-1',
      uidPengguna: 'uid-prk-1',
      peran: 'PRAKTIKAN',
      kelasIdAsal: 'kelas-c1',
      kelasIdTujuan: 'kelas-c2',
    });

    assert.equal(hasil.ok, true);

    const lama = state.collections.keanggotaan.get('angg-prk-1');
    assert.equal(lama.status, 'NONAKTIF');

    const anggotaC2 = await ambilAnggotaAktifKelas('kelas-c2');
    assert.equal(anggotaC2.ok, true);
    if (anggotaC2.ok) {
      assert.equal(anggotaC2.data.length, 1);
      assert.equal(anggotaC2.data[0].uid, 'uid-prk-1');
      assert.equal(
        anggotaC2.data[0].idKeanggotaan,
        'kelas-c2_uid-prk-1',
      );
    }

    const sesi1 = state.collections.sesi.get('sesi-1');
    assert.equal(sesi1.kelasId, 'kelas-c1');
  });

  it('memindahkan ASISTEN jika jadwal tidak bentrok dan memperbarui asistenUid/asistenUids', async () => {
    const hasil = await pindahkanAnggotaKelas({
      idKeanggotaan: 'angg-asp-1',
      uidPengguna: 'uid-asp-1',
      peran: 'ASISTEN',
      kelasIdAsal: 'kelas-c1',
      kelasIdTujuan: 'kelas-c2',
    });

    assert.equal(hasil.ok, true);

    const kelasC1 = state.collections.kelas.get('kelas-c1');
    const kelasC2 = state.collections.kelas.get('kelas-c2');

    assert.equal(kelasC1.asistenUid, '');
    assert.deepEqual(kelasC1.asistenUids, []);
    assert.equal(kelasC2.asistenUid, 'uid-asp-1');
    assert.deepEqual(kelasC2.asistenUids, ['uid-asp-1']);
  });

  it('menolak pemindahan ASISTEN bila kelas tujuan sudah memiliki 2 asisten', async () => {
    const hasil = await pindahkanAnggotaKelas({
      idKeanggotaan: 'angg-asp-1',
      uidPengguna: 'uid-asp-1',
      peran: 'ASISTEN',
      kelasIdAsal: 'kelas-c1',
      kelasIdTujuan: 'kelas-penuh',
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'PESERTA_SUDAH_AKTIF');
      assert.match(hasil.pesan, /maksimal 2 asisten/i);
    }
  });

  it('menolak pemindahan ASISTEN bila jadwal kelas tujuan bentrok dengan kelas aktif lain miliknya', async () => {
    // Tambahkan kelas aktif kedua milik uid-asp-1 pada Senin 08:00-10:00
    state.collections.kelas.set('kelas-lain-asp1', {
      namaPraktikum: 'Struktur Data A1 - 2026',
      hari: 'Senin',
      jamMulai: '08:00',
      jamSelesai: '10:00',
      asistenUid: 'uid-asp-1',
      asistenUids: ['uid-asp-1'],
      labId: 'lab-b',
      kodeLab: 'B',
      diarsipkan: false,
    });

    const hasil = await pindahkanAnggotaKelas({
      idKeanggotaan: 'angg-asp-1',
      uidPengguna: 'uid-asp-1',
      peran: 'ASISTEN',
      kelasIdAsal: 'kelas-c1',
      kelasIdTujuan: 'kelas-bentrok', // Senin 09:00-11:00 -> bentrok!
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'JADWAL_BENTROK');
      assert.match(hasil.pesan, /bentrok/i);
    }
  });

  it('menolak perpindahan bila kelas asal sama dengan kelas tujuan', async () => {
    const hasil = await pindahkanAnggotaKelas({
      idKeanggotaan: 'angg-prk-1',
      uidPengguna: 'uid-prk-1',
      peran: 'PRAKTIKAN',
      kelasIdAsal: 'kelas-c1',
      kelasIdTujuan: 'kelas-c1',
    });

    assert.equal(hasil.ok, false);
    if (!hasil.ok) {
      assert.equal(hasil.alasan, 'INPUT_TIDAK_VALID');
    }
  });
});