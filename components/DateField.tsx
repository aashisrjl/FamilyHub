import { createElement, useState } from 'react';
import { StyleSheet, View, Text, TouchableOpacity, Platform } from 'react-native';
import DateTimePicker, { DateTimePickerAndroid, type DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { Calendar, X } from 'lucide-react-native';
import { colors, typography, radius, spacing } from '@/lib/theme';

interface Props {
  value: Date | null;
  onChange: (d: Date | null) => void;
  /** 'date' for expenses, 'datetime' for task due dates */
  mode?: 'date' | 'datetime';
  placeholder?: string;
  minimumDate?: Date;
  maximumDate?: Date;
  clearable?: boolean;
}

const pad = (n: number) => String(n).padStart(2, '0');
const toInputValue = (d: Date, mode: 'date' | 'datetime') => {
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return mode === 'date' ? date : `${date}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

function formatValue(d: Date, mode: 'date' | 'datetime') {
  const date = d.toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
  if (mode === 'date') return date;
  return `${date}, ${d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`;
}

/** Cross-platform date / date-time field. */
export function DateField({
  value,
  onChange,
  mode = 'date',
  placeholder = 'Pick a date',
  minimumDate,
  maximumDate,
  clearable = false,
}: Props) {
  const [iosOpen, setIosOpen] = useState(false);

  // ---------- Web: native browser input ----------
  if (Platform.OS === 'web') {
    return (
      <View style={[styles.field, value && styles.fieldActive]}>
        <Calendar size={18} color={value ? colors.primary[600] : colors.neutral[400]} strokeWidth={2} />
        {createElement('input', {
          type: mode === 'date' ? 'date' : 'datetime-local',
          value: value ? toInputValue(value, mode) : '',
          min: minimumDate ? toInputValue(minimumDate, mode) : undefined,
          max: maximumDate ? toInputValue(maximumDate, mode) : undefined,
          onChange: (e: { target: { value: string } }) => {
            const v = e.target.value;
            if (!v) return onChange(null);
            const d = mode === 'date' ? new Date(`${v}T00:00:00`) : new Date(v);
            if (!isNaN(d.getTime())) onChange(d);
          },
          style: {
            flex: 1,
            border: 'none',
            outline: 'none',
            background: 'transparent',
            fontSize: 15,
            fontFamily: typography.fontFamilyMedium,
            color: colors.neutral[900],
          },
        })}
        {clearable && value && (
          <TouchableOpacity onPress={() => onChange(null)} hitSlop={8}>
            <X size={16} color={colors.neutral[400]} strokeWidth={2.2} />
          </TouchableOpacity>
        )}
      </View>
    );
  }

  const base = value ?? defaultDate(mode);

  const openAndroid = () => {
    DateTimePickerAndroid.open({
      value: base,
      mode: 'date',
      minimumDate,
      maximumDate,
      onChange: (e: DateTimePickerEvent, picked?: Date) => {
        if (e.type !== 'set' || !picked) return;
        if (mode === 'date') return onChange(picked);
        // Then ask for the time
        DateTimePickerAndroid.open({
          value: picked,
          mode: 'time',
          onChange: (e2: DateTimePickerEvent, t?: Date) => {
            const final = new Date(picked);
            if (e2.type === 'set' && t) final.setHours(t.getHours(), t.getMinutes(), 0, 0);
            else final.setHours(base.getHours(), base.getMinutes(), 0, 0);
            onChange(final);
          },
        });
      },
    });
  };

  return (
    <View>
      <TouchableOpacity
        style={[styles.field, value && styles.fieldActive]}
        onPress={() => (Platform.OS === 'android' ? openAndroid() : setIosOpen((o) => !o))}
        activeOpacity={0.8}
      >
        <Calendar size={18} color={value ? colors.primary[600] : colors.neutral[400]} strokeWidth={2} />
        <Text style={[styles.text, !value && styles.placeholder]} numberOfLines={1}>
          {value ? formatValue(value, mode) : placeholder}
        </Text>
        {clearable && value && (
          <TouchableOpacity
            onPress={() => {
              onChange(null);
              setIosOpen(false);
            }}
            hitSlop={8}
          >
            <X size={16} color={colors.neutral[400]} strokeWidth={2.2} />
          </TouchableOpacity>
        )}
      </TouchableOpacity>

      {Platform.OS === 'ios' && iosOpen && (
        <View style={styles.iosPicker}>
          <DateTimePicker
            value={base}
            mode={mode}
            display={mode === 'date' ? 'inline' : 'spinner'}
            minimumDate={minimumDate}
            maximumDate={maximumDate}
            onChange={(_e, d) => d && onChange(d)}
          />
          <TouchableOpacity
            style={styles.doneBtn}
            onPress={() => {
              if (!value) onChange(base);
              setIosOpen(false);
            }}
          >
            <Text style={styles.doneText}>Done</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );
}

function defaultDate(mode: 'date' | 'datetime') {
  const d = new Date();
  if (mode === 'datetime') d.setHours(18, 0, 0, 0);
  return d;
}

const styles = StyleSheet.create({
  field: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    borderWidth: 1.5,
    borderColor: colors.neutral[200],
    borderRadius: radius.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 6,
    backgroundColor: colors.neutral[0],
  },
  fieldActive: { borderColor: colors.primary[300], backgroundColor: colors.primary[50] },
  text: { flex: 1, fontSize: 15, fontFamily: typography.fontFamilyMedium, color: colors.neutral[900] },
  placeholder: { color: colors.neutral[400], fontFamily: typography.fontFamilyRegular },
  iosPicker: {
    marginTop: spacing.sm,
    borderRadius: radius.md,
    backgroundColor: colors.neutral[50],
    paddingBottom: spacing.sm,
  },
  doneBtn: { alignSelf: 'flex-end', paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  doneText: { fontSize: 15, fontFamily: typography.fontFamilyBold, color: colors.primary[600] },
});
