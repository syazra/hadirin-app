import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { IconCheck, IconEdit, IconTrash } from '@/components/ui/icons';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';
import type {
    BarisBulkBase,
    InputBulkAsisten,
    InputBulkKelasLab,
    InputBulkPraktikan,
    JenisBulkInsert,
    StatusBarisBulk,
} from '@/types';
import { formatNamaPraktikum } from '@/utils/bulk-parser';

type AnyBarisBulk = BarisBulkBase<
  InputBulkKelasLab | InputBulkPraktikan | InputBulkAsisten
>;

interface BulkReviewListProps {
  jenis: JenisBulkInsert;
  daftarBaris: AnyBarisBulk[];
  onUbahStatus: (idBaris: string, statusBaru: StatusBarisBulk) => void;
  onEditBaris: (baris: AnyBarisBulk) => void;
  onTerimaSemuaValid: () => void;
}

function ringkasanUtamaBaris(
  jenis: JenisBulkInsert,
  baris: AnyBarisBulk,
): { judul: string; subjudul: string } {
  if (jenis === 'KELAS_LAB') {
    const d = baris.data as Partial<InputBulkKelasLab>;
    const judul =
      d.mataKuliah && d.kodeKelas && typeof d.tahun === 'number'
        ? formatNamaPraktikum(d.mataKuliah, d.kodeKelas, d.tahun)
        : d.namaPraktikum || '(Data kelas belum lengkap)';
    const subjudul = [
      d.kodeLab ? `Lab ${d.kodeLab}` : 'Lab belum diisi',
      typeof d.gracePeriodMenit === 'number'
        ? `Grace ${d.gracePeriodMenit} mnt`
        : null,
      typeof d.nominalDenda === 'number'
        ? `Denda Rp${d.nominalDenda.toLocaleString('id-ID')}`
        : null,
    ]
      .filter(Boolean)
      .join(' • ');

    return { judul, subjudul };
  }

  const d = baris.data as Partial<InputBulkPraktikan | InputBulkAsisten>;
  const judul = d.nama?.trim() || '(Nama belum diisi)';
  const subjudul = [
    d.nim ? `NIM ${d.nim}` : 'NIM kosong',
    d.email || 'Email kosong',
  ].join(' • ');

  return { judul, subjudul };
}

