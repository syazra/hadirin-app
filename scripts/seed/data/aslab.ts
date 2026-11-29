export interface SeedAslab {
  uid: string;
  nama: string;
  nim: string;
  email: string;
  peran: 'ASLAB';
  kodePeserta: string;
}

export const DATA_SEED_ASLAB: SeedAslab[] = [
  {
    uid: 'aslab-01',
    nama: 'Gege Centiana Putra',
    nim: '24060123130001',
    email: 'aslab1@hadirin.test',
    peran: 'ASLAB',
    kodePeserta: 'ASLAB001',
  },
  {
    uid: 'aslab-02',
    nama: 'Gibran Ahmad Maulana',
    nim: '24060123130002',
    email: 'aslab2@hadirin.test',
    peran: 'ASLAB',
    kodePeserta: 'ASLAB002',
  },
];