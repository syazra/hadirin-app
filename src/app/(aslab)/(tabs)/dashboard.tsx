import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ScrollView, Pressable, StyleSheet, Text, View } from 'react-native';

import { DashboardKeuanganCard } from '@/components/aslab/dashboard-keuangan-card';
import { KeuanganItemCard } from '@/components/aslab/keuangan-item-card';
import {
  BerandaMenuGrid,
  type BerandaMenuItem,
} from '@/components/shared/beranda-menu-grid';
import { AppCard } from '@/components/ui/app-card';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import {
  IconCalendar,
  IconClock,
  IconFlask,
  IconMapPin,
  IconPlus,
  IconUsers,
  IconWallet,
} from '@/components/ui/icons';
import { LoadingState } from '@/components/ui/loading-state';
import { EnterView } from '@/components/ui/motion';
import { StatusBadge } from '@/components/ui/status-badge';
import { Colors, Fonts, Radii, Spacing } from '@/constants/theme';
import { useAslabDashboard } from '@/hooks/use-aslab-dashboard';
import { useAuth } from '@/hooks/use-auth';
import { useKeuanganAslab } from '@/hooks/use-keuangan-aslab';
import {
  deduplikasiTagihanDashboard,
  type AktivitasSesiDashboard,
  type KegiatanLaboratoriumDashboard,
} from '@/services/aslab-dashboard-service';
import type { FilterPeriodeDashboard } from '@/types';
import {
  formatRupiah,
  formatTanggalJamWib,
  hitungRingkasanKeuangan,
} from '@/utils/periode-waktu';

const PERIODE_OPTIONS: readonly {
  key: FilterPeriodeDashboard;
  label: string;
}[] = [
  { key: 'HARI', label: 'Hari ini' },
  { key: 'MINGGU', label: 'Minggu ini' },
  { key: 'BULAN', label: 'Bulan ini' },
];

function RingkasanKartu({
  label,
  nilai,
  keterangan,
  icon,
}: {
  label: string;
  nilai: number;
  keterangan: string;
  icon: React.ReactNode;
}) {
  return (
    <AppCard style={styles.summaryCard}>
      <View style={styles.summaryIcon}>{icon}</View>
      <Text style={styles.summaryValue}>{nilai}</Text>
      <Text style={styles.summaryLabel}>{label}</Text>
      <Text style={styles.summaryHint}>{keterangan}</Text>
    </AppCard>
  );
}

function KartuAktivitas({
  aktivitas,
}: {
  aktivitas: AktivitasSesiDashboard;
}) {
  const waktuSelesai =
    aktivitas.waktuSelesai ?? aktivitas.waktuSelesaiEfektif;

  return (
    <AppCard style={styles.activityCard}>
      <View style={styles.activityHeading}>
        <View style={styles.activityTitleWrap}>
          <Text style={styles.activityClass} numberOfLines={1}>
            {aktivitas.namaPraktikum?.trim() || 'Kelas praktikum'}
          </Text>
          <Text style={styles.activityTitle} numberOfLines={2}>
            {aktivitas.judul.trim() || 'Sesi praktikum'}
          </Text>
        </View>
        <StatusBadge status={aktivitas.statusSesi} />
      </View>

      <View style={styles.activityMeta}>
        <IconMapPin size={15} color={Colors.light.teal} />
        <Text style={styles.activityMetaText} numberOfLines={2}>
          {aktivitas.lokasi?.trim() || 'Lokasi belum ditentukan'}
        </Text>
      </View>

      <View style={styles.activityMeta}>
        <IconClock size={15} color={Colors.light.textSecondary} />
        <Text style={styles.activityMetaText}>
          {formatTanggalJamWib(aktivitas.waktuMulai)} –{' '}
          {formatTanggalJamWib(waktuSelesai)}
        </Text>
      </View>

      {aktivitas.waktuSelesaiEstimasi || aktivitas.sesiBelumDitutup ? (
        <View style={styles.activityNotices}>
          {aktivitas.waktuSelesaiEstimasi ? (
            <Text style={styles.noticeText}>
              Waktu selesai merupakan estimasi 2 jam.
            </Text>
          ) : null}

          {aktivitas.sesiBelumDitutup ? (
            <Text style={styles.warningText}>
              Waktu sesi terlewati, tetapi status sesi masih dibuka.
            </Text>
          ) : null}
        </View>
      ) : null}
    </AppCard>
  );
}

