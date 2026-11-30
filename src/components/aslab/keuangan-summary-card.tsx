import { StyleSheet, Text, View } from 'react-native';

import { BrandGradient } from '@/components/ui/brand-gradient';
import { IconWallet } from '@/components/ui/icons';
import { Colors, Fonts, Radii, Shadows, Spacing } from '@/constants/theme';
import type { RingkasanKeuangan } from '@/types';
import { formatRupiah } from '@/utils/periode-waktu';

interface KeuanganSummaryCardProps {
  labelPeriode: string;
  ringkasan: RingkasanKeuangan;
}

export function KeuanganSummaryCard({
  labelPeriode,
  ringkasan,
}: KeuanganSummaryCardProps) {
  return (
    <View style={styles.container}>
      <BrandGradient variant="indigo" style={styles.heroCard}>
        <View style={styles.heroHeader}>
          <View style={styles.heroIconWrap}>
            <IconWallet size={20} color="#FFFFFF" strokeWidth={2} />
          </View>
          <Text style={styles.periodeBadge} numberOfLines={1}>
            {labelPeriode}
          </Text>
        </View>
        <Text style={styles.heroTitle}>Total Tertagih</Text>
        <Text style={styles.heroNominal}>
          {formatRupiah(ringkasan.totalTertagih)}
        </Text>
        <Text style={styles.heroSubtitle}>
          {ringkasan.jumlahTertagih} tagihan diterbitkan pada periode ini
        </Text>
      </BrandGradient>

      <View style={styles.grid}>
        <View style={[styles.statTile, styles.tileSuccess]}>
          <Text style={styles.tileLabel}>Lunas</Text>
          <Text style={[styles.tileNominal, { color: Colors.light.success }]}>
            {formatRupiah(ringkasan.totalLunas)}
          </Text>
          <Text style={styles.tileCount}>{ringkasan.jumlahLunas} tagihan</Text>
        </View>

        <View style={[styles.statTile, styles.tileWarning]}>
          <Text style={styles.tileLabel}>Pending (Midtrans)</Text>
          <Text style={[styles.tileNominal, { color: Colors.light.warning }]}>
            {formatRupiah(ringkasan.totalPending)}
          </Text>
          <Text style={styles.tileCount}>{ringkasan.jumlahPending} tagihan</Text>
        </View>

        <View style={[styles.statTile, styles.tileNeutral]}>
          <Text style={styles.tileLabel}>Belum Dibayar</Text>
          <Text style={[styles.tileNominal, { color: Colors.light.text }]}>
            {formatRupiah(ringkasan.totalBelumDibayar)}
          </Text>
          <Text style={styles.tileCount}>
            {ringkasan.jumlahBelumDibayar} tagihan
          </Text>
        </View>

        <View style={[styles.statTile, styles.tileDanger]}>
          <Text style={styles.tileLabel}>Gagal / Kedaluwarsa</Text>
          <Text style={[styles.tileNominal, { color: Colors.light.danger }]}>
            {formatRupiah(ringkasan.totalGagal)}
          </Text>
          <Text style={styles.tileCount}>{ringkasan.jumlahGagal} tagihan</Text>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 12,
  },
  heroCard: {
    borderRadius: Radii.xl,
    padding: Spacing.four,
    gap: 6,
    ...Shadows.card,
  },
  heroHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
  },
  heroIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: 'rgba(255,255,255,0.18)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  periodeBadge: {
    flexShrink: 1,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: '#FFFFFF',
    backgroundColor: 'rgba(255,255,255,0.18)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: Radii.pill,
  },
  heroTitle: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13,
    color: 'rgba(255,255,255,0.86)',
    marginTop: 4,
  },
  heroNominal: {
    fontFamily: Fonts.sansBold,
    fontSize: 28,
    lineHeight: 34,
    color: '#FFFFFF',
  },
  heroSubtitle: {
    fontFamily: Fonts.sans,
    fontSize: 12.5,
    color: 'rgba(255,255,255,0.85)',
  },
  grid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  statTile: {
    width: '48.5%',
    flexGrow: 1,
    borderRadius: Radii.lg,
    borderWidth: 1,
    padding: 12,
    gap: 4,
    backgroundColor: Colors.light.card,
    ...Shadows.card,
  },
  tileSuccess: {
    borderColor: Colors.light.successSoft,
  },
  tileWarning: {
    borderColor: Colors.light.warningSoft,
  },
  tileNeutral: {
    borderColor: Colors.light.border,
  },
  tileDanger: {
    borderColor: Colors.light.dangerSoft,
  },
  tileLabel: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  tileNominal: {
    fontFamily: Fonts.sansBold,
    fontSize: 16,
    lineHeight: 22,
  },
  tileCount: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
});
