import type { Peran } from '../../../src/types';

export interface SeedPengguna {
  uid: string;
  nama: string;
  nim: string;
  email: string;
  peran: Peran;
}

export const DATA_PENGGUNA: SeedPengguna[] = [
  // Asisten (2)
  {
    uid: 'asisten-01',
    nama: 'Shafa Aqilla Zahira',
    nim: '24060124140146',
    email: 'asisten1@hadirin.test',
    peran: 'ASISTEN',
  },
  {
    uid: 'asisten-02',
    nama: 'Binar Ridha Wiritanaya',
    nim: '24060124140143',
    email: 'asisten2@hadirin.test',
    peran: 'ASISTEN',
  },

  // Praktikan (22)
  {
    uid: 'praktikan-01',
    nama: 'Romualdus Yoas Wicaksono',
    nim: '24060124120046',
    email: 'praktikan1@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-02',
    nama: 'Shifa Buja Jauza',
    nim: '24060124140182',
    email: 'praktikan2@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-03',
    nama: 'Syuraih Umar Khotthob',
    nim: '24060124130092',
    email: 'praktikan3@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-04',
    nama: 'Yustinus Hendi S',
    nim: '24060124130114',
    email: 'praktikan4@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-05',
    nama: 'Eileen Albert Tandrio',
    nim: '24060124140180',
    email: 'praktikan5@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-06',
    nama: 'Anggita Kirana Puspa',
    nim: '24060124130064',
    email: 'praktikan6@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-07',
    nama: 'Nouvella Rahma Fitrah Legarsi',
    nim: '24060124120029',
    email: 'praktikan7@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-08',
    nama: 'Nashwa Aldebaran',
    nim: '24060124140150',
    email: 'praktikan8@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-09',
    nama: 'Ruth Septriana Sipangkar',
    nim: '24060124120024',
    email: 'praktikan9@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-10',
    nama: 'Syafira Azka Ramadhani',
    nim: '24060124130088',
    email: 'praktikan10@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-11',
    nama: 'Yasmina Syahidah',
    nim: '24060124130116',
    email: 'praktikan11@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-12',
    nama: 'Muhammad Farhan Abdul Azis',
    nim: '24060124140166',
    email: 'praktikan12@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-13',
    nama: 'Annis Fakhiroh Akbar',
    nim: '24060124130110',
    email: 'praktikan13@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-14',
    nama: 'Varissa Nabila Kifli',
    nim: '24060124140125',
    email: 'praktikan14@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-15',
    nama: 'Arini Latifatul Qalbiah',
    nim: '24060124140136',
    email: 'praktikan15@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-16',
    nama: 'Alodia Evelyn Pratikno',
    nim: '24060124130087',
    email: 'praktikan16@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-17',
    nama: 'Alyssa Shane Kurniawan',
    nim: '24060124120038',
    email: 'praktikan17@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-18',
    nama: 'Bagas Nur Ardianto',
    nim: '24060123140063',
    email: 'praktikan18@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-19',
    nama: 'Muhammad Akmal Fazli Riyadi',
    nim: '24060124130123',
    email: 'praktikan19@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-20',
    nama: 'Farras Hilmy Zaidan',
    nim: '24060124120003',
    email: 'praktikan20@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-21',
    nama: 'Devano Trestanto',
    nim: '24060124140149',
    email: 'praktikan21@hadirin.test',
    peran: 'PRAKTIKAN',
  },
  {
    uid: 'praktikan-22',
    nama: 'Dehar Zaidan Dzaki Amirullah',
    nim: '24060124130099',
    email: 'praktikan22@hadirin.test',
    peran: 'PRAKTIKAN',
  },
];