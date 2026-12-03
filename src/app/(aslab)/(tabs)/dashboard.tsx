import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  Animated,
  ScrollView,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';

import { KeuanganItemCard } from '@/components/aslab/keuangan-item-card';
import {
  BerandaMenuGrid,
  type BerandaMenuItem,
} from '@/components/shared/beranda-menu-grid';
import { AppCard } from '@/components/ui/app-card';
import { BrandGradient } from '@/components/ui/brand-gradient';
import { EmptyState } from '@/components/ui/empty-state';
import { ErrorState } from '@/components/ui/error-state';
import {
  IconCalendar,
  IconChevronRight,
  IconClock,
  IconFlask,
  IconMapPin,
  IconPlus,
  IconUser,
  IconUsers,
  IconWallet,
} from '@/components/ui/icons';
import { LoadingState } from '@/components/ui/loading-state';
import { EnterView } from '@/components/ui/motion';
import { StatusBadge } from '@/components/ui/status-badge';
import { Colors, Fonts, Radii, Shadows, Spacing } from '@/constants/theme';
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

type KunciBagianDashboard = 'laboratorium' | 'aktivitas' | 'keuangan';

function KartuDashboardAccordion({
  judul,
  expanded,
  onToggle,
  ringkasan,
  children,
}: {
  judul: string;
  expanded: boolean;
  onToggle: () => void;
  ringkasan?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <AppCard style={styles.dashboardAccordionCard}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={onToggle}
        style={styles.dashboardAccordionHeader}
      >
        <Text style={styles.dashboardAccordionTitle}>{judul}</Text>
        <View
          style={[
            styles.dashboardAccordionChevron,
            expanded && styles.dashboardAccordionChevronExpanded,
          ]}
        >
          <IconChevronRight size={18} color={Colors.light.textSecondary} />
        </View>
      </Pressable>

      {ringkasan ? (
        <View style={styles.dashboardAccordionSummary}>{ringkasan}</View>
      ) : null}

      {expanded ? (
        <View style={styles.dashboardAccordionContent}>{children}</View>
      ) : null}
    </AppCard>
  );
}

function ScrollAreaDashboard({
  children,
}: {
  children: React.ReactNode;
}) {
  const [posisiScroll] = useState(() => new Animated.Value(0));
  const [ukuran, setUkuran] = useState({ viewport: 0, content: 0 });

  const tinggiTrack = Math.max(0, ukuran.viewport - 8);
  const tinggiThumb = Math.min(
    tinggiTrack,
    Math.max(24, (tinggiTrack * ukuran.viewport) / Math.max(ukuran.content, 1)),
  );
  const jarakThumb = Math.max(0, tinggiTrack - tinggiThumb);
  const jarakScrollMaks = Math.max(0, ukuran.content - ukuran.viewport);
  const posisiThumb = posisiScroll.interpolate({
    inputRange: [0, Math.max(1, jarakScrollMaks)],
    outputRange: [0, jarakThumb],
    extrapolate: 'clamp',
  });
  const perluScroll = ukuran.content > ukuran.viewport + 1;

  return (
    <View style={styles.dashboardScrollViewport}>
      <Animated.ScrollView
        style={styles.dashboardScroll}
        contentContainerStyle={styles.dashboardScrollContent}
        nestedScrollEnabled
        showsVerticalScrollIndicator={false}
        scrollEventThrottle={16}
        onLayout={(event) =>
          setUkuran((sebelumnya) => ({
            ...sebelumnya,
            viewport: event.nativeEvent.layout.height,
          }))
        }
        onContentSizeChange={(_, content) =>
          setUkuran((sebelumnya) => ({ ...sebelumnya, content }))
        }
        onScroll={Animated.event(
          [{ nativeEvent: { contentOffset: { y: posisiScroll } } }],
          { useNativeDriver: true },
        )}
      >
        {children}
      </Animated.ScrollView>

      {perluScroll ? (
        <View pointerEvents="none" style={styles.dashboardScrollTrack}>
          <Animated.View
            style={[
              styles.dashboardScrollThumb,
              { height: tinggiThumb, transform: [{ translateY: posisiThumb }] },
            ]}
          />
        </View>
      ) : null}
    </View>
  );
}