function BagianAktivitas({
  judul,
  daftar,
  loading,
  error,
}: {
  judul: string;
  daftar: AktivitasSesiDashboard[];
  loading: boolean;
  error: string | null;
}) {
  return (
    <View style={styles.activitySection}>
      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>{judul}</Text>

        {!loading && !error ? (
          <Text style={styles.sectionCount}>{daftar.length}</Text>
        ) : null}
      </View>

      {daftar.length > 0 ? (
        <View style={styles.activityList}>
          {daftar.map((aktivitas) => (
            <KartuAktivitas
              key={aktivitas.idSesi}
              aktivitas={aktivitas}
            />
          ))}
        </View>
      ) : loading || error ? null : (
        <EmptyState
          judul={`Tidak ada ${judul.toLowerCase()}`}
          pesan="Belum ada sesi pada periode yang dipilih."
          icon={
            <IconCalendar
              size={27}
              color={Colors.light.warm}
              strokeWidth={1.8}
            />
          }
        />
      )}
    </View>
  );
}

function KartuKegiatanLaboratorium({
  kegiatan,
}: {
  kegiatan: KegiatanLaboratoriumDashboard;
}) {
  const { laboratorium, status, aktivitas } = kegiatan;

  const labelLab =
    laboratorium.namaLab?.trim() ||
    laboratorium.nama ||
    laboratorium.kodeLab;

  const waktuSelesai =
    aktivitas?.waktuSelesai ?? aktivitas?.waktuSelesaiEfektif;

  return (
    <AppCard style={styles.labActivityCard}>
      <View style={styles.activityHeading}>
        <View style={styles.activityTitleWrap}>
          <Text style={styles.activityClass} numberOfLines={1}>
            {laboratorium.kodeLab}
          </Text>

          <Text style={styles.activityTitle} numberOfLines={1}>
            {labelLab}
          </Text>
        </View>

        <View style={styles.labStatusPill}>
          <Text style={styles.labStatusText}>{status}</Text>
        </View>
      </View>

      <View style={styles.activityMeta}>
        <IconMapPin size={15} color={Colors.light.teal} />
        <Text style={styles.activityMetaText} numberOfLines={2}>
          {laboratorium.lokasiGedung?.trim() ||
            'Lokasi belum ditentukan'}
        </Text>
      </View>

      {aktivitas ? (
        <View style={styles.labSchedule}>
          <Text style={styles.labScheduleTitle} numberOfLines={2}>
            {aktivitas.namaPraktikum?.trim() || 'Kelas praktikum'} ·{' '}
            {aktivitas.judul.trim() || 'Sesi praktikum'}
          </Text>

          <Text style={styles.activityMetaText}>
            {formatTanggalJamWib(aktivitas.waktuMulai)} –{' '}
            {formatTanggalJamWib(waktuSelesai)}
          </Text>
        </View>
      ) : (
        <Text style={styles.noSchedule}>
          Tidak ada jadwal pada periode ini.
        </Text>
      )}
    </AppCard>
  );
}

