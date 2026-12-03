# Strategi Firebase App Check untuk Build APK Preview Sideload

Dokumen ini menjelaskan kebijakan dan langkah konfigurasi Firebase App Check saat mendistribusikan APK EAS profil `preview` (`distribution: "internal"`) secara sideload di luar Google Play.

## Invariant Keamanan

- Pada `src/lib/firebase-app-check.ts`, `pilihProviderAppCheckAndroid(__DEV__)` memastikan:
  - Build pengembangan (`__DEV__ === true`) memakai provider `debug`.
  - Build rilis dan `preview` (`__DEV__ === false`) **selalu** memakai provider `playIntegrity`.
- Jangan pernah mengaktifkan provider `debug` pada bundle `preview` atau `production`, dan jangan menyimpan debug secret di repositori atau variabel `EXPO_PUBLIC_*`.

## Mengapa APK Preview Sideload Terdampak

EAS `preview` menghasilkan bundle JS rilis (`__DEV__ === false`) yang diinstal langsung dari file `.apk` (sideload), bukan melalui Google Play Store. Pada perangkat yang menginstal APK di luar Play Store, atestasi Play Integrity dapat gagal atau menghasilkan verdict tidak terverifikasi.

Jika inisialisasi App Check gagal di sisi native, `prepareAndroidAppCheck` menangkap error secara aman (tanpa mencetak detail token atau exception) dan mencatat peringatan konfigurasi Play Integrity/monitoring agar login reguler dan alur aplikasi yang tidak menerapkan enforcement tetap dapat berjalan.

## Strategi Konfigurasi

### Strategi 1 — QA Internal via APK Sideload (Direkomendasikan untuk Preview)

1. **Pertahankan mode Unenforced (Monitoring) di Firebase Console** untuk Firestore, Firebase Auth, dan Storage pada project staging/preview selama distribusi masih berupa APK sideload.
2. **Daftarkan SHA-256 keystore preview EAS** ke Firebase Console (`Project Settings -> Your apps -> Android app -> Add fingerprint`):
   ```sh
   npx eas-cli@latest credentials --platform android
   ```
3. **Cakupan layanan:** Alur utama (`login`, `presensi` melalui endpoint `/api/presensi`, `izin`, dan `denda` melalui `createFinePayment`) tetap berfungsi normal selama enforcement App Check ketat tidak diaktifkan pada layanan tersebut. Hanya callable `demoLogin` yang secara eksplisit mewajibkan token App Check valid (`enforceAppCheck`).

### Strategi 2 — Pengujian dengan App Check Enforced

Apabila App Check **wajib** dalam mode Enforced:

- **Untuk APK rilis/preview:** distribusikan melalui **Google Play Internal Testing** agar Google Play menandatangani/mengirim APK dan Play Integrity dapat mengeluarkan verdict valid.
- **Untuk pengujian perangkat lokal tanpa Play Store:** gunakan build `development` (`npx eas-cli@latest build --platform android --profile development`) lalu daftarkan debug token perangkat secara privat di Firebase Console App Check.

## Checklist Verifikasi Manual pada APK Preview Sideload

Setelah APK `preview` terpasang di perangkat Android uji:

- [ ] Login reguler (Aslab / Asisten / Praktikan) berhasil menuju dashboard peran masing-masing.
- [ ] Pemindaian QR presensi + validasi lokasi GPS berhasil mencatat kehadiran.
- [ ] Pengajuan izin oleh Praktikan dan pemeriksaan/keputusan izin oleh Asisten berhasil tersimpan.
- [ ] Pembuatan tagihan denda keterlambatan dan inisiasi pembayaran denda (`createFinePayment`) berjalan tanpa penolakan `app-check`.