function RingkasanKartu({
  label,
  nilai,
  icon,
}: {
  label: string;
  nilai: number;
  icon: React.ReactNode;
}) {
  return (
    <View style={styles.summaryMetric}>
      <View style={styles.summaryMetricTop}>
        <View style={styles.summaryIcon}>{icon}</View>
        <Text style={styles.summaryValue}>{nilai}</Text>
      </View>
      <Text style={styles.summaryLabel} numberOfLines={2}>
        {label}
      </Text>
    </View>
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
        <ScrollAreaDashboard>
          <View style={styles.activityList}>
            {daftar.map((aktivitas) => (
              <KartuAktivitas
                key={aktivitas.idSesi}
                aktivitas={aktivitas}
              />
            ))}
          </View>
        </ScrollAreaDashboard>
      ) : loading || error ? null : (
        <EmptyState
          judul={`Tidak ada ${judul.toLowerCase()}`}
          pesan="Belum ada sesi pada periode yang dipilih."
          compact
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
  const [bagianTerbuka, setBagianTerbuka] =
    useState<KunciBagianDashboard | null>(null);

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
      label: 'Import CSV',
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
      label: 'Kelola Kelas',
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
      label: 'Kelola Lab',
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
    {
      key: 'kelola-praktikan',
      label: 'Kelola Praktikan',
      bgTint: Colors.light.primarySoft,
      icon: <IconUser size={23} color={Colors.light.primary} strokeWidth={2} />,
      onPress: () =>
        router.push({
          pathname: '/(aslab)/kelola-anggota',
          params: { peran: 'PRAKTIKAN' },
        }),
    },
    {
      key: 'kelola-asisten',
      label: 'Kelola Asisten',
      bgTint: Colors.light.brandMidSoft,
      icon: <IconUsers size={23} color={Colors.light.brandMid} strokeWidth={2} />,
      onPress: () =>
        router.push({
          pathname: '/(aslab)/kelola-anggota',
          params: { peran: 'ASISTEN' },
        }),
    },
  ];

  const tagihanUnik = deduplikasiTagihanDashboard(keuangan.tagihanSemua);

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
      <BrandGradient
        variant="brand"
        style={[styles.hero, Shadows.primaryGlow]}
      >
        <Text style={styles.heroTitle}>Ringkasan operasional</Text>
        <Text style={styles.heroDescription}>
          Pantau laboratorium, praktikan, dan aktivitas praktikum.
        </Text>

        <View style={styles.summaryGrid}>
          {errorRingkasanPraktikan ? (
            <View style={styles.summaryState}>
              <ErrorState
                pesan={errorRingkasanPraktikan}
                onCobaLagi={
                  dashboard.status.laboratorium.error
                    ? dashboard.cobaLagiLaboratorium
                    : dashboard.cobaLagi
                }
                layarPenuh={false}
              />
            </View>
          ) : loadingRingkasanPraktikan ? (
            <View style={styles.summaryState}>
              <LoadingState
                pesan="Memuat ringkasan…"
                layarPenuh={false}
              />
            </View>
          ) : dashboard.ringkasanLaboratorium && dashboard.ringkasanPraktikan ? (
            <>
              <AppCard style={styles.summaryMetricCard}>
                <RingkasanKartu
                  label="Laboratorium"
                  nilai={dashboard.ringkasanLaboratorium.jumlahTotal}
                  icon={
                    <IconFlask
                      size={16}
                      color={Colors.light.primary}
                    />
                  }
                />
              </AppCard>

              <AppCard style={styles.summaryMetricCard}>
                <RingkasanKartu
                  label="Praktikan aktif"
                  nilai={dashboard.ringkasanPraktikan.jumlahUnik}
                  icon={
                    <IconUsers
                      size={16}
                      color={Colors.light.brandMid}
                    />
                  }
                />
              </AppCard>
            </>
          ) : null}
        </View>
      </BrandGradient>

      <EnterView delay={40}>
        <BerandaMenuGrid
          title="Pintasan"
          items={shortcutItems}
          columns={3}
        />
      </EnterView>

      <KartuDashboardAccordion
        judul="Status kegiatan laboratorium"
        expanded={bagianTerbuka === 'laboratorium'}
        onToggle={() =>
          setBagianTerbuka((bagian) =>
            bagian === 'laboratorium' ? null : 'laboratorium',
          )
        }
      >
        <ScrollAreaDashboard>
          <Text style={styles.periodLabel}>Periode: {labelPeriodeAktif}</Text>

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
        </ScrollAreaDashboard>
      </KartuDashboardAccordion>

      <KartuDashboardAccordion
        judul="Aktivitas sesi"
        expanded={bagianTerbuka === 'aktivitas'}
        onToggle={() =>
          setBagianTerbuka((bagian) =>
            bagian === 'aktivitas' ? null : 'aktivitas',
          )
        }
      >
        <Text style={styles.periodLabel}>Waktu ditampilkan dalam WIB</Text>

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
      </KartuDashboardAccordion>

      <KartuDashboardAccordion
        judul="Riwayat keuangan denda"
        expanded={bagianTerbuka === 'keuangan'}
        onToggle={() => {
          setBagianTerbuka((bagian) =>
            bagian === 'keuangan' ? null : 'keuangan',
          );
        }}
        ringkasan={
          <View style={styles.financeMetrics}>
            <View style={styles.financeMetric}>
              <Text style={styles.financeMetricLabel}>Total denda</Text>
              <Text style={styles.financeMetricValue} numberOfLines={1}>
                {keuangan.memuat || keuangan.galat
                  ? '—'
                  : formatRupiah(ringkasanKeuangan.totalTertagih)}
              </Text>
            </View>
            <View style={styles.financeMetric}>
              <Text style={styles.financeMetricLabel}>Total tagihan</Text>
              <Text style={styles.financeMetricValue} numberOfLines={1}>
                {keuangan.memuat || keuangan.galat
                  ? '—'
                  : ringkasanKeuangan.jumlahTertagih}
              </Text>
            </View>
            <View style={styles.financeMetric}>
              <Text style={styles.financeMetricLabel}>Total lunas</Text>
              <Text style={styles.financeMetricValue} numberOfLines={1}>
                {keuangan.memuat || keuangan.galat
                  ? '—'
                  : formatRupiah(ringkasanKeuangan.totalLunas)}
              </Text>
            </View>
          </View>
        }
      >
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
            pesan="Belum ada riwayat tagihan denda."
            icon={
              <IconWallet
                size={27}
                color={Colors.light.primary}
                strokeWidth={1.8}
              />
            }
          />
        ) : (
          <ScrollAreaDashboard>
            <View style={styles.activityList}>
              {tagihanUnik.map((tagihan) => (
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
          </ScrollAreaDashboard>
        )}
      </KartuDashboardAccordion>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.light.background,
  },
  content: {
    paddingHorizontal: Spacing.four,
    paddingTop: 0,
    paddingBottom: Spacing.four,
    gap: 18,
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    backgroundColor: Colors.light.background,
    padding: Spacing.four,
  },
  dashboardAccordionCard: {
    gap: 0,
    padding: 0,
    overflow: 'hidden',
  },
  dashboardAccordionHeader: {
    minHeight: 58,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
  },
  dashboardAccordionTitle: {
    flex: 1,
    fontFamily: Fonts.sansSemiBold,
    fontSize: 15,
    color: Colors.light.text,
  },
  dashboardAccordionChevron: {
    transform: [{ rotate: '0deg' }],
  },
  dashboardAccordionChevronExpanded: {
    transform: [{ rotate: '90deg' }],
  },
  dashboardAccordionSummary: {
    paddingHorizontal: 16,
    paddingBottom: 15,
  },
  dashboardAccordionContent: {
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 2,
    paddingBottom: 16,
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
  },
  dashboardScrollViewport: {
    maxHeight: 360,
    position: 'relative',
  },
  dashboardScroll: {
    maxHeight: 360,
  },
  dashboardScrollContent: {
    gap: 10,
    paddingRight: 12,
  },
  dashboardScrollTrack: {
    position: 'absolute',
    top: 4,
    right: 2,
    bottom: 4,
    width: 4,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.border,
  },
  dashboardScrollThumb: {
    width: 4,
    borderRadius: Radii.pill,
    backgroundColor: Colors.light.primary,
  },
  hero: {
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 16,
    borderRadius: Radii.xl,
  },
  heroTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 20,
    color: '#FFFFFF',
  },
  heroDescription: {
    marginTop: -8,
    fontFamily: Fonts.sans,
    fontSize: 12.5,
    lineHeight: 18,
    color: 'rgba(255,255,255,0.88)',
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
    gap: 10,
  },
  summaryMetricCard: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 12,
    paddingHorizontal: 8,
  },
  summaryMetric: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 5,
  },
  summaryMetricTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  summaryIcon: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    backgroundColor: Colors.light.backgroundElement,
  },
  summaryValue: {
    fontFamily: Fonts.sansBold,
    fontSize: 18,
    lineHeight: 22,
    color: Colors.light.text,
  },
  summaryLabel: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 10.5,
    lineHeight: 13,
    color: Colors.light.text,
    textAlign: 'center',
  },
  summaryState: {
    width: '100%',
    borderRadius: Radii.lg,
    backgroundColor: Colors.light.card,
    borderWidth: 1,
    borderColor: Colors.light.border,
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
  financeMetrics: {
    flexDirection: 'row',
    gap: 8,
  },
  financeMetric: {
    flex: 1,
    minWidth: 0,
    gap: 4,
    padding: 9,
    borderRadius: Radii.md,
    backgroundColor: Colors.light.backgroundElement,
  },
  financeMetricLabel: {
    fontFamily: Fonts.sans,
    fontSize: 10.5,
    lineHeight: 14,
    color: Colors.light.textSecondary,
  },
  financeMetricValue: {
    fontFamily: Fonts.sansBold,
    fontSize: 13,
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
