import * as Clipboard from 'expo-clipboard';
import { Directory, File, Paths } from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import * as Sharing from 'expo-sharing';
import { useState } from 'react';
import { Alert, Platform, Pressable, StyleSheet, Text, View } from 'react-native';

import { IconCheck, IconCopy } from '@/components/ui/icons';
import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import type { JenisBulkInsert } from '@/types';
import { TEMPLATE_CSV_BULK } from '@/utils/bulk-parser';

interface BulkTemplateCardProps {
  jenis: JenisBulkInsert;
}

const KEY_FOLDER_TEMPLATE_URI = 'hadirin_aslab_template_dir_uri_v1';

const DESKRIPSI_TEMPLATE: Record<JenisBulkInsert, string> = {
  KELAS_LAB:
    `Kolom wajib: mataKuliah, kodeKelas, tahun, hari, jamMulai, jamSelesai, kodeLab (B/C/D/AP), gracePeriodMenit. Denda tetap Rp${NOMINAL_DENDA_TETAP_RUPIAH.toLocaleString('id-ID')} diterapkan otomatis. Kolom fisik lab opsional jika kodeLab sudah terdaftar.`,
  PRAKTIKAN:
    'Kolom wajib: nim, nama, email (praktikan{no}@hadirin.test). Akun dan keanggotaan praktikan dibuat otomatis.',
  ASISTEN:
    'Kolom wajib: nim, nama, email (asisten{no}@hadirin.test), mataKuliah, kodeKelas, tahun. Asisten otomatis ditugaskan ke kelas tersebut.',
};

function tulisKeDirektoriSaf(
  dirUri: string,
  namaFile: string,
  konten: string,
): void {
  const direktori = new Directory(dirUri);
  const fileLama = new File(direktori, namaFile);
  if (fileLama.exists) {
    fileLama.delete();
  }
  const fileBaru = direktori.createFile(namaFile, 'text/csv');
  fileBaru.write(konten);
}

