import { useLocalSearchParams } from 'expo-router';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { TagihanDendaCard } from '@/components/praktikan/tagihan-denda-card';
import { BrandGradient } from '@/components/ui/brand-gradient';
import { EmptyState } from '@/components/ui/empty-state';
import { IconCheckCircle, IconWallet } from '@/components/ui/icons';
import { EnterView } from '@/components/ui/motion';
import { StatusBadge } from '@/components/ui/status-badge';
import { Colors, Fonts, Radii, Shadows, Spacing } from '@/constants/theme';
import { useAuth } from '@/hooks/use-auth';
import { useTagihanDendaPraktikan } from '@/hooks/use-tagihan-denda-praktikan';
import {
  buatTransaksiPembayaranDenda,
  bukaHalamanPembayaranMidtrans,
} from '@/services/denda-service';
import type { TagihanDenda } from '@/types';
import {
  formatRupiah,
  formatTanggalJamWib,
  hitungRingkasanKeuangan,
} from '@/utils/periode-waktu';

type FilterTabDenda = 'SEMUA' | 'BELUM_LUNAS' | 'LUNAS';

const FILTER_OPTIONS: readonly { key: FilterTabDenda; label: string }[] = [
  { key: 'SEMUA', label: 'Semua' },
  { key: 'BELUM_LUNAS', label: 'Perlu Dibayar' },
  { key: 'LUNAS', label: 'Lunas' },
];

