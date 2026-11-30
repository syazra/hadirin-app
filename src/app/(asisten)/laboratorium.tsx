import {
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import {
  IconCrosshair,
  IconFlask,
  IconMapPin,
} from '@/components/ui/icons';
import { EnterView, LivePulseDot } from '@/components/ui/motion';
import { LoadingState } from '@/components/ui/loading-state';
import { getStaggerDelay } from '@/constants/motion';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import { useLaboratorium } from '@/hooks/use-laboratorium';

export default function LaboratoriumScreen() {
  const { daftarLaboratorium, loading, error, muatData } = useLaboratorium();
  const jumlahAktif = daftarLaboratorium.filter((item) => item.aktif).length;
  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <View style={styles.topBar}>
        <View style={styles.summaryPill}>
          <IconFlask size={15} color={Colors.light.brandMid} />
          <Text style={styles.summaryText}>{jumlahAktif} Lab Aktif</Text>
        </View>
      </View>

      {loading ? (
        <LoadingState pesan="Memuat daftar laboratorium..." />
      ) : error ? (
        <ErrorState
          judul="Gagal memuat laboratorium"
          pesan={error}
          onCobaLagi={() => void muatData()}
        />
      ) : daftarLaboratorium.length === 0 ? (
        <View style={styles.emptyWrap}>
          <EmptyState
            judul="Belum ada laboratorium"
            pesan="Belum ada informasi laboratorium yang tersedia."
            icon={<IconFlask size={26} color={Colors.light.brandMid} />}
          />
        </View>
      ) : (
        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.listContent}
          showsVerticalScrollIndicator={false}
        >
          {daftarLaboratorium.map((lab, index) => (
            <EnterView
              key={lab.idLab}
              delay={getStaggerDelay(index)}
              animateLayout
            >
              <View style={styles.card}>
                <View style={styles.cardTop}>
                  <View style={styles.codeTile}>
                    <Text style={styles.codeText} numberOfLines={1}>
                      {lab.kodeLab}
                    </Text>
                  </View>
                  <View style={styles.titleWrap}>
                    <Text style={styles.labName} numberOfLines={2}>
                      {lab.nama}
                    </Text>
                  </View>
                  <View
                    style={[
                      styles.statusBadge,
                      lab.aktif ? styles.statusActive : styles.statusInactive,
                    ]}
                  >
                    {lab.aktif ? (
                      <LivePulseDot color={Colors.light.success} size={6} />
                    ) : (
                      <View
                        style={[
                          styles.statusDot,
                          { backgroundColor: Colors.light.warning },
                        ]}
                      />
                    )}
                    <Text
                      style={[
                        styles.statusText,
                        {
                          color: lab.aktif
                            ? Colors.light.success
                            : Colors.light.warning,
                        },
                      ]}
                    >
                      {lab.aktif ? 'Aktif' : 'Nonaktif'}
                    </Text>
                  </View>
                </View>
                <View style={styles.chipsRow}>
                  <View style={styles.infoChip}>
                    <IconMapPin size={13} color={Colors.light.teal} />
                    <Text style={styles.infoChipText} numberOfLines={1}>
                      {lab.lokasiGedung}
                    </Text>
                  </View>
                  <View style={styles.infoChip}>
                    <IconCrosshair size={13} color={Colors.light.warm} />
                    <Text style={styles.infoChipText}>
                      Radius {lab.radiusPresensi}m
                    </Text>
                  </View>
                </View>
                <View style={styles.coordPill}>
                  <Text style={styles.coordText}>
                    Koordinat: {lab.latitude.toFixed(6)}, {lab.longitude.toFixed(6)}
                  </Text>
                </View>
              </View>
            </EnterView>
          ))}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
  },
  summaryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: Colors.light.card,
    borderWidth: 1,
    borderColor: Colors.light.border,
    borderRadius: Radii.pill,
    paddingHorizontal: 13,
    paddingVertical: 8,
    ...Shadows.subtle,
  },
  summaryText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.text,
  },
  addButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    ...Shadows.primaryGlow,
  },
  addButtonText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: '#FFFFFF',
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
    gap: 14,
  },
  card: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.xl - 2,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 16,
    gap: 12,
    ...Shadows.card,
  },
  cardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  codeTile: {
    minWidth: 44,
    height: 44,
    paddingHorizontal: 10,
    borderRadius: 13,
    backgroundColor: Colors.light.brandMidSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  codeText: {
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    color: Colors.light.brandMid,
  },
  titleWrap: {
    flex: 1,
  },
  labName: {
    fontFamily: Fonts.sansBold,
    fontSize: 16,
    lineHeight: 21,
    color: Colors.light.text,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.pill,
  },
  statusActive: {
    backgroundColor: Colors.light.successSoft,
  },
  statusInactive: {
    backgroundColor: Colors.light.warningSoft,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  infoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.light.backgroundElement,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: Radii.pill,
    maxWidth: '100%',
  },
  infoChipText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    color: Colors.light.textSecondary,
    flexShrink: 1,
  },
  coordPill: {
    alignSelf: 'flex-start',
    backgroundColor: Colors.light.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: Radii.sm,
  },
  coordText: {
    fontFamily: Fonts.mono,
    fontSize: 11.5,
    color: Colors.light.primary,
  },
  cardFooter: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    gap: 8,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
  },
  editPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.backgroundElement,
  },
  editText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.text,
  },
  deactivatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.warningSoft,
  },
  deactivateText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.warning,
  },
  activatePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.successSoft,
  },
  activateText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.success,
  },
  deletePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: Radii.sm,
    backgroundColor: Colors.light.dangerSoft,
  },
  deleteText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.danger,
  },
  sheetWrap: {
    gap: 14,
  },
  heading: {
    fontFamily: Fonts.sansBold,
    fontSize: 19,
    color: Colors.light.text,
  },
  sheetBody: {
    gap: 12,
    paddingBottom: 6,
  },
  field: {
    gap: 7,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13,
    color: Colors.light.text,
  },
  pickButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: Colors.light.primarySoft,
    padding: 12,
    borderRadius: Radii.md,
  },
  pickButtonText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.primary,
  },
  coordInputsRow: {
    flexDirection: 'row',
    gap: 10,
  },
  coordInputCol: {
    flex: 1,
  },
  switchRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 6,
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 7,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
    alignItems: 'center',
    justifyContent: 'center',
  },
  checkCircleActive: {
    backgroundColor: Colors.light.primary,
    borderColor: Colors.light.primary,
  },
  switchText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  sheetActions: {
    flexDirection: 'row',
    gap: 10,
  },
  actionFlex: {
    flex: 1,
  },
  primaryBtn: {
    minHeight: 50,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    ...Shadows.primaryGlow,
  },
  primaryText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 15,
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.85,
  },
  disabled: {
    opacity: 0.6,
  },
});
