import { StyleSheet, Text, View } from 'react-native';

import { StatusBadge } from '@/components/ui/status-badge';
import { Colors, Fonts, Radii, Shadows, Spacing } from '@/constants/theme';
import type { PembayaranDenda, TagihanDenda } from '@/types';
import { formatRupiah, formatTanggalJamWib } from '@/utils/periode-waktu';

interface KeuanganItemCardProps {
  tagihan: TagihanDenda;
  pembayaran?: PembayaranDenda;
}

export function KeuanganItemCard({
  tagihan,
  pembayaran,
}: KeuanganItemCardProps) {
  return (
    <View style={styles.card}>
      <View style={styles.topRow}>
        <View style={styles.identity}>
          <Text style={styles.studentName} numberOfLines={1}>
            {tagihan.namaMahasiswa || tagihan.uid}
          </Text>
          <Text style={styles.studentSub} numberOfLines={1}>
            {tagihan.nim ? `NIM ${tagihan.nim} · ` : ''}
            {tagihan.namaKelas || tagihan.kelasId}
          </Text>
        </View>
        <StatusBadge status={tagihan.statusPembayaran} />
      </View>

      <View style={styles.middleRow}>
        <Text style={styles.sesiTitle} numberOfLines={1}>
          {tagihan.judulSesi || 'Sesi Praktikum'}
          {` · Terlambat ${tagihan.keterlambatanMenit} mnt`}
        </Text>
        <Text style={styles.nominal}>{formatRupiah(tagihan.nominal)}</Text>
      </View>

      <View style={styles.footerRow}>
        <Text style={styles.timestamp}>
          {formatTanggalJamWib(
            tagihan.lunasPada ?? tagihan.dibuatPada ?? tagihan.waktuHadir,
          )}
        </Text>
        {tagihan.latestOrderId ? (
          <Text style={styles.orderId} numberOfLines={1}>
            {pembayaran?.paymentType ? `${pembayaran.paymentType} · ` : ''}
            {tagihan.latestOrderId}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.xl,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: Spacing.four,
    gap: 8,
    ...Shadows.card,
  },
  topRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  identity: {
    flex: 1,
    gap: 2,
  },
  studentName: {
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    color: Colors.light.text,
  },
  studentSub: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  middleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
    paddingTop: 4,
  },
  sesiTitle: {
    flex: 1,
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  nominal: {
    fontFamily: Fonts.sansBold,
    fontSize: 16,
    color: Colors.light.text,
  },
  footerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
  },
  timestamp: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  orderId: {
    flexShrink: 1,
    fontFamily: Fonts.mono,
    fontSize: 11,
    color: Colors.light.textSecondary,
    textAlign: 'right',
  },
});
