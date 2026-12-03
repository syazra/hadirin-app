import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { IconCheck } from '@/components/ui/icons';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import type { Keanggotaan, Kelas } from '@/types';

interface PindahKelasSheetProps {
  visible: boolean;
  anggota: Keanggotaan | null;
  kelasAsal: Kelas | null;
  daftarKelasTujuan: Kelas[];
  memindahkan: boolean;
  errorPesan?: string | null;
  onTutup: () => void;
  onKonfirmasiPindah: (kelasIdTujuan: string) => void;
}

export function PindahKelasSheet({
  visible,
  anggota,
  kelasAsal,
  daftarKelasTujuan,
  memindahkan,
  errorPesan = null,
  onTutup,
  onKonfirmasiPindah,
}: PindahKelasSheetProps) {
  const [kelasIdTujuan, setKelasIdTujuan] = useState('');
  const [sembunyikanError, setSembunyikanError] = useState(false);
  const [prevErrorPesan, setPrevErrorPesan] = useState(errorPesan);
  const [prevVisible, setPrevVisible] = useState(visible);

  if (errorPesan !== prevErrorPesan) {
    setPrevErrorPesan(errorPesan);
    setSembunyikanError(false);
  }

  if (visible !== prevVisible) {
    setPrevVisible(visible);
    if (visible) {
      setKelasIdTujuan('');
      setSembunyikanError(false);
    }
  }

  const handleTutup = () => {
    setKelasIdTujuan('');
    setSembunyikanError(true);
    onTutup();
  };

  const peranLabel =
    anggota?.peran === 'ASISTEN' ? 'Asisten Praktikum' : 'Praktikan';
  const pesanErrorTampil = !sembunyikanError ? errorPesan : null;

  return (
    <BottomSheet
      visible={visible}
      onTutup={handleTutup}
      nonaktifTutup={memindahkan}
      accessibilityLabelTutup="Tutup pemindahan kelas"
    >
      <View style={styles.wrap}>
        <Text style={styles.heading}>Pindahkan {peranLabel}</Text>

        {anggota ? (
          <View style={styles.infoCard}>
            <Text style={styles.memberName}>{anggota.nama}</Text>
            <Text style={styles.memberMeta}>
              NIM {anggota.nim} • {peranLabel}
            </Text>
            {kelasAsal ? (
              <Text style={styles.originText}>
                Dari: {kelasAsal.namaPraktikum}
                {kelasAsal.kodeLab ? ` (Lab ${kelasAsal.kodeLab})` : ''}
              </Text>
            ) : null}
          </View>
        ) : null}

        <Text style={styles.noteText}>
          Perpindahan hanya mengubah keanggotaan kelas tanpa memindahkan jadwal
          ataupun sesi praktikum yang sudah ada.
        </Text>

        <View style={styles.section}>
          <Text style={styles.label}>Pilih Kelas Tujuan</Text>
          {daftarKelasTujuan.length === 0 ? (
            <Text style={styles.emptyText}>
              Tidak ada kelas aktif lain yang tersedia sebagai tujuan.
            </Text>
          ) : (
            <ScrollView style={styles.listScroll} showsVerticalScrollIndicator>
              {daftarKelasTujuan.map((kelas) => {
                const terpilih = kelas.idKelas === kelasIdTujuan;
                const jadwalTeks = [
                  kelas.hari,
                  kelas.jamMulai && kelas.jamSelesai
                    ? `${kelas.jamMulai}–${kelas.jamSelesai}`
                    : kelas.jamMulai,
                  kelas.kodeLab ? `Lab ${kelas.kodeLab}` : null,
                ]
                  .filter(Boolean)
                  .join(' • ');

                return (
                  <Pressable
                    key={kelas.idKelas}
                    disabled={memindahkan}
                    onPress={() => {
                      setKelasIdTujuan(kelas.idKelas);
                      setSembunyikanError(true);
                    }}
                    style={[
                      styles.optionItem,
                      terpilih && styles.optionItemActive,
                    ]}
                  >
                    <View style={styles.optionInfo}>
                      <Text style={styles.optionTitle}>
                        {kelas.namaPraktikum}
                      </Text>
                      {jadwalTeks ? (
                        <Text style={styles.optionSub}>{jadwalTeks}</Text>
                      ) : null}
                    </View>
                    {terpilih ? (
                      <IconCheck size={16} color={Colors.light.primary} />
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>

        {pesanErrorTampil ? (
          <View
            style={styles.errorBox}
            accessibilityRole="alert"
            accessibilityLiveRegion="polite"
          >
            <Text style={styles.errorTitle}>Pemindahan Ditolak</Text>
            <Text style={styles.errorText}>{pesanErrorTampil}</Text>
          </View>
        ) : null}

        <View style={styles.actions}>
          <View style={styles.col}>
            <AppButton
              title="Batal"
              variant="outline"
              fullWidth
              disabled={memindahkan}
              onPress={handleTutup}
            />
          </View>
          <View style={styles.col}>
            <Pressable
              disabled={memindahkan || !kelasIdTujuan}
              onPress={() => {
                setSembunyikanError(false);
                onKonfirmasiPindah(kelasIdTujuan);
              }}
              style={({ pressed }) => [
                styles.confirmBtn,
                (memindahkan || !kelasIdTujuan) && styles.disabledBtn,
                pressed && styles.pressed,
              ]}
            >
              {memindahkan ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <Text style={styles.confirmBtnText}>Pindahkan</Text>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  wrap: {
    gap: 12,
  },
  heading: {
    fontFamily: Fonts.sansBold,
    fontSize: 18,
    color: Colors.light.text,
  },
  infoCard: {
    backgroundColor: Colors.light.backgroundElement,
    borderRadius: Radii.md,
    padding: 12,
    gap: 3,
  },
  memberName: {
    fontFamily: Fonts.sansBold,
    fontSize: 14.5,
    color: Colors.light.text,
  },
  memberMeta: {
    fontFamily: Fonts.sans,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  originText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.primary,
    marginTop: 2,
  },
  noteText: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: Colors.light.textSecondary,
  },
  section: {
    gap: 8,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.text,
  },
  emptyText: {
    fontFamily: Fonts.sans,
    fontSize: 13,
    color: Colors.light.textSecondary,
    paddingVertical: 10,
  },
  listScroll: {
    maxHeight: 240,
  },
  optionItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 11,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
    marginBottom: 8,
  },
  optionItemActive: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.primarySoft,
  },
  optionInfo: {
    flex: 1,
    gap: 2,
  },
  optionTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  optionSub: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  errorBox: {
    padding: 12,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: '#FAD0DC',
    backgroundColor: Colors.light.dangerSoft,
    gap: 3,
  },
  errorTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.danger,
  },
  errorText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.light.danger,
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    paddingTop: 4,
  },
  col: {
    flex: 1,
  },
  confirmBtn: {
    minHeight: 48,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
    ...Shadows.primaryGlow,
  },
  confirmBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
  disabledBtn: {
    opacity: 0.55,
  },
  pressed: {
    opacity: 0.85,
  },
});