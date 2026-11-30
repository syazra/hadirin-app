import * as Clipboard from 'expo-clipboard';
import { useState } from 'react';
import { Alert, Pressable, Share, StyleSheet, Text, View } from 'react-native';

import { IconCheck, IconCopy } from '@/components/ui/icons';
import { NOMINAL_DENDA_TETAP_RUPIAH } from '@/constants/kelas';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import type { JenisBulkInsert } from '@/types';
import { buatTemplateBulk } from '@/utils/bulk-template-generator';

interface BulkTemplateCardProps {
  jenis: JenisBulkInsert;
}

const DESKRIPSI_TEMPLATE: Record<JenisBulkInsert, string> = {
  KELAS_LAB:
    `Kolom wajib: mataKuliah, kodeKelas, tahun, kodeLab (B/C/D/AP), gracePeriodMenit. Denda tetap Rp${NOMINAL_DENDA_TETAP_RUPIAH.toLocaleString('id-ID')} diterapkan otomatis. Kolom fisik lab opsional jika kodeLab sudah terdaftar.`,
  PRAKTIKAN:
    'Kolom wajib: nim, nama, email. Kolom kodePeserta bersifat opsional.',
  ASISTEN:
    'Kolom wajib: nim, nama, email. Hanya akun dengan peran ASISTEN yang dapat diproses.',
};

export function BulkTemplateCard({ jenis }: BulkTemplateCardProps) {
  const [tersalin, setTersalin] = useState(false);
  const [kolomTerbuka, setKolomTerbuka] = useState(false);
  const template = buatTemplateBulk(jenis);
  const kolom = jenis === 'KELAS_LAB'
    ? [
        'mataKuliah',
        'kodeKelas',
        'tahun',
        'kodeLab',
        'gracePeriodMenit',
        'namaLab',
        'lokasiGedung',
        'latitude',
        'longitude',
        'radiusPresensi',
      ]
    : jenis === 'PRAKTIKAN'
      ? ['nim', 'nama', 'email', 'kodePeserta']
      : ['nim', 'nama', 'email'];

  const salinTemplate = async () => {
    await Clipboard.setStringAsync(template.kontenCsv);
    setTersalin(true);
    setTimeout(() => setTersalin(false), 2000);
  };

  const bagikanTemplate = async () => {
    try {
      await Share.share({
        title: template.namaFile,
        message: template.kontenCsv,
      });
    } catch (err) {
      Alert.alert(
        'Gagal membagikan template',
        err instanceof Error ? err.message : 'Terjadi kesalahan saat membagikan template.',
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
                jenis === 'KELAS_LAB' && index >= 5 && styles.optionalChip,
                jenis === 'PRAKTIKAN' && index === 3 && styles.optionalChip,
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
          onPress={() => void bagikanTemplate()}
          style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
        >
          <Text style={styles.primaryBtnText}>Unduh / Bagikan</Text>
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
  previewBox: {
    backgroundColor: Colors.light.backgroundElement,
    borderRadius: Radii.md,
    padding: 10,
  },
  previewText: {
    fontFamily: Fonts.mono,
    fontSize: 11,
    lineHeight: 16,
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