export function BulkTemplateCard({ jenis }: BulkTemplateCardProps) {
  const [tersalin, setTersalin] = useState(false);
  const [kolomTerbuka, setKolomTerbuka] = useState(false);
  const template = TEMPLATE_CSV_BULK[jenis];
  const kolom =
    jenis === 'KELAS_LAB'
      ? [
          'mataKuliah',
          'kodeKelas',
          'tahun',
          'hari',
          'jamMulai',
          'jamSelesai',
          'kodeLab',
          'gracePeriodMenit',
          'namaLab',
          'lokasiGedung',
          'latitude',
          'longitude',
          'radiusPresensi',
        ]
      : jenis === 'ASISTEN'
        ? ['nim', 'nama', 'email', 'mataKuliah', 'kodeKelas', 'tahun']
        : ['nim', 'nama', 'email'];

  const salinTemplate = async () => {
    await Clipboard.setStringAsync(template.konten);
    setTersalin(true);
    setTimeout(() => setTersalin(false), 2000);
  };

  const pilihFolderDanSimpan = async () => {
    try {
      const direktoriTujuan = await Directory.pickDirectoryAsync();
      tulisKeDirektoriSaf(
        direktoriTujuan.uri,
        template.namaFile,
        template.konten,
      );
      await SecureStore.setItemAsync(
        KEY_FOLDER_TEMPLATE_URI,
        direktoriTujuan.uri,
      );

      Alert.alert(
        'Template Tersimpan',
        `File "${template.namaFile}" berhasil disimpan ke folder pilihan Anda. Unduhan berikutnya akan langsung disimpan ke folder yang sama.`,
      );
    } catch (err) {
      const pesan = err instanceof Error ? err.message : '';
      if (
        pesan.toLowerCase().includes('cancel') ||
        pesan.toLowerCase().includes('batal')
      ) {
        return;
      }
      Alert.alert(
        'Gagal menyimpan template',
        pesan || 'Pastikan Anda memilih folder tujuan lalu menekan "Gunakan folder ini".',
      );
    }
  };

  const unduhTemplateFile = async () => {
    try {
      if (Platform.OS === 'android') {
        const savedDirUri = await SecureStore.getItemAsync(
          KEY_FOLDER_TEMPLATE_URI,
        );

        if (savedDirUri) {
          try {
            tulisKeDirektoriSaf(
              savedDirUri,
              template.namaFile,
              template.konten,
            );
            Alert.alert(
              'Template Diunduh',
              `File "${template.namaFile}" otomatis tersimpan di folder template Anda.`,
              [
                {
                  text: 'Ganti Folder',
                  style: 'cancel',
                  onPress: () => void pilihFolderDanSimpan(),
                },
                { text: 'OK' },
              ],
            );
            return;
          } catch {
            await SecureStore.deleteItemAsync(KEY_FOLDER_TEMPLATE_URI);
          }
        }

        Alert.alert(
          'Pilih Folder Penyimpanan',
          'Pada layar berikutnya, pilih folder tujuan penyimpanan (misalnya Documents atau buat folder baru di Download), lalu tekan tombol "Gunakan folder ini" di bagian bawah.',
          [
            { text: 'Batal', style: 'cancel' },
            {
              text: 'Pilih Folder',
              onPress: () => void pilihFolderDanSimpan(),
            },
          ],
        );
        return;
      }

      const fileTarget = new File(Paths.cache, template.namaFile);
      fileTarget.write(template.konten);

      const bisaShare = await Sharing.isAvailableAsync();
      if (!bisaShare) {
        await Clipboard.setStringAsync(template.konten);
        Alert.alert(
          'Template Disalin',
          `Isi ${template.namaFile} telah disalin ke clipboard.`,
        );
        return;
      }

      await Sharing.shareAsync(fileTarget.uri, {
        mimeType: 'text/csv',
        dialogTitle: `Simpan ${template.namaFile}`,
        UTI: 'public.comma-separated-values-text',
      });
    } catch (err) {
      Alert.alert(
        'Gagal mengunduh template',
        err instanceof Error ? err.message : 'Terjadi kesalahan saat menyimpan file CSV.',
      );
    }
  };

  return (
    <View style={styles.card}>
      <View style={styles.headerRow}>
        <View style={styles.titleWrap}>
          <Text style={styles.title}>Template CSV</Text>
          <Text style={styles.fileName} numberOfLines={1}>{template.namaFile}</Text>
        </View>
        <Pressable
          onPress={() => setKolomTerbuka((prev) => !prev)}
          style={({ pressed }) => [styles.columnToggle, pressed && styles.pressed]}
        >
          <Text style={styles.columnToggleText}>
            {kolomTerbuka ? 'Tutup kolom' : `${kolom.length} kolom`}
          </Text>
        </Pressable>
      </View>

      {kolomTerbuka ? (
        <View style={styles.columnChips}>
          {kolom.map((namaKolom, index) => (
            <View
              key={namaKolom}
              style={[
                styles.columnChip,
                jenis === 'KELAS_LAB' && index >= 8 && styles.optionalChip,
              ]}
            >
              <Text style={styles.columnChipText}>{namaKolom}</Text>
            </View>
          ))}
        </View>
      ) : (
        <Text style={styles.desc} numberOfLines={2}>{DESKRIPSI_TEMPLATE[jenis]}</Text>
      )}

      <View style={styles.actionsRow}>
        <Pressable
          onPress={() => void salinTemplate()}
          style={({ pressed }) => [styles.secondaryBtn, pressed && styles.pressed]}
        >
          {tersalin ? (
            <IconCheck size={14} color={Colors.light.success} />
          ) : (
            <IconCopy size={14} color={Colors.light.text} />
          )}
          <Text
            style={[
              styles.secondaryBtnText,
              tersalin && { color: Colors.light.success },
            ]}
          >
            {tersalin ? 'Tersalin' : 'Salin CSV'}
          </Text>
        </Pressable>

        <Pressable
          onPress={() => void unduhTemplateFile()}
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.primaryBtnText}>Unduh Template</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 10,
    gap: 8,
    ...Shadows.subtle,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleWrap: {
    flex: 1,
    gap: 1,
  },
  title: {
    fontFamily: Fonts.sansBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  fileName: {
    fontFamily: Fonts.sans,
    fontSize: 10.5,
    color: Colors.light.textSecondary,
  },
  columnToggle: {
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.primarySoft,
    paddingHorizontal: 9,
    paddingVertical: 6,
  },
  columnToggleText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11,
    color: Colors.light.primary,
  },
  columnChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
  },
  columnChip: {
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.primarySoft,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  optionalChip: {
    backgroundColor: Colors.light.backgroundElement,
  },
  columnChipText: {
    fontFamily: Fonts.mono,
    fontSize: 9.5,
    color: Colors.light.text,
  },
  desc: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: Colors.light.textSecondary,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  secondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.background,
    paddingHorizontal: 10,
  },
  secondaryBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.text,
  },
  primaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    minHeight: 38,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    paddingHorizontal: 10,
  },
  primaryBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.85,
  },
});