export function BulkReviewList({
  jenis,
  daftarBaris,
  onUbahStatus,
  onEditBaris,
  onTerimaSemuaValid,
}: BulkReviewListProps) {
  if (daftarBaris.length === 0) {
    return null;
  }

  const jumlahAccepted = daftarBaris.filter((b) => b.status === 'ACCEPTED').length;
  const jumlahValid = daftarBaris.filter((b) => b.lengkap).length;

  return (
    <View style={styles.container}>
      <View style={styles.summaryHeader}>
        <View>
          <Text style={styles.sectionTitle}>
            Review Data ({daftarBaris.length} Baris)
          </Text>
          <Text style={styles.sectionSub}>
            {jumlahAccepted} diterima • {jumlahValid} siap simpan
          </Text>
        </View>

        {jumlahValid > 0 ? (
          <Pressable
            onPress={onTerimaSemuaValid}
            style={({ pressed }) => [styles.acceptAllBtn, pressed && styles.pressed]}
          >
            <IconCheck size={13} color={Colors.light.primary} />
            <Text style={styles.acceptAllText}>Terima Semua Valid</Text>
          </Pressable>
        ) : null}
      </View>

      <ScrollView
        style={styles.scrollArea}
        contentContainerStyle={styles.scrollContent}
        nestedScrollEnabled
        showsVerticalScrollIndicator
      >
        {daftarBaris.map((baris) => {
          const { judul, subjudul } = ringkasanUtamaBaris(jenis, baris);
          const isAccepted = baris.status === 'ACCEPTED';
          const isDenied = baris.status === 'DENIED';

          return (
            <View
              key={baris.idBaris}
              style={[
                styles.rowCard,
                isAccepted && styles.rowAccepted,
                isDenied && styles.rowDenied,
              ]}
            >
              <View style={styles.rowTop}>
                <View style={styles.rowBadge}>
                  <Text style={styles.rowBadgeText}>#{baris.nomorBaris}</Text>
                </View>

                <View style={styles.rowInfo}>
                  <Text style={styles.rowTitle} numberOfLines={2}>
                    {judul}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={2}>
                    {subjudul}
                  </Text>
                </View>

                <View
                  style={[
                    styles.statusPill,
                    isAccepted
                      ? styles.pillAccepted
                      : isDenied
                        ? styles.pillDenied
                        : styles.pillPending,
                  ]}
                >
                  <Text
                    style={[
                      styles.statusPillText,
                      {
                        color: isAccepted
                          ? Colors.light.success
                          : isDenied
                            ? Colors.light.danger
                            : Colors.light.warning,
                      },
                    ]}
                  >
                    {baris.status}
                  </Text>
                </View>
              </View>

              {baris.pesanError.length > 0 ? (
                <View style={styles.errorBox}>
                  {baris.pesanError.map((err, idx) => (
                    <Text key={`${baris.idBaris}-err-${idx}`} style={styles.errorText}>
                      • {err}
                    </Text>
                  ))}
                </View>
              ) : null}

              <View style={styles.actionRow}>
                <Pressable
                  onPress={() => onEditBaris(baris)}
                  style={({ pressed }) => [styles.actionBtn, styles.editBtn, pressed && styles.pressed]}
                >
                  <IconEdit size={13} color={Colors.light.text} />
                  <Text style={styles.editBtnText}>Lengkapi / Ubah</Text>
                </Pressable>

                <Pressable
                  disabled={!baris.lengkap}
                  onPress={() => onUbahStatus(baris.idBaris, 'ACCEPTED')}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    styles.acceptBtn,
                    !baris.lengkap && styles.disabledBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <IconCheck size={13} color={Colors.light.success} />
                  <Text style={styles.acceptBtnText}>Accept</Text>
                </Pressable>

                <Pressable
                  onPress={() => onUbahStatus(baris.idBaris, 'DENIED')}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    styles.denyBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <IconTrash size={13} color={Colors.light.danger} />
                  <Text style={styles.denyBtnText}>Deny</Text>
                </Pressable>
              </View>
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    gap: 10,
  },
  summaryHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  sectionTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 15,
    color: Colors.light.text,
  },
  sectionSub: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  acceptAllBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: Colors.light.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: Radii.pill,
  },
  acceptAllText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 12,
    color: Colors.light.primary,
  },
  scrollArea: {
    maxHeight: 380,
  },
  scrollContent: {
    gap: 10,
    paddingBottom: 6,
  },
  rowCard: {
    backgroundColor: Colors.light.card,
    borderRadius: Radii.lg,
    borderWidth: 1,
    borderColor: Colors.light.border,
    padding: 12,
    gap: 10,
    ...Shadows.subtle,
  },
  rowAccepted: {
    borderColor: Colors.light.success,
  },
  rowDenied: {
    opacity: 0.65,
    borderColor: Colors.light.danger,
  },
  rowTop: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  rowBadge: {
    backgroundColor: Colors.light.backgroundElement,
    borderRadius: Radii.sm,
    paddingHorizontal: 7,
    paddingVertical: 4,
  },
  rowBadgeText: {
    fontFamily: Fonts.mono,
    fontSize: 11,
    color: Colors.light.textSecondary,
  },
  rowInfo: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontFamily: Fonts.sansBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  rowSub: {
    fontFamily: Fonts.sans,
    fontSize: 12,
    color: Colors.light.textSecondary,
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: Radii.pill,
  },
  pillAccepted: {
    backgroundColor: Colors.light.successSoft,
  },
  pillDenied: {
    backgroundColor: Colors.light.dangerSoft,
  },
  pillPending: {
    backgroundColor: Colors.light.warningSoft,
  },
  statusPillText: {
    fontFamily: Fonts.sansBold,
    fontSize: 10.5,
  },
  errorBox: {
    backgroundColor: Colors.light.dangerSoft,
    borderRadius: Radii.md,
    padding: 8,
    gap: 2,
  },
  errorText: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.danger,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: Colors.light.border,
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: Radii.sm,
  },
  editBtn: {
    flex: 1,
    backgroundColor: Colors.light.backgroundElement,
  },
  editBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: Colors.light.text,
  },
  acceptBtn: {
    backgroundColor: Colors.light.successSoft,
  },
  acceptBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: Colors.light.success,
  },
  denyBtn: {
    backgroundColor: Colors.light.dangerSoft,
  },
  denyBtnText: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 11.5,
    color: Colors.light.danger,
  },
  disabledBtn: {
    opacity: 0.4,
  },
  pressed: {
    opacity: 0.85,
  },
});