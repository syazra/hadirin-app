import { StyleSheet, Text, View } from 'react-native';

import { AppButton } from '@/components/ui/app-button';
import { IconClock } from '@/components/ui/icons';
import { StatusBadge } from '@/components/ui/status-badge';
import { Colors, Fonts, Radii, Shadows, Spacing } from '@/constants/theme';
import type { TagihanDenda } from '@/types';
import { formatRupiah, formatTanggalJamWib } from '@/utils/periode-waktu';

interface TagihanDendaCardProps {
  tagihan: TagihanDenda;
  disorot?: boolean;
  sedangMemproses?: boolean;
  onBayar: (tagihan: TagihanDenda) => void;
}

function labelTombolBayar(status: TagihanDenda['statusPembayaran']): string {
  switch (status) {
    case 'PENDING':
      return 'Lanjutkan Pembayaran';
    case 'FAILED':
      return 'Coba Bayar Lagi';
    default:
      return 'Bayar Denda';
  }
}

export function TagihanDendaCard({
  tagihan,
  disorot = false,
  sedangMemproses = false,
  onBayar,
}: TagihanDendaCardProps) {
  const bisaDibayar = tagihan.statusPembayaran !== 'PAID';

  return (
    <View style={[styles.card, disorot && styles.cardHighlighted]}>
      <View style={styles.headerRow}>
        <View style={styles.titleBlock}>
          <Text style={styles.kelasLabel} numberOfLines={1}>
            {tagihan.namaKelas || 'Praktikum'}
            {tagihan.kodeKelas ? ` · ${tagihan.kodeKelas}` : ''}
          </Text>
          <Text style={styles.sesiTitle} numberOfLines={2}>
            {tagihan.judulSesi || 'Sesi Praktikum'}
          </Text>
        </View>
        <StatusBadge status={tagihan.statusPembayaran} />
      </View>

      <View style={styles.nominalRow}>
        <View>
          <Text style={styles.nominalCaption}>Nominal Denda</Text>
          <Text style={styles.nominalValue}>{formatRupiah(tagihan.nominal)}</Text>
        </View>
        <View style={styles.lateChip}>
          <IconClock size={14} color={Colors.light.warning} strokeWidth={2} />
          <Text style={styles.lateChipText}>
            Terlambat {tagihan.keterlambatanMenit} menit
          </Text>
        </View>
      </View>

      <View style={styles.metaList}>
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Waktu hadir</Text>
          <Text style={styles.metaValue}>
            {formatTanggalJamWib(tagihan.waktuHadir)}
          </Text>
        </View>
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Batas tepat waktu</Text>
          <Text style={styles.metaValue}>
            {formatTanggalJamWib(tagihan.batasWaktuHadir)}
            {` (+${tagihan.gracePeriodMenit} mnt)`}
          </Text>
        </View>
        {tagihan.latestOrderId ? (
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Order ID</Text>
            <Text style={styles.metaMono} numberOfLines={1}>
              {tagihan.latestOrderId}
            </Text>
          </View>
        ) : null}
        {tagihan.statusPembayaran === 'PAID' && tagihan.lunasPada ? (
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Lunas pada</Text>
            <Text style={styles.metaPaid}>
              {formatTanggalJamWib(tagihan.lunasPada)}
            </Text>
          </View>
        ) : null}
      </View>

      {bisaDibayar ? (
        <View style={styles.actionWrap}>
          <AppButton
            title={
              sedangMemproses
                ? 'Menghubungkan Midtrans...'
                : labelTombolBayar(tagihan.statusPembayaran)
            }
            loading={sedangMemproses}
            fullWidth
            variant={tagihan.statusPembayaran === 'PENDING' ? 'secondary' : 'primary'}
            onPress={() => onBayar(tagihan)}
          />
        </View>
      ) : null}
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
    gap: 12,
    ...Shadows.card,
  },
  cardHighlighted: {
    borderColor: Colors.light.primary,
    borderWidth: 1.5,
    backgroundColor: Colors.light.backgroundElement,
  },
  headerRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  titleBlock: {
    flex: 1,
    gap: 3,
  },
  kelasLabel: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.primary,
  },
  sesiTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 16,
    lineHeight: 22,
    color: Colors.light.text,
  },
  nominalRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.backgroundElement,
    gap: 10,
  },
  nominalCaption: {
    fontFamily: Fonts.sansMedium,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  nominalValue: {
    fontFamily: Fonts.sansBold,
    fontSize: 20,
    color: Colors.light.text,
  },
  lateChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.warningSoft,
  },
  lateChipText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: Colors.light.warning,
  },
  metaList: {
    gap: 5,
  },
  metaRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 12,
  },
  metaLabel: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  metaValue: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.text,
    textAlign: 'right',
    flexShrink: 1,
  },
  metaMono: {
    fontFamily: Fonts.mono,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
    flexShrink: 1,
    textAlign: 'right',
  },
  metaPaid: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.success,
    textAlign: 'right',
    flexShrink: 1,
  },
  actionWrap: {
    marginTop: 2,
  },
});
