import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { KeuanganItemCard } from '@/components/aslab/keuangan-item-card';
import { KeuanganSummaryCard } from '@/components/aslab/keuangan-summary-card';
import { DropdownSelect } from '@/components/ui/dropdown-select';
import { EmptyState } from '@/components/ui/empty-state';
import { IconAlertCircle, IconWallet } from '@/components/ui/icons';
import { EnterView } from '@/components/ui/motion';
import { Colors, Fonts, Radii, Spacing } from '@/constants/theme';
import { useAuth } from '@/hooks/use-auth';
import {
  useKeuanganAslab,
  type FilterStatusKeuangan,
} from '@/hooks/use-keuangan-aslab';
import type { FilterPeriodeDashboard } from '@/types';

const PERIODE_OPTIONS: readonly {
  key: FilterPeriodeDashboard;
  label: string;
}[] = [
  { key: 'HARI', label: 'Hari Ini' },
  { key: 'MINGGU', label: 'Minggu Ini' },
  { key: 'BULAN', label: 'Bulan Ini' },
];

const STATUS_OPTIONS: readonly {
  key: FilterStatusKeuangan;
  label: string;
}[] = [
  { key: 'SEMUA', label: 'Semua' },
  { key: 'PAID', label: 'Lunas' },
  { key: 'PENDING', label: 'Pending' },
  { key: 'UNPAID', label: 'Belum Dibayar' },
  { key: 'FAILED', label: 'Gagal' },
];

export default function KeuanganAslabScreen() {
  const insets = useSafeAreaInsets();
  const { pengguna, loading: authLoading } = useAuth();
  const [periode, setPeriode] = useState<FilterPeriodeDashboard>('BULAN');
  const [statusFilter, setStatusFilter] =
    useState<FilterStatusKeuangan>('SEMUA');

  const {
    diizinkan,
    rentangPeriode,
    ringkasan,
    tagihanTersaring,
    pembayaranByOrderId,
    memuat,
    galat,
  } = useKeuanganAslab({
    peran: pengguna?.peran,
    periode,
    statusFilter,
  });

  if (authLoading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={Colors.light.primary} />
        <Text style={styles.loadingText}>Memeriksa otorisasi...</Text>
      </View>
    );
  }

  if (!diizinkan) {
    return (
      <View style={styles.centered}>
        <EmptyState
          judul="Akses khusus Aslab"
          pesan="Dashboard Keuangan hanya dapat diakses oleh akun dengan peran Aslab."
          icon={
            <IconAlertCircle size={28} color={Colors.light.danger} strokeWidth={1.8} />
          }
        />
      </View>
    );
  }

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={[
        styles.content,
        { paddingBottom: Spacing.six + insets.bottom },
      ]}
      showsVerticalScrollIndicator={false}
    >
      <EnterView delay={0}>
        <View style={styles.segmentedBar}>
          {PERIODE_OPTIONS.map((opt) => {
            const aktif = periode === opt.key;
            return (
              <Pressable
                key={opt.key}
                accessibilityRole="button"
                accessibilityState={{ selected: aktif }}
                onPress={() => setPeriode(opt.key)}
                style={[styles.segmentBtn, aktif && styles.segmentBtnActive]}
              >
                <Text
                  style={[
                    styles.segmentLabel,
                    aktif && styles.segmentLabelActive,
                  ]}
                >
                  {opt.label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </EnterView>

      <EnterView delay={60}>
        <KeuanganSummaryCard
          labelPeriode={rentangPeriode.label}
          ringkasan={ringkasan}
        />
      </EnterView>

      {galat ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorText}>{galat}</Text>
        </View>
      ) : null}

      <View style={styles.listHeaderRow}>
        <Text style={styles.sectionTitle}>Daftar Transaksi & Tagihan</Text>
        <Text style={styles.countText}>{tagihanTersaring.length} entri</Text>
      </View>

      <View style={styles.statusDropdown}>
        <DropdownSelect
          placeholder="Pilih status"
          compact
          options={STATUS_OPTIONS.map((opt) => ({
            value: opt.key,
            label: opt.label,
          }))}
          selectedValue={statusFilter}
          onSelect={(value) =>
            setStatusFilter(value as FilterStatusKeuangan)
          }
        />
      </View>

      {memuat ? (
        <View style={styles.loadingBlock}>
          <ActivityIndicator size="large" color={Colors.light.primary} />
          <Text style={styles.loadingText}>Memuat laporan keuangan...</Text>
        </View>
      ) : tagihanTersaring.length === 0 ? (
        <EmptyState
          judul="Belum ada transaksi denda"
          pesan="Tidak ada tagihan atau pembayaran denda yang tercatat pada periode dan filter ini."
          icon={<IconWallet size={28} color={Colors.light.primary} strokeWidth={1.8} />}
        />
      ) : (
        <View style={styles.listStack}>
          {tagihanTersaring.map((item) => (
            <KeuanganItemCard
              key={item.idTagihan}
              tagihan={item}
              pembayaran={
                item.latestOrderId
                  ? pembayaranByOrderId[item.latestOrderId]
                  : undefined
              }
            />
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  content: {
    padding: Spacing.four,
    gap: 14,
  },
  statusDropdown: {
    width: 136,
  },
  centered: {
    flex: 1,
    backgroundColor: Colors.light.background,
    alignItems: 'center',
    justifyContent: 'center',
    padding: Spacing.four,
    gap: 12,
  },
  segmentedBar: {
    flexDirection: 'row',
    backgroundColor: Colors.light.backgroundElement,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 4,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: Radii.md,
  },
  segmentBtnActive: {
    backgroundColor: Colors.light.primary,
  },
  segmentLabel: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.textSecondary,
  },
  segmentLabelActive: {
    color: '#FFFFFF',
  },
  listHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  sectionTitle: {
    flex: 1,
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    color: Colors.light.text,
  },
  countText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  loadingBlock: {
    paddingVertical: 36,
    alignItems: 'center',
    gap: 10,
  },
  loadingText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13.5,
    color: Colors.light.textSecondary,
  },
  errorBox: {
    backgroundColor: Colors.light.dangerSoft,
    borderRadius: Radii.md,
    padding: 12,
  },
  errorText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.danger,
  },
  listStack: {
    gap: 10,
  },
});
