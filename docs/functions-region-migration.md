# Panduan Migrasi Region Cloud Functions ke `asia-southeast2`

Seluruh Cloud Functions di `functions/src/` ditargetkan berjalan di region `asia-southeast2` agar selaras dengan lokasi database Firestore (`firebase.json`) dan meminimalkan latensi bagi pengguna di Indonesia.

## Daftar Fungsi

Fungsi yang diselaraskan ke `asia-southeast2`:

- `autoCloseExpiredSessions` (`onSchedule`, `functions/src/sessions/auto-close-sessions.ts`)
- `recordAttendance` (`onCall`, `functions/src/attendance/record-attendance.ts`)

Fungsi lain yang sudah berada di `asia-southeast2`:

- `demoLogin`
- `processAttendanceFine`
- `queueNotificationIntent`, `deliverNotificationEvent`, `recoverNotifications`
- `createFinePayment`, `midtransWebhook`

## Mengapa Perlu Langkah Migrasi

Pada Cloud Functions (Gen 2), mengubah opsi `region` pada fungsi yang **sudah pernah di-deploy** ke `us-central1` tidak memindahkan fungsi lama secara in-place. Firebase memperlakukan `(us-central1, <nama>)` dan `(asia-southeast2, <nama>)` sebagai dua fungsi berbeda.

Khusus untuk `autoCloseExpiredSessions` (trigger terjadwal per 1 menit), membiarkan instance `us-central1` tetap aktif akan menyebabkan dua job scheduler berjalan bersamaan.

## Langkah Migrasi Aman

### 1. Periksa Region Fungsi yang Sedang Aktif

```bash
firebase functions:list
```

Catat apakah `autoCloseExpiredSessions` atau `recordAttendance` masih tercatat di `us-central1`.

### 2. Deploy Versi `asia-southeast2`

```bash
firebase deploy --only functions:autoCloseExpiredSessions,functions:recordAttendance
```

> **Catatan:** Saat `firebase deploy` mendeteksi perubahan region atau adanya fungsi lama di luar konfigurasi kode saat ini, CLI dapat meminta konfirmasi penghapusan fungsi lama.

### 3. Hapus Instance Lama di `us-central1` (Jika Masih Ada)

Jika `autoCloseExpiredSessions` atau `recordAttendance` sebelumnya sudah ter-deploy di `us-central1` dan masih muncul pada `firebase functions:list`, hapus instance lama secara eksplisit:

```bash
firebase functions:delete autoCloseExpiredSessions recordAttendance --region us-central1
```

### 4. Verifikasi Pasca-Deploy

Pastikan seluruh 9 fungsi tercantum di `asia-southeast2` tanpa ada entri `us-central1`:

```bash
firebase functions:list
firebase functions:log --only autoCloseExpiredSessions,recordAttendance
```