export default function DashboardAslabScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { peran, pengguna } = useAuth();
  const dashboard = useAslabDashboard();

  const keuangan = useKeuanganAslab({
    peran: peran ?? pengguna?.peran,
    periode: dashboard.periode,
  });

  const jumlahTagihanBelumLunas =
    keuangan.ringkasan.jumlahBelumDibayar +
    keuangan.ringkasan.jumlahPending;

  const shortcutItems: BerandaMenuItem[] = [
    {
      key: 'import',
      label: 'Import',
      bgTint: Colors.light.primarySoft,
      icon: (
        <IconPlus
          size={23}
          color={Colors.light.primary}
          strokeWidth={2}
        />
      ),
      onPress: () => router.push('/(aslab)/bulk-insert'),
    },
    {
      key: 'keuangan',
      label: 'Keuangan',
      bgTint: Colors.light.successSoft,
      badge:
        jumlahTagihanBelumLunas > 0
          ? jumlahTagihanBelumLunas
          : undefined,
      icon: (
        <IconWallet
          size={23}
          color={Colors.light.success}
          strokeWidth={2}
        />
      ),
      onPress: () => router.push('/(aslab)/keuangan'),
    },
    {
      key: 'kelas',
      label: 'Kelas',
      bgTint: Colors.light.brandMidSoft,
      icon: (
        <IconUsers
          size={23}
          color={Colors.light.brandMid}
          strokeWidth={2}
        />
      ),
      onPress: () => router.navigate('/(aslab)/(tabs)/kelas'),
    },
    {
      key: 'lab',
      label: 'Lab',
      bgTint: Colors.light.tealSoft,
      icon: (
        <IconFlask
          size={23}
          color={Colors.light.teal}
          strokeWidth={1.9}
        />
      ),
      onPress: () => router.navigate('/(aslab)/(tabs)/laboratorium'),
    },
  ];

  const tagihanUnik = deduplikasiTagihanDashboard(
    keuangan.tagihanTersaring,
  );

  const ringkasanKeuangan = hitungRingkasanKeuangan(tagihanUnik);

  const labelPeriodeAktif =
    PERIODE_OPTIONS.find(
      (option) => option.key === dashboard.periode,
    )?.label ?? 'Periode ini';

  const errorRingkasanPraktikan =
    dashboard.status.laboratorium.error ??
    dashboard.status.kelas.error ??
    dashboard.status.keanggotaan.error;

  const loadingRingkasanPraktikan =
    dashboard.status.laboratorium.loading ||
    dashboard.status.kelas.loading ||
    dashboard.status.keanggotaan.loading;

  if (dashboard.status.otorisasiError) {
    return (
      <View
        style={[
          styles.centered,
          { paddingBottom: insets.bottom + Spacing.four },
        ]}
      >
        <ErrorState
          judul="Akses dashboard ditolak"
          pesan={dashboard.status.otorisasiError}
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
      <View style={styles.hero}>
        <View style={styles.heroIcon}>
          <IconFlask
            size={23}
            color={Colors.light.primary}
            strokeWidth={1.8}
          />
        </View>

        <View style={styles.heroText}>
          <Text style={styles.eyebrow}>
            OPERASIONAL LABORATORIUM
          </Text>

          <Text style={styles.heroTitle}>
            Ringkasan operasional
          </Text>

          <Text style={styles.heroDescription}>
            Pantau laboratorium, praktikan, dan aktivitas praktikum.
          </Text>
        </View>
      </View>

      <EnterView delay={40}>
        <BerandaMenuGrid
          title="Pintasan"
          items={shortcutItems}
          columns={4}
        />
      </EnterView>

      <EnterView delay={90}>
        <DashboardKeuanganCard
          labelPeriode={keuangan.rentangPeriode.label}
          ringkasan={keuangan.ringkasan}
          loading={keuangan.memuat}
          error={keuangan.galat}
          onPress={() => router.push('/(aslab)/keuangan')}
        />
      </EnterView>

      <View style={styles.sectionHeading}>
        <Text style={styles.sectionTitle}>Ringkasan</Text>
      </View>

      <View style={styles.summaryGrid}>
        {dashboard.status.laboratorium.loading ? (
          <View style={styles.summaryState}>
            <LoadingState
              pesan="Memuat laboratorium…"
              layarPenuh={false}
            />
          </View>
        ) : dashboard.status.laboratorium.error ? (
          <View style={styles.summaryState}>
            <ErrorState
              pesan={dashboard.status.laboratorium.error}
              onCobaLagi={dashboard.cobaLagiLaboratorium}
              layarPenuh={false}
            />
          </View>
        ) : dashboard.ringkasanLaboratorium ? (
          <>
            <RingkasanKartu
              label="Laboratorium"
              nilai={dashboard.ringkasanLaboratorium.jumlahTotal}
              keterangan="Seluruh laboratorium"
              icon={
                <IconFlask
                  size={19}
                  color={Colors.light.primary}
                />
              }
            />

            <RingkasanKartu
              label="Laboratorium aktif"
              nilai={dashboard.ringkasanLaboratorium.jumlahAktif}
              keterangan="Siap untuk operasional"
              icon={
                <IconMapPin
                  size={19}
                  color={Colors.light.teal}
                />
              }
            />
          </>
        ) : null}

        {errorRingkasanPraktikan ? (
          <View style={styles.summaryState}>
            <ErrorState
              pesan={errorRingkasanPraktikan}
              onCobaLagi={dashboard.cobaLagi}
              layarPenuh={false}
            />
          </View>
        ) : loadingRingkasanPraktikan ? (
          <View style={styles.summaryState}>
            <LoadingState
              pesan="Memuat praktikan…"
              layarPenuh={false}
            />
          </View>
        ) : dashboard.ringkasanPraktikan ? (
          <RingkasanKartu
            label="Praktikan aktif"
            nilai={dashboard.ringkasanPraktikan.jumlahUnik}
            keterangan="UID unik di kelas operasional"
            icon={
              <IconUsers
                size={19}
                color={Colors.light.brandMid}
              />
            }
          />
        ) : null}
      </View>

      <View style={styles.activitySection}>
        <View style={styles.sectionHeading}>
          <View>
            <Text style={styles.sectionTitle}>
              Status kegiatan laboratorium
            </Text>

            <Text style={styles.periodLabel}>
              Periode: {labelPeriodeAktif}
            </Text>
          </View>

          {!dashboard.status.laboratorium.loading &&
          !dashboard.status.aktivitas.loading &&
          !dashboard.status.laboratorium.error &&
          !dashboard.status.aktivitas.error ? (
            <Text style={styles.sectionCount}>
              {dashboard.kegiatanLaboratorium.length}
            </Text>
          ) : null}
        </View>

        {dashboard.status.laboratorium.error ||
        dashboard.status.aktivitas.error ? (
          <ErrorState
            judul="Status kegiatan belum lengkap"
            pesan={
              dashboard.status.laboratorium.error ??
              dashboard.status.aktivitas.error ??
              ''
            }
            onCobaLagi={
              dashboard.status.laboratorium.error
                ? dashboard.cobaLagiLaboratorium
                : dashboard.cobaLagiSesi
            }
            layarPenuh={false}
          />
        ) : dashboard.status.laboratorium.loading ||
          dashboard.status.aktivitas.loading ? (
          <LoadingState
            pesan="Memuat status laboratorium…"
            layarPenuh={false}
          />
        ) : dashboard.kegiatanLaboratorium.length === 0 ? (
          <EmptyState
            judul="Belum ada laboratorium"
            pesan="Laboratorium akan muncul setelah datanya tersedia."
            icon={
              <IconFlask
                size={27}
                color={Colors.light.warm}
                strokeWidth={1.8}
              />
            }
          />
        ) : (
          <View style={styles.activityList}>
            {dashboard.kegiatanLaboratorium.map((kegiatan) => (
              <KartuKegiatanLaboratorium
                key={kegiatan.laboratorium.idLab}
                kegiatan={kegiatan}
              />
            ))}
          </View>
        )}
      </View>

      <View style={styles.activityHeader}>
        <View>
          <Text style={styles.sectionTitle}>Aktivitas sesi</Text>
          <Text style={styles.periodLabel}>
            Waktu ditampilkan dalam WIB
          </Text>
        </View>
      </View>

      <View style={styles.segmentedBar} accessibilityRole="tablist">
        {PERIODE_OPTIONS.map((option) => {
          const selected = dashboard.periode === option.key;

          return (
            <Pressable
              key={option.key}
              accessibilityRole="tab"
              accessibilityState={{ selected }}
              onPress={() => dashboard.ubahPeriode(option.key)}
              style={[
                styles.segmentButton,
                selected && styles.segmentButtonSelected,
              ]}
            >
              <Text
                style={[
                  styles.segmentLabel,
                  selected && styles.segmentLabelSelected,
                ]}
              >
                {option.label}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {dashboard.status.aktivitas.error ? (
        <ErrorState
          judul="Sebagian aktivitas tidak tersedia"
          pesan={dashboard.status.aktivitas.error}
          onCobaLagi={dashboard.cobaLagiSesi}
          layarPenuh={false}
        />
      ) : null}

      {dashboard.status.aktivitas.loading ? (
        <LoadingState
          pesan="Memuat aktivitas sesi…"
          layarPenuh={false}
        />
      ) : null}

      <View style={styles.activityGroups}>
        <BagianAktivitas
          judul="Sedang berlangsung"
          daftar={dashboard.aktivitasSaatIni}
          loading={dashboard.status.aktivitas.loading}
          error={dashboard.status.aktivitas.error}
        />

        <BagianAktivitas
          judul="Akan datang"
          daftar={dashboard.aktivitasAkanDatang}
          loading={dashboard.status.aktivitas.loading}
          error={dashboard.status.aktivitas.error}
        />

        <BagianAktivitas
          judul="Riwayat aktivitas"
          daftar={dashboard.riwayatAktivitas}
          loading={dashboard.status.aktivitas.loading}
          error={dashboard.status.aktivitas.error}
        />
      </View>

      <View style={styles.activitySection}>
        <View style={styles.sectionHeading}>
          <View>
            <Text style={styles.sectionTitle}>
              Riwayat keuangan denda
            </Text>

            <Text style={styles.periodLabel}>
              Periode {keuangan.rentangPeriode.label.toLowerCase()} ·{' '}
              {tagihanUnik.length} tagihan unik
            </Text>
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={() => router.push('/(aslab)/keuangan')}
            hitSlop={8}
          >
            <Text style={styles.seeAll}>Lihat semua</Text>
          </Pressable>
        </View>

        {keuangan.galat ? (
          <ErrorState
            judul="Data keuangan tidak tersedia"
            pesan={keuangan.galat}
            layarPenuh={false}
          />
        ) : keuangan.memuat ? (
          <LoadingState
            pesan="Memuat riwayat denda…"
            layarPenuh={false}
          />
        ) : tagihanUnik.length === 0 ? (
          <EmptyState
            judul="Belum ada riwayat denda"
            pesan="Tidak ada tagihan pada periode yang dipilih."
            icon={
              <IconWallet
                size={27}
                color={Colors.light.primary}
                strokeWidth={1.8}
              />
            }
          />
        ) : (
          <>
            <AppCard style={styles.financeSummary}>
              <View style={styles.activityMeta}>
                <IconWallet
                  size={17}
                  color={Colors.light.primary}
                />
                <Text style={styles.financeSummaryLabel}>
                  Total denda
                </Text>
              </View>

              <Text style={styles.financeSummaryValue}>
                {formatRupiah(ringkasanKeuangan.totalTertagih)}
              </Text>

              <Text style={styles.activityMetaText}>
                {ringkasanKeuangan.jumlahTertagih} tagihan ·{' '}
                {ringkasanKeuangan.jumlahLunas} lunas
              </Text>
            </AppCard>

            <View style={styles.activityList}>
              {tagihanUnik.slice(0, 3).map((tagihan) => (
                <KeuanganItemCard
                  key={tagihan.idTagihan}
                  tagihan={tagihan}
                  pembayaran={
                    tagihan.latestOrderId
                      ? keuangan.pembayaranByOrderId[
                          tagihan.latestOrderId
                        ]
                      : undefined
                  }
                />
              ))}
            </View>
          </>
        )}
      </View>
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
    gap: 18,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: Colors.light.background,
    padding: Spacing.four,
  },
  hero: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 18,
    borderRadius: Radii.xl,
    backgroundColor: Colors.light.primarySoft,
  },
  heroIcon: {
    width: 46,
    height: 46,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: Colors.light.card,
  },
  heroText: {
    flex: 1,
    gap: 3,
  },
  eyebrow: {
    fontFamily: Fonts.sansBold,
    fontSize: 9.5,
    letterSpacing: 1,
    color: Colors.light.primary,
  },
  heroTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 20,
    color: Colors.light.text,
  },
  heroDescription: {
    fontFamily: Fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: Colors.light.textSecondary,
  },
  sectionHeading: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 16,
    color: Colors.light.text,
  },
  summaryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 10,
  },
  summaryCard: {
    flexGrow: 1,
    flexBasis: '46%',
    minWidth: 145,
    gap: 5,
    padding: 13,
  },
  summaryIcon: {
    width: 34,
    height: 34,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: Colors.light.backgroundElement,
  },
  summaryValue: {
    marginTop: 3,
    fontFamily: Fonts.sansBold,
    fontSize: 24,
    lineHeight: 29,
    color: Colors.light.text,
  },
  summaryLabel: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.text,
  },
  summaryHint: {
    fontFamily: Fonts.sans,
    fontSize: 10.5,
    lineHeight: 15,
    color: Colors.light.textSecondary,
  },
  summaryState: {
    width: '100%',
    borderRadius: Radii.lg,
    backgroundColor: Colors.light.card,
    borderWidth: 1,
    borderColor: Colors.light.border,
  },
  activityHeader: {
    marginTop: 2,
  },
  periodLabel: {
    marginTop: 3,
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  segmentedBar: {
    flexDirection: 'row',
    padding: 4,
    gap: 4,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
  },
  segmentButton: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: Radii.md,
  },
  segmentButtonSelected: {
    backgroundColor: Colors.light.primary,
  },
  segmentLabel: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.textSecondary,
  },
  segmentLabelSelected: {
    color: '#FFFFFF',
  },
  activityGroups: {
    gap: 20,
  },
  activitySection: {
    gap: 10,
  },
  sectionCount: {
    minWidth: 26,
    overflow: 'hidden',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.backgroundElement,
    color: Colors.light.textSecondary,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11,
    textAlign: 'center',
  },
  activityList: {
    gap: 9,
  },
  activityCard: {
    gap: 10,
    padding: 14,
  },
  labActivityCard: {
    gap: 10,
    padding: 14,
  },
  labStatusPill: {
    maxWidth: '48%',
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  labStatusText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 10.5,
    color: Colors.light.primary,
    textAlign: 'center',
  },
  labSchedule: {
    gap: 3,
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
    paddingTop: 8,
  },
  labScheduleTitle: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    lineHeight: 17,
    color: Colors.light.text,
  },
  noSchedule: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  seeAll: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12.5,
    color: Colors.light.primary,
  },
  financeSummary: {
    gap: 5,
  },
  financeSummaryLabel: {
    fontFamily: Fonts.sansMedium,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  financeSummaryValue: {
    fontFamily: Fonts.sansBold,
    fontSize: 23,
    color: Colors.light.text,
  },
  activityHeading: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 10,
  },
  activityTitleWrap: {
    flex: 1,
    gap: 3,
  },
  activityClass: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: Colors.light.primary,
  },
  activityTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 14,
    lineHeight: 19,
    color: Colors.light.text,
  },
  activityMeta: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  activityMetaText: {
    flex: 1,
    fontFamily: Fonts.sans,
    fontSize: 12,
    lineHeight: 17,
    color: Colors.light.textSecondary,
  },
  activityNotices: {
    gap: 3,
    paddingTop: 2,
  },
  noticeText: {
    fontFamily: Fonts.sansMedium,
    fontSize: 11,
    color: Colors.light.textSecondary,
  },
  warningText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11,
    lineHeight: 16,
    color: Colors.light.warning,
  },
});