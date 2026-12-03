import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Svg, { Polyline } from 'react-native-svg';

import { IconCheck } from '@/components/ui/icons';
import { Colors, Fonts, Radii, Shadows } from '@/constants/theme';

export interface DropdownOption {
  value: string;
  label: string;
  subtitle?: string;
  badge?: React.ReactNode;
}

export interface DropdownSelectProps {
  label?: string;
  placeholder: string;
  sheetTitle?: string;
  options: DropdownOption[];
  selectedValue: string;
  onSelect: (value: string) => void;
  disabled?: boolean;
  compact?: boolean;
  emptyText?: string;
  maxMenuHeight?: number;
}

export function DropdownSelect({
  label,
  placeholder,
  options,
  selectedValue,
  onSelect,
  disabled = false,
  compact = false,
  emptyText = 'Tidak ada pilihan tersedia.',
  maxMenuHeight = 200,
}: DropdownSelectProps) {
  const [terbuka, setTerbuka] = useState(false);

  const opsiTerpilih = options.find((item) => item.value === selectedValue);

  return (
    <View style={styles.field}>
      {label ? <Text style={styles.label}>{label}</Text> : null}

      <Pressable
        onPress={() => {
          if (!disabled) setTerbuka((prev) => !prev);
        }}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityState={{ expanded: terbuka, disabled }}
        accessibilityLabel={label || placeholder}
        style={({ pressed }) => [
          styles.trigger,
          compact && styles.triggerCompact,
          terbuka && styles.triggerOpen,
          disabled && styles.triggerDisabled,
          pressed && !disabled && styles.triggerPressed,
        ]}
      >
        <View style={styles.triggerTextWrap}>
          <Text
            style={[
              styles.triggerValue,
              compact && styles.triggerValueCompact,
              !opsiTerpilih && styles.triggerPlaceholder,
            ]}
            numberOfLines={1}
          >
            {opsiTerpilih ? opsiTerpilih.label : placeholder}
          </Text>
          {opsiTerpilih?.subtitle ? (
            <Text style={styles.triggerSubtitle} numberOfLines={1}>
              {opsiTerpilih.subtitle}
            </Text>
          ) : null}
        </View>

        {opsiTerpilih?.badge ? (
          <View style={styles.triggerBadge}>{opsiTerpilih.badge}</View>
        ) : null}

        <View style={terbuka ? styles.chevronOpen : undefined}>
          <Svg width={18} height={18} viewBox="0 0 24 24" fill="none">
            <Polyline
              points="6 9 12 15 18 9"
              stroke={
                disabled
                  ? Colors.light.textSecondary
                  : terbuka
                    ? Colors.light.primary
                    : Colors.light.text
              }
              strokeWidth={2.2}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </Svg>
        </View>
      </Pressable>

      {terbuka ? (
        <View style={styles.menuContainer}>
          {options.length === 0 ? (
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>{emptyText}</Text>
            </View>
          ) : (
            <ScrollView
              nestedScrollEnabled
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator
              style={[styles.optionsScroll, { maxHeight: maxMenuHeight }]}
              contentContainerStyle={styles.optionsList}
            >
              {options.map((item) => {
                const aktif = item.value === selectedValue;
                return (
                  <Pressable
                    key={item.value}
                    onPress={() => {
                      onSelect(item.value);
                      setTerbuka(false);
                    }}
                    accessibilityRole="button"
                    accessibilityState={{ selected: aktif }}
                    style={({ pressed }) => [
                      styles.optionRow,
                      aktif && styles.optionRowAktif,
                      pressed && styles.optionRowPressed,
                    ]}
                  >
                    <View style={styles.optionTextWrap}>
                      <Text
                        style={[
                          styles.optionLabel,
                          aktif && styles.optionLabelAktif,
                        ]}
                        numberOfLines={2}
                      >
                        {item.label}
                      </Text>
                      {item.subtitle ? (
                        <Text style={styles.optionSubtitle} numberOfLines={1}>
                          {item.subtitle}
                        </Text>
                      ) : null}
                    </View>

                    {item.badge ? <View>{item.badge}</View> : null}

                    {aktif ? (
                      <View style={styles.checkCircle}>
                        <IconCheck size={13} color="#FFFFFF" strokeWidth={2.5} />
                      </View>
                    ) : null}
                  </Pressable>
                );
              })}
            </ScrollView>
          )}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    gap: 6,
  },
  label: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  trigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 48,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.backgroundElement,
  },
  triggerCompact: {
    minHeight: 34,
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  triggerOpen: {
    borderColor: Colors.light.primary,
    backgroundColor: Colors.light.card,
  },
  triggerDisabled: {
    opacity: 0.6,
  },
  triggerPressed: {
    opacity: 0.85,
  },
  triggerTextWrap: {
    flex: 1,
    gap: 2,
  },
  triggerValue: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 14,
    color: Colors.light.text,
  },
  triggerValueCompact: {
    fontSize: 12.5,
  },
  triggerPlaceholder: {
    color: Colors.light.textSecondary,
    fontFamily: Fonts.sans,
  },
  triggerSubtitle: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  triggerBadge: {
    flexShrink: 0,
  },
  chevronOpen: {
    transform: [{ rotate: '180deg' }],
  },
  menuContainer: {
    marginTop: 2,
    borderRadius: Radii.md,
    borderWidth: 1.5,
    borderColor: Colors.light.border,
    backgroundColor: Colors.light.card,
    overflow: 'hidden',
    ...Shadows.card,
  },
  emptyBox: {
    paddingVertical: 16,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  emptyText: {
    fontFamily: Fonts.sans,
    fontSize: 13,
    color: Colors.light.textSecondary,
    textAlign: 'center',
  },
  optionsScroll: {
    flexGrow: 0,
  },
  optionsList: {
    padding: 6,
    gap: 6,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderRadius: Radii.sm + 2,
    backgroundColor: Colors.light.backgroundElement,
  },
  optionRowAktif: {
    backgroundColor: Colors.light.primarySoft,
  },
  optionRowPressed: {
    opacity: 0.85,
  },
  optionTextWrap: {
    flex: 1,
    gap: 2,
  },
  optionLabel: {
    fontFamily: Fonts.sansSemiBold,
    fontSize: 13.5,
    color: Colors.light.text,
  },
  optionLabelAktif: {
    color: Colors.light.primary,
  },
  optionSubtitle: {
    fontFamily: Fonts.sans,
    fontSize: 11.5,
    color: Colors.light.textSecondary,
  },
  checkCircle: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: Colors.light.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