export default function DendaPraktikanScreen() {
  const insets = useSafeAreaInsets();
  const { tagihanId: tagihanIdParam } = useLocalSearchParams<{
    tagihanId?: string;
  }>();
  const { pengguna } = useAuth();
  const { tagihanList, pembayaranList, memuat, galat } =
    useTagihanDendaPraktikan(pengguna?.uid);

  const [filterAktif, setFilterAktif] = useState<FilterTabDenda>('SEMUA');
  const [tagihanDiprosesId, setTagihanDiprosesId] = useState<string | null>(
    null,
  );
  const [pesanInfo, setPesanInfo] = useState<string | null>(null);

  const ringkasan = useMemo(
    () => hitungRingkasanKeuangan(tagihanList),
    [tagihanList],
  );

  const totalBelumLunas =
    ringkasan.totalBelumDibayar + ringkasan.totalPending + ringkasan.totalGagal;
  const jumlahBelumLunas =
    ringkasan.jumlahBelumDibayar +
    ringkasan.jumlahPending +
    ringkasan.jumlahGagal;

  const tagihanTersaring = useMemo(() => {
    if (filterAktif === 'LUNAS') {
      return tagihanList.filter((item) => item.statusPembayaran === 'PAID');
    }
    if (filterAktif === 'BELUM_LUNAS') {
      return tagihanList.filter((item) => item.statusPembayaran !== 'PAID');
    }
    return tagihanList;
  }, [tagihanList, filterAktif]);

  const handleBayarDenda = async (tagihan: TagihanDenda) => {
    if (tagihanDiprosesId) return;
    setTagihanDiprosesId(tagihan.idTagihan);
    setPesanInfo(null);

    try {
      const hasilSnap = await buatTransaksiPembayaranDenda(tagihan.idTagihan);
      if (!hasilSnap.ok) {
        Alert.alert('Tidak dapat memproses pembayaran', hasilSnap.pesan);
        return;
      }

      const hasilBrowser = await bukaHalamanPembayaranMidtrans(
        hasilSnap.data.redirectUrl,
      );
      if (!hasilBrowser.ok) {
        Alert.alert('Gagal membuka pembayaran', hasilBrowser.pesan);
        return;
      }

      setPesanInfo(
        'Halaman pembayaran ditutup. Status tagihan diperbarui otomatis segera setelah verifikasi Midtrans diterima server.',
      );
    } finally {
      setTagihanDiprosesId(null);
    }
  };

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
        <BrandGradient variant="brand" style={styles.heroCard}>
          <View style={styles.heroTopRow}>
            <View style={styles.heroIconWrap}>
              <IconWallet size={22} color="#FFFFFF" strokeWidth={2} />
            </View>
            <Text style={styles.heroEyebrow}>Midtrans Sandbox</Text>
          </View>

          <Text style={styles.heroLabel}>Total Tagihan Belum Lunas</Text>
          <Text style={styles.heroAmount}>{formatRupiah(totalBelumLunas)}</Text>

          <View style={styles.heroStatsRow}>
            <View style={styles.heroStatPill}>
              <Text style={styles.heroStatText}>
                {jumlahBelumLunas} tagihan aktif
              </Text>
            </View>
            <View style={styles.heroStatPill}>
              <Text style={styles.heroStatText}>
                {ringkasan.jumlahLunas} lunas ({formatRupiah(ringkasan.totalLunas)})
              </Text>
            </View>
          </View>
        </BrandGradient>
      </EnterView>

      {pesanInfo ? (
        <View style={styles.infoBanner}>
          <IconCheckCircle size={18} color={Colors.light.primary} strokeWidth={2} />
          <Text style={styles.infoBannerText}>{pesanInfo}</Text>
        </View>
      ) : null}

      {galat ? (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText}>{galat}</Text>
        </View>
      ) : null}

      <View style={styles.filterRow}>
        {FILTER_OPTIONS.map((opt) => {
          const aktif = filterAktif === opt.key;
          return (
            <Pressable
              key={opt.key}
              accessibilityRole="button"
              accessibilityState={{ selected: aktif }}
              onPress={() => setFilterAktif(opt.key)}
              style={[styles.filterPill, aktif && styles.filterPillActive]}
            >
              <Text
                style={[
                  styles.filterPillText,
                  aktif && styles.filterPillTextActive,
                ]}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {memuat ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator size="large" color={Colors.light.primary} />
          <Text style={styles.loadingText}>Memuat tagihan denda...</Text>
        </View>
      ) : tagihanTersaring.length === 0 ? (
        <EmptyState
          judul={
            tagihanList.length === 0
              ? 'Belum ada tagihan denda'
              : 'Tidak ada tagihan pada filter ini'
          }
          pesan={
            tagihanList.length === 0
              ? 'Kehadiran tepat waktu atau kelas tanpa denda tidak menimbulkan tagihan.'
              : 'Pilih filter lain untuk melihat seluruh daftar tagihan.'
          }
          icon={<IconWallet size={28} color={Colors.light.primary} strokeWidth={1.8} />}
        />
      ) : (
        <View style={styles.listStack}>
          {tagihanTersaring.map((item) => (
            <TagihanDendaCard
              key={item.idTagihan}
              tagihan={item}
              disorot={Boolean(tagihanIdParam && tagihanIdParam === item.idTagihan)}
              sedangMemproses={tagihanDiprosesId === item.idTagihan}
              onBayar={(target) => {
                void handleBayarDenda(target);
              }}
            />
          ))}
        </View>
      )}

      {pembayaranList.length > 0 ? (
        <View style={styles.historySection}>
          <Text style={styles.sectionTitle}>Riwayat Percobaan Pembayaran</Text>
          <View style={styles.historyCard}>
            {pembayaranList.map((tx, idx) => (
              <View
                key={tx.orderId}
                style={[
                  styles.historyRow,
                  idx > 0 && styles.historyRowBorder,
                ]}
              >
                <View style={styles.historyLeft}>
                  <Text style={styles.historyOrderId} numberOfLines={1}>
                    {tx.orderId}
                  </Text>
                  <Text style={styles.historyMeta}>
                    {tx.judulSesi || 'Denda keterlambatan'}
                    {tx.paymentType ? ` · ${tx.paymentType}` : ''}
                  </Text>
                  <Text style={styles.historyDate}>
                    {formatTanggalJamWib(tx.diperbaruiPada ?? tx.dibuatPada)}
                  </Text>
                </View>
                <View style={styles.historyRight}>
                  <Text style={styles.historyAmount}>
                    {formatRupiah(tx.nominal)}
                  </Text>
                  <StatusBadge status={tx.status} />
                </View>
              </View>
            ))}
          </View>
        </View>
      ) : null}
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
    gap: 16,
  },
  heroCard: {
    borderRadius: Radii.xl,
    padding: Spacing.four,
    gap: 8,
    ...Shadows.card,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  heroIconWrap: {
    width: 38,
    height: 38,
    borderRadius: 12,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  heroEyebrow: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: 'rgba(255,255,255,0.88)',
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.pill,
  },
  heroLabel: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13,
    color: 'rgba(255,255,255,0.86)',
    marginTop: 4,
  },
  heroAmount: {
    fontFamily: Fonts.sansBold,
    fontSize: 28,
    lineHeight: 34,
    color: '#FFFFFF',
  },
  heroStatsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    marginTop: 4,
  },
  heroStatPill: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.pill,
  },
  heroStatText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: '#FFFFFF',
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 10,
    backgroundColor: Colors.light.primarySoft,
    borderRadius: Radii.md,
    padding: 12,
  },
  infoBannerText: {
    flex: 1,
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.light.primary,
  },
  errorBanner: {
    backgroundColor: Colors.light.dangerSoft,
    borderRadius: Radii.md,
    padding: 12,
  },
  errorBannerText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.danger,
  },
  filterRow: {
    flexDirection: 'row',
    gap: 8,
  },
  filterPill: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.backgroundElement,
    borderWidth: 1,
    borderColor: Colors.light.border,
  },
  filterPillActive: {
    backgroundColor: Colors.light.primary,
    borderColor: Colors.light.primary,
  },
  filterPillText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  filterPillTextActive: {
    color: '#FFFFFF',
  },
  loadingWrap: {
    paddingVertical: 40,
    alignItems: 'center',
    gap: 12,
  },
  loadingText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13.5,
    color: Colors.light.textSecondary,
  },
  listStack: {
    gap: 12,
  },
  historySection: {
    gap: 10,
    marginTop: 6,
  },
  sectionTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 16,
    color: Colors.light.text,
  },
  historyCard: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.xl,
    borderWidth: 1,
    borderColor: Colors.light.border,
    paddingHorizontal: Spacing.four,
    ...Shadows.card,
  },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    gap: 12,
  },
  historyRowBorder: {
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
  },
  historyLeft: {
    flex: 1,
    gap: 2,
  },
  historyOrderId: {
    fontFamily: Fonts.mono,
    fontSize: 11.5,
    color: Colors.light.text,
  },
  historyMeta: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  historyDate: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  historyRight: {
    alignItems: 'flex-end',
    gap: 5,
  },
  historyAmount: {
    fontFamily: Fonts.sansBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
});
