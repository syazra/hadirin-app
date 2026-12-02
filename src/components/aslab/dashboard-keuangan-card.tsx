import { StyleSheet, Text, View } from 'react-native';

import { BrandGradient } from '@/components/ui/brand-gradient';
import { IconChevronRight, IconWallet } from '@/components/ui/icons';
import { PressableScale } from '@/components/ui/motion';
import { Fonts, Radii, Shadows, Spacing } from '@/constants/theme';
import type { RingkasanKeuangan } from '@/types';
import { formatRupiah } from '@/utils/periode-waktu';

interface DashboardKeuanganCardProps {
  labelPeriode: string;
  ringkasan: RingkasanKeuangan;
  loading?: boolean;
  error?: string | null;
  onPress: () => void;
}

export function DashboardKeuanganCard({
  labelPeriode,
  ringkasan,
  loading = false,
  error = null,
  onPress,
}: DashboardKeuanganCardProps) {
  return (
    <PressableScale
      scaleTo={0.98}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel="Buka laporan keuangan"
      style={styles.pressable}
    >
      <BrandGradient variant="indigo" style={styles.card}>
        <View style={styles.header}>
          <View style={styles.titleRow}>
            <View style={styles.iconWrap}>
              <IconWallet size={18} color="#FFFFFF" strokeWidth={2} />
            </View>
            <Text style={styles.title}>Keuangan Denda</Text>
          </View>
          <Text style={styles.periodeBadge} numberOfLines={1}>
            {labelPeriode}
          </Text>
        </View>

        {loading ? (
          <View style={styles.stateWrap}>
            <Text style={styles.stateText}>Memuat ringkasan keuangan…</Text>
          </View>
        ) : error ? (
          <View style={styles.stateWrap}>
            <Text style={styles.stateText} numberOfLines={2}>
              {error}
            </Text>
          </View>
        ) : (
          <>
            <View style={styles.metricWrap}>
              <Text style={styles.metricLabel}>
                Total tertagih · {ringkasan.jumlahTertagih} tagihan
              </Text>
              <Text style={styles.metricValue}>
                {formatRupiah(ringkasan.totalTertagih)}
              </Text>
            </View>

            <View style={styles.statRow}>
              <View style={styles.statChip}>
                <Text style={styles.statLabel}>Lunas ({ringkasan.jumlahLunas})</Text>
                <Text style={styles.statValue} numberOfLines={1}>
                  {formatRupiah(ringkasan.totalLunas)}
                </Text>
              </View>
              <View style={styles.statChip}>
                <Text style={styles.statLabel}>Pending ({ringkasan.jumlahPending})</Text>
                <Text style={styles.statValue} numberOfLines={1}>
                  {formatRupiah(ringkasan.totalPending)}
                </Text>
              </View>
              <View style={styles.statChip}>
                <Text style={styles.statLabel}>
                  Belum bayar ({ringkasan.jumlahBelumDibayar})
                </Text>
                <Text style={styles.statValue} numberOfLines={1}>
                  {formatRupiah(ringkasan.totalBelumDibayar)}
                </Text>
              </View>
            </View>
          </>
        )}

        <View style={styles.footer}>
          <Text style={styles.footerText}>
            {error ? 'Buka Keuangan' : 'Kelola & lihat detail keuangan'}
          </Text>
          <IconChevronRight size={17} color="#FFFFFF" strokeWidth={2.2} />
        </View>
      </BrandGradient>
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  pressable: {
    borderRadius: Radii.xl,
  },
  card: {
    borderRadius: Radii.xl,
    padding: Spacing.four,
    gap: 12,
    ...Shadows.card,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flexShrink: 1,
  },
  iconWrap: {
    width: 34,
    height: 34,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  title: {
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  periodeBadge: {
    flexShrink: 1,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11,
    color: '#FFFFFF',
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.pill,
  },
  stateWrap: {
    paddingVertical: 6,
  },
  stateText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13,
    lineHeight: 18,
    color: 'rgba(255,255,255,0.9)',
  },
  metricWrap: {
    gap: 2,
  },
  metricLabel: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    color: 'rgba(255,255,255,0.84)',
  },
  metricValue: {
    fontFamily: Fonts.sansBold,
    fontSize: 26,
    lineHeight: 32,
    color: '#FFFFFF',
  },
  statRow: {
    flexDirection: 'row',
    gap: 8,
  },
  statChip: {
    flex: 1,
    borderRadius: Radii.md,
    backgroundColor: 'rgba(255,255,255,0.14)',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  statLabel: {
    fontFamily: Fonts.sansMedium,
    fontSize: 10.5,
    color: 'rgba(255,255,255,0.82)',
  },
  statValue: {
    fontFamily: Fonts.sansBold,
    fontSize: 12,
    color: '#FFFFFF',
  },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.18)',
    paddingTop: 10,
  },
  footerText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: '#FFFFFF',
  },
});
