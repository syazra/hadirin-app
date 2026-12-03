import { useMemo, useState } from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import {
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { PindahKelasSheet } from '@/components/aslab/pindah-kelas-sheet';
import { BottomSheet } from '@/components/ui/bottom-sheet';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import { IconCheck, IconUsers } from '@/components/ui/icons';
import { LoadingState } from '@/components/ui/loading-state';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { MAKS_ASISTEN_PER_KELAS } from '@/constants/kelas';
import { useDistribusiKelas } from '@/hooks/use-distribusi-kelas';
import { useKelasAslab } from '@/hooks/use-kelas-aslab';
import type { Keanggotaan, PeranKeanggotaan } from '@/types';
import { ambilDaftarAsistenKelas } from '@/utils/validasi-form';

type FilterPeran = 'SEMUA' | PeranKeanggotaan;

const OPSI_FILTER: { key: FilterPeran; label: string }[] = [
  { key: 'SEMUA', label: 'Semua' },
  { key: 'PRAKTIKAN', label: 'Praktikan' },
  { key: 'ASISTEN', label: 'Asisten' },
];

export default function PindahPesertaScreen() {
  const { peran: peranParam } = useLocalSearchParams<{ peran?: string }>();
  const peranTerkunci: PeranKeanggotaan | null =
    peranParam === 'PRAKTIKAN' || peranParam === 'ASISTEN'
      ? peranParam
      : null;

  return (
    <PindahPesertaContent
      key={peranTerkunci ?? 'SEMUA'}
      peranTerkunci={peranTerkunci}
    />
  );
}

function PindahPesertaContent({
  peranTerkunci,
}: {
  peranTerkunci: PeranKeanggotaan | null;
}) {
  const {
    kelas: daftarKelas,
    loading: loadingKelas,
    cobaLagi: muatUlangKelas,
  } = useKelasAslab();

  const [kelasIdAsal, setKelasIdAsal] = useState('');
  const [pickerAsalTerbuka, setPickerAsalTerbuka] = useState(false);
  const [filterPeran, setFilterPeran] = useState<FilterPeran>(
    peranTerkunci ?? 'SEMUA',
  );
  const [anggotaDipilih, setAnggotaDipilih] = useState<Keanggotaan | null>(null);

  const kelasAktifList = useMemo(
    () => daftarKelas.filter((k) => !k.diarsipkan),
    [daftarKelas],
  );

  const kelasIdAsalAktif = kelasIdAsal || kelasAktifList[0]?.idKelas || '';

  const kelasAsalObj = useMemo(
    () => kelasAktifList.find((k) => k.idKelas === kelasIdAsalAktif) ?? null,
    [kelasAktifList, kelasIdAsalAktif],
  );

  const daftarKelasTujuan = useMemo(() => {
    const kandidat = kelasAktifList.filter((k) => k.idKelas !== kelasIdAsalAktif);
    if (anggotaDipilih?.peran === 'ASISTEN') {
      return kandidat.filter(
        (k) => ambilDaftarAsistenKelas(k).length < MAKS_ASISTEN_PER_KELAS,
      );
    }
    return kandidat;
  }, [kelasAktifList, kelasIdAsalAktif, anggotaDipilih]);

  const {
    anggota,
    loading: loadingAnggota,
    error,
    memindahkan,
    muatAnggota,
    pindahkan,
  } = useDistribusiKelas(kelasIdAsalAktif);

  const anggotaTersaring = useMemo(() => {
    if (filterPeran === 'SEMUA') return anggota;
    return anggota.filter((item) => (item.peran ?? 'PRAKTIKAN') === filterPeran);
  }, [anggota, filterPeran]);

  const jalankanPindah = async (kelasIdTujuan: string) => {
    if (!anggotaDipilih || !kelasIdAsalAktif) return;

    const peranAnggota: PeranKeanggotaan =
      anggotaDipilih.peran === 'ASISTEN' ? 'ASISTEN' : 'PRAKTIKAN';

    const hasil = await pindahkan({
      idKeanggotaan: anggotaDipilih.idKeanggotaan,
      uidPengguna: anggotaDipilih.uid,
      peran: peranAnggota,
      kelasIdAsal: kelasIdAsalAktif,
      kelasIdTujuan,
    });

    if (hasil.ok) {
      const namaAnggota = anggotaDipilih.nama;
      const kelasTujuanObj = daftarKelasTujuan.find(
        (k) => k.idKelas === kelasIdTujuan,
      );
      setAnggotaDipilih(null);
      muatUlangKelas();
      void muatAnggota();
      Alert.alert(
        'Berhasil dipindahkan',
        `${namaAnggota} telah dipindahkan ke ${kelasTujuanObj?.namaPraktikum ?? 'kelas tujuan'}.`,
      );
    } else {
      Alert.alert('Gagal memindahkan', hasil.pesan);
    }
  };

  return (
    <>
      <Stack.Screen
        options={{
          title: peranTerkunci
            ? `Pindah ${peranTerkunci === 'PRAKTIKAN' ? 'Praktikan' : 'Asisten'}`
            : 'Pindah Kelas',
        }}
      />
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <View style={styles.headerSection}>
          <Text style={styles.label}>Kelas Praktikum Asal</Text>
          <Pressable
            onPress={() => setPickerAsalTerbuka(true)}
            style={({ pressed }) => [
              styles.selectorBox,
              pressed && styles.pressed,
            ]}
          >
            <Text
              style={
                kelasAsalObj
                  ? styles.selectorValueText
                  : styles.selectorPlaceholderText
              }
              numberOfLines={1}
            >
              {kelasAsalObj
                ? `${kelasAsalObj.namaPraktikum}${
                    kelasAsalObj.kodeLab ? ` • Lab ${kelasAsalObj.kodeLab}` : ''
                  }`
                : loadingKelas
                  ? 'Memuat daftar kelas…'
                  : 'Pilih kelas asal…'}
            </Text>
            <Text style={styles.selectorActionText}>Ganti</Text>
          </Pressable>

          {!peranTerkunci ? (
            <View style={styles.filterRow}>
              {OPSI_FILTER.map((opsi) => {
                const aktif = filterPeran === opsi.key;
                return (
                  <Pressable
                    key={opsi.key}
                    onPress={() => setFilterPeran(opsi.key)}
                    style={[styles.filterChip, aktif && styles.filterChipActive]}
                  >
                    <Text
                      style={[
                        styles.filterText,
                        aktif && styles.filterTextActive,
                      ]}
                    >
                      {opsi.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          ) : null}
        </View>

        {loadingKelas || loadingAnggota ? (
          <LoadingState pesan="Memuat daftar praktikan dan asisten..." />
        ) : error ? (
          <ErrorState
            judul="Gagal memuat anggota kelas"
            pesan={error}
            onCobaLagi={muatAnggota}
          />
        ) : anggotaTersaring.length === 0 ? (
          <View style={styles.emptyWrap}>
            <EmptyState
              judul="Tidak ada anggota aktif"
              pesan="Belum ada praktikan atau asisten aktif pada kelas dan filter yang dipilih."
              icon={<IconUsers size={26} color={Colors.light.brandMid} />}
            />
          </View>
        ) : (
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.listContent}
            showsVerticalScrollIndicator={false}
          >
            {anggotaTersaring.map((item) => {
              const isAsisten = item.peran === 'ASISTEN';
              return (
                <View key={item.idKeanggotaan} style={styles.card}>
                  <View style={styles.cardInfo}>
                    <View style={styles.nameRow}>
                      <Text style={styles.memberName} numberOfLines={1}>
                        {item.nama}
                      </Text>
                      <View
                        style={[
                          styles.roleBadge,
                          isAsisten ? styles.roleAsisten : styles.rolePraktikan,
                        ]}
                      >
                        <Text
                          style={[
                            styles.roleText,
                            {
                              color: isAsisten
                                ? Colors.light.brandMid
                                : Colors.light.primary,
                            },
                          ]}
                        >
                          {isAsisten ? 'Asisten' : 'Praktikan'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.memberNim}>NIM {item.nim}</Text>
                  </View>

                  <Pressable
                    onPress={() => setAnggotaDipilih(item)}
                    style={({ pressed }) => [
                      styles.moveBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.moveBtnText}>Pindah</Text>
                  </Pressable>
                </View>
              );
            })}
          </ScrollView>
        )}
      </SafeAreaView>

      <BottomSheet
        visible={pickerAsalTerbuka}
        onTutup={() => setPickerAsalTerbuka(false)}
        accessibilityLabelTutup="Tutup pilihan kelas asal"
      >
        <View style={styles.pickerWrap}>
          <Text style={styles.pickerHeading}>Pilih Kelas Asal</Text>
          {kelasAktifList.length === 0 ? (
            <Text style={styles.pickerEmpty}>Belum ada kelas aktif.</Text>
          ) : (
            <ScrollView style={styles.pickerScroll}>
              {kelasAktifList.map((item) => {
                const terpilih = item.idKelas === kelasIdAsalAktif;
                return (
                  <Pressable
                    key={item.idKelas}
                    onPress={() => {
                      setKelasIdAsal(item.idKelas);
                      setPickerAsalTerbuka(false);
                    }}
                    style={[
                      styles.pickerItem,
                      terpilih && styles.pickerItemActive,
                    ]}
                  >
                    <View style={styles.pickerItemInfo}>
                      <Text style={styles.pickerItemTitle}>
                        {item.namaPraktikum}
                      </Text>
                      {item.kodeLab ? (
                        <Text style={styles.pickerItemSub}>
                          Lab {item.kodeLab}
                        </Text>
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
      </BottomSheet>

      <PindahKelasSheet
        key={anggotaDipilih?.idKeanggotaan ?? 'closed'}
        visible={anggotaDipilih !== null}
        anggota={anggotaDipilih}
        kelasAsal={kelasAsalObj}
        daftarKelasTujuan={daftarKelasTujuan}
        memindahkan={memindahkan}
        onTutup={() => {
          if (!memindahkan) setAnggotaDipilih(null);
        }}
        onKonfirmasiPindah={(kelasIdTujuan) => {
          void jalankanPindah(kelasIdTujuan);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  headerSection: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 10,
    gap: 10,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.text,
  },
  selectorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 46,
    borderRadius: Radii.md,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
    paddingHorizontal: 14,
    ...Shadows.subtle,
  },
  selectorValueText: {
    flex: 1,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  selectorPlaceholderText: {
    flex: 1,
    fontFamily: Fonts.sans,
    fontSize: 13.5,
    color: Colors.light.textSecondary,
  },
  selectorActionText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.primary,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterChip: {
    flex: 1,
    minHeight: 36,
    borderRadius: Radii.pill,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterChipActive: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.primarySoft,
  },
  filterText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  filterTextActive: {
    color: Colors.light.primary,
  },
  emptyWrap: {
    flex: 1,
    padding: 20,
    justifyContent: 'center',
  },
  scroll: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 20,
    paddingTop: 4,
    paddingBottom: 32,
    gap: 10,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: Colors.light.card,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 14,
    ...Shadows.subtle,
  },
  cardInfo: {
    flex: 1,
    gap: 4,
  },
  nameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  memberName: {
    flexShrink: 1,
    fontFamily: Fonts.sansBold,
    fontSize: 14,
    color: Colors.light.text,
  },
  roleBadge: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radii.pill,
  },
  roleAsisten: {
    backgroundColor: Colors.light.brandMidSoft,
  },
  rolePraktikan: {
    backgroundColor: Colors.light.primarySoft,
  },
  roleText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11,
  },
  memberNim: {
    fontFamily: Fonts.mono,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  moveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primarySoft,
  },
  moveBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.primary,
  },
  pickerWrap: {
    gap: 12,
  },
  pickerHeading: {
    fontFamily: Fonts.sansBold,
    fontSize: 17,
    color: Colors.light.text,
  },
  pickerEmpty: {
    fontFamily: Fonts.sans,
    fontSize: 13.5,
    color: Colors.light.textSecondary,
    paddingVertical: 12,
  },
  pickerScroll: {
    maxHeight: 320,
  },
  pickerItem: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    marginBottom: 6,
    backgroundColor: Colors.light.backgroundElement,
  },
  pickerItemActive: {
    backgroundColor: Colors.light.primarySoft,
  },
  pickerItemInfo: {
    flex: 1,
    gap: 2,
  },
  pickerItemTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  pickerItemSub: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  pressed: {
    opacity: 0.85,
  },
});
