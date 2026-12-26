import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ArrowDownLeft,
  ArrowUpRight,
  CalendarClock,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  CircleCheck,
  HandCoins,
  Pencil,
  Plus,
  ShoppingBag,
  Trash2,
  Undo2,
  X,
} from 'lucide-react-native';
import { colors, radius, spacing, typography } from '@/lib/theme';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { formatMoney, fromDateKey, toDateKey } from '@/lib/expenses';
import {
  isOverdue,
  kindMeta,
  paidOf,
  remainingOf,
  summarize,
  useMoneyStore,
  type MoneyDirection,
  type MoneyEntry,
  type MoneyKind,
} from '@/lib/money';
import { supabase } from '@/lib/supabase';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { DateField } from '@/components/DateField';
import { ModalBase } from '@/components/ModalBase';

const EMPTY: MoneyEntry[] = [];
type View_ = 'people' | 'open' | 'settled';

const KIND_ICON: Record<MoneyKind, typeof HandCoins> = {
  lent: HandCoins,
  paid_for: ShoppingBag,
  borrowed: ArrowDownLeft,
  paid_for_me: ArrowUpRight,
};

function shortDate(key: string) {
  return fromDateKey(key).toLocaleDateString([], { month: 'short', day: 'numeric', year: key.slice(0, 4) === String(new Date().getFullYear()) ? undefined : 'numeric' });
}
function addDaysKey(n: number) {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return toDateKey(d);
}
function confirm(title: string, msg: string, run: () => void, action = 'Delete') {
  if (Platform.OS === 'web') {
    // eslint-disable-next-line no-alert
    if (typeof window !== 'undefined' && window.confirm(`${title}\n\n${msg}`)) run();
  } else {
    Alert.alert(title, msg, [
      { text: 'Cancel', style: 'cancel' },
      { text: action, style: 'destructive', onPress: run },
    ]);
  }
}

export default function MoneyScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{ add?: string }>();
  const insets = useSafeAreaInsets();
  const { user } = useAuthStore();
  const { members } = useFamilyStore();
  const userId = user?.id ?? null;
  const entries = useMoneyStore((s) => (userId ? s.byUser[userId] ?? EMPTY : EMPTY));
  const { load, add, edit, addPayment, removePayment, settle, remove } = useMoneyStore();

  const [view, setView] = useState<View_>('people');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = entries.find((e) => e.id === selectedId) ?? null;

  // add / edit form
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [direction, setDirection] = useState<MoneyDirection>('to_get');
  const [kind, setKind] = useState<MoneyKind>('lent');
  const [personName, setPersonName] = useState('');
  const [personId, setPersonId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [givenOn, setGivenOn] = useState(toDateKey(new Date()));
  const [dueOn, setDueOn] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  // record-a-return form
  const [payAmount, setPayAmount] = useState('');
  const [payOn, setPayOn] = useState(toDateKey(new Date()));
  const [payError, setPayError] = useState<string | null>(null);

  useEffect(() => {
    if (!userId) return;
    load(userId);
    const ch = supabase
      .channel(`money-${userId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'money_owed', filter: `user_id=eq.${userId}` }, () => load(userId))
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [userId, load]);

  useEffect(() => {
    if (params.add) openAdd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.add]);

  const sum = useMemo(() => summarize(entries), [entries]);
  const openEntries = useMemo(() => entries.filter((e) => remainingOf(e) > 0), [entries]);
  const settledEntries = useMemo(() => entries.filter((e) => remainingOf(e) <= 0), [entries]);
  const others = members.filter((m) => m.id !== userId);

  function openAdd(dir: MoneyDirection = 'to_get') {
    setEditingId(null);
    setDirection(dir);
    setKind(dir === 'to_get' ? 'lent' : 'borrowed');
    setPersonName('');
    setPersonId(null);
    setAmount('');
    setNote('');
    setGivenOn(toDateKey(new Date()));
    setDueOn(null);
    setFormError(null);
    setFormOpen(true);
  }

  function openEdit(e: MoneyEntry) {
    setSelectedId(null);
    setEditingId(e.id);
    setDirection(e.direction);
    setKind(e.kind);
    setPersonName(e.person_name);
    setPersonId(e.person_id);
    setAmount(String(e.amount));
    setNote(e.note);
    setGivenOn(e.given_on);
    setDueOn(e.due_on);
    setFormError(null);
    setFormOpen(true);
  }

  function saveForm() {
    if (!userId) return;
    const value = Number(amount.replace(/,/g, ''));
    if (editingId) {
      const cur = entries.find((e) => e.id === editingId);
      if (!personName.trim()) return setFormError('Who is it? Enter a name or pick a family member.');
      if (!(value > 0)) return setFormError('Enter an amount above 0.');
      if (cur && value < paidOf(cur)) return setFormError(`${formatMoney(paidOf(cur))} has already been returned. The amount can't be less.`);
      edit(userId, editingId, { kind, person_name: personName, person_id: personId, amount: value, note, given_on: givenOn, due_on: dueOn });
      setFormOpen(false);
      return;
    }
    const err = add({ userId, kind, personName, personId, amount: value, note, givenOn, dueOn });
    if (err) setFormError(err);
    else setFormOpen(false);
  }

  function openEntry(e: MoneyEntry) {
    setSelectedId(e.id);
    setPayAmount(remainingOf(e) > 0 ? String(remainingOf(e)) : '');
    setPayOn(toDateKey(new Date()));
    setPayError(null);
  }

  function savePayment() {
    if (!userId || !selected) return;
    const err = addPayment(userId, selected.id, Number(payAmount.replace(/,/g, '')), payOn);
    if (err) setPayError(err);
    else {
      setPayError(null);
      const left = remainingOf(selected) - Number(payAmount);
      setPayAmount(left > 0 ? String(Math.round(left * 100) / 100) : '');
    }
  }

  const words = (e: MoneyEntry) => (e.direction === 'to_get' ? 'owes you' : 'you owe');

  const renderEntry = (e: MoneyEntry, showName = true) => {
    const Icon = KIND_ICON[e.kind];
    const left = remainingOf(e);
    const paid = paidOf(e);
    const toGet = e.direction === 'to_get';
    const overdue = isOverdue(e);
    const pct = e.amount > 0 ? Math.min(100, (paid / e.amount) * 100) : 0;
    return (
      <TouchableOpacity key={e.id} style={styles.entry} onPress={() => openEntry(e)} activeOpacity={0.85}>
        <View style={[styles.kindIcon, { backgroundColor: toGet ? colors.success[50] : colors.warning[50] }]}>
          <Icon size={18} color={toGet ? colors.success[700] : colors.warning[700]} strokeWidth={2.2} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={styles.entryTitle} numberOfLines={1}>
            {showName ? `${e.person_name} · ` : ''}
            {e.note || kindMeta[e.kind].short}
          </Text>
          <View style={styles.metaRow}>
            <Text style={styles.entryMeta}>
              {kindMeta[e.kind].short} · {shortDate(e.given_on)}
            </Text>
            {e.due_on && left > 0 && (
              <View style={[styles.dueBadge, overdue && styles.dueBadgeOver]}>
                <CalendarClock size={11} color={overdue ? colors.error[700] : colors.neutral[600]} />
                <Text style={[styles.dueText, overdue && { color: colors.error[700] }]}>
                  {overdue ? 'Overdue' : 'Due'} {shortDate(e.due_on)}
                </Text>
              </View>
            )}
          </View>
          {paid > 0 && left > 0 && (
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${pct}%` }]} />
            </View>
          )}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <Text style={[styles.entryAmount, { color: left <= 0 ? colors.neutral[400] : toGet ? colors.success[700] : colors.warning[700] }]}>
            {formatMoney(left > 0 ? left : e.amount)}
          </Text>
          <Text style={styles.entrySub}>{left <= 0 ? 'Returned ✓' : paid > 0 ? `of ${formatMoney(e.amount)}` : toGet ? 'to get' : 'to give'}</Text>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} style={styles.iconBtn}>
          <ChevronLeft size={24} color={colors.neutral[800]} />
        </TouchableOpacity>
        <Text style={styles.title}>Money to get</Text>
        <TouchableOpacity onPress={() => openAdd()} style={[styles.iconBtn, styles.addBtn]} accessibilityLabel="Add">
          <Plus size={20} color="#fff" />
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.md, paddingBottom: insets.bottom + 40 }}>
        {/* Totals */}
        <View style={styles.hero}>
          <Text style={styles.heroLabel}>You'll get back</Text>
          <Text style={styles.heroAmount}>{formatMoney(sum.toGet)}</Text>
          <Text style={styles.heroSub}>
            {sum.people.filter((p) => p.toGet > 0).length} {sum.people.filter((p) => p.toGet > 0).length === 1 ? 'person' : 'people'}
            {sum.overdue > 0 ? ` · ${formatMoney(sum.overdue)} overdue` : ''}
          </Text>
          <View style={styles.heroRow}>
            <View style={styles.heroCell}>
              <Text style={styles.heroCellLabel}>You owe</Text>
              <Text style={styles.heroCellValue}>{formatMoney(sum.toGive)}</Text>
            </View>
            <View style={styles.heroCell}>
              <Text style={styles.heroCellLabel}>Net</Text>
              <Text style={styles.heroCellValue}>
                {sum.toGet - sum.toGive >= 0 ? '+' : '−'}
                {formatMoney(Math.abs(sum.toGet - sum.toGive))}
              </Text>
            </View>
          </View>
        </View>

        <View style={styles.quickRow}>
          <TouchableOpacity style={[styles.quick, { backgroundColor: colors.success[50] }]} onPress={() => openAdd('to_get')}>
            <HandCoins size={18} color={colors.success[700]} />
            <Text style={[styles.quickText, { color: colors.success[700] }]}>Someone owes me</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.quick, { backgroundColor: colors.warning[50] }]} onPress={() => openAdd('to_give')}>
            <ArrowDownLeft size={18} color={colors.warning[700]} />
            <Text style={[styles.quickText, { color: colors.warning[700] }]}>I owe someone</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.tabs}>
          {(
            [
              ['people', 'By person'],
              ['open', `Open (${openEntries.length})`],
              ['settled', `Returned (${settledEntries.length})`],
            ] as [View_, string][]
          ).map(([v, label]) => (
            <TouchableOpacity key={v} style={[styles.tab, view === v && styles.tabOn]} onPress={() => setView(v)}>
              <Text style={[styles.tabText, view === v && styles.tabTextOn]}>{label}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {entries.length === 0 ? (
          <View style={styles.empty}>
            <HandCoins size={40} color={colors.neutral[300]} />
            <Text style={styles.emptyTitle}>Nothing to get back yet</Text>
            <Text style={styles.emptyText}>
              Lent someone money, or paid for something for them? Add it here and it adds up what everyone owes you, even offline.
            </Text>
          </View>
        ) : view === 'people' ? (
          sum.people.length === 0 ? (
            <Text style={styles.allClear}>🎉 All settled. Nobody owes anything.</Text>
          ) : (
            sum.people.map((p, i) => {
              const open = expanded === p.key;
              const owesMe = p.net >= 0;
              return (
                <View key={p.key} style={styles.personCard}>
                  <TouchableOpacity style={styles.personRow} onPress={() => setExpanded(open ? null : p.key)} activeOpacity={0.85}>
                    <Avatar name={p.name} size={44} colorIndex={i} {...(p.personId ? { userId: p.personId } : { uri: null })} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.personName}>{p.name}</Text>
                      <Text style={styles.personSub}>
                        {p.open.length} open{p.overdue ? ` · ${p.overdue} overdue` : ''}
                        {p.toGet > 0 && p.toGive > 0 ? ` · ${formatMoney(p.toGet)} − ${formatMoney(p.toGive)}` : ''}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <Text style={[styles.personNet, { color: owesMe ? colors.success[700] : colors.warning[700] }]}>{formatMoney(Math.abs(p.net))}</Text>
                      <Text style={styles.entrySub}>{p.net === 0 ? 'even' : owesMe ? 'owes you' : 'you owe'}</Text>
                    </View>
                    {open ? <ChevronUp size={18} color={colors.neutral[400]} /> : <ChevronDown size={18} color={colors.neutral[400]} />}
                  </TouchableOpacity>
                  {open && <View style={styles.personEntries}>{p.open.map((e) => renderEntry(e, false))}</View>}
                </View>
              );
            })
          )
        ) : (view === 'open' ? openEntries : settledEntries).length === 0 ? (
          <Text style={styles.allClear}>{view === 'open' ? '🎉 Nothing open.' : 'Nothing returned yet.'}</Text>
        ) : (
          (view === 'open' ? openEntries : settledEntries).map((e) => renderEntry(e))
        )}
      </ScrollView>

      {/* Entry details + record a return */}
      <ModalBase visible={!!selected} onClose={() => setSelectedId(null)} title={selected ? `${selected.person_name} ${words(selected)}` : ''}>
        {selected && (
          <KeyboardAvoidingView behavior={Platform.OS === 'web' ? undefined : 'padding'}>
            <ScrollView style={{ maxHeight: 520 }} keyboardShouldPersistTaps="handled">
              <Text style={styles.bigAmount}>{formatMoney(remainingOf(selected))}</Text>
              <Text style={styles.detailLine}>
                {kindMeta[selected.kind].label} · {formatMoney(selected.amount)} on {shortDate(selected.given_on)}
              </Text>
              {!!selected.note && <Text style={styles.detailNote}>“{selected.note}”</Text>}
              {selected.due_on && (
                <Text style={[styles.detailLine, isOverdue(selected) && { color: colors.error[600] }]}>
                  {isOverdue(selected) ? 'Overdue since' : 'Due'} {shortDate(selected.due_on)}
                </Text>
              )}

              {selected.payments.length > 0 && (
                <View style={{ marginTop: spacing.md }}>
                  <Text style={styles.fieldLabel}>Returned so far · {formatMoney(paidOf(selected))}</Text>
                  {selected.payments.map((p) => (
                    <View key={p.id} style={styles.payRow}>
                      <CircleCheck size={16} color={colors.success[600]} />
                      <Text style={styles.payText}>
                        {formatMoney(p.amount)} · {shortDate(p.on)}
                        {p.note ? ` · ${p.note}` : ''}
                      </Text>
                      <TouchableOpacity
                        onPress={() => userId && confirm('Remove this return?', `${formatMoney(p.amount)} on ${shortDate(p.on)}`, () => removePayment(userId, selected.id, p.id), 'Remove')}
                        hitSlop={8}
                      >
                        <X size={16} color={colors.neutral[400]} />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              {remainingOf(selected) > 0 ? (
                <View style={styles.payBox}>
                  <Text style={styles.fieldLabel}>{selected.direction === 'to_get' ? 'They returned' : 'I returned'}</Text>
                  <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                    <TextInput
                      value={payAmount}
                      onChangeText={setPayAmount}
                      keyboardType="decimal-pad"
                      placeholder="Amount"
                      placeholderTextColor={colors.neutral[400]}
                      style={[styles.input, { flex: 1 }]}
                    />
                    <View style={{ flex: 1 }}>
                      <DateField value={fromDateKey(payOn)} onChange={(d) => d && setPayOn(toDateKey(d))} maximumDate={new Date()} />
                    </View>
                  </View>
                  {payError && <Text style={styles.error}>{payError}</Text>}
                  <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.sm }}>
                    <View style={{ flex: 1 }}>
                      <Button label="Save return" onPress={savePayment} fullWidth />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Button label="All returned" variant="outline" onPress={() => userId && settle(userId, selected.id, true)} fullWidth />
                    </View>
                  </View>
                </View>
              ) : (
                <View style={styles.payBox}>
                  <Text style={[styles.detailLine, { color: colors.success[700] }]}>✓ Fully returned</Text>
                  {selected.settled && paidOf(selected) < selected.amount && (
                    <Button label="Reopen" variant="outline" icon={<Undo2 size={16} color={colors.primary[600]} />} onPress={() => userId && settle(userId, selected.id, false)} fullWidth />
                  )}
                </View>
              )}

              <View style={styles.detailActions}>
                <TouchableOpacity style={styles.detailAction} onPress={() => openEdit(selected)}>
                  <Pencil size={16} color={colors.neutral[700]} />
                  <Text style={styles.detailActionText}>Edit</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.detailAction}
                  onPress={() =>
                    userId &&
                    confirm('Delete this entry?', `${selected.person_name} · ${formatMoney(selected.amount)}`, () => {
                      remove(userId, selected.id);
                      setSelectedId(null);
                    })
                  }
                >
                  <Trash2 size={16} color={colors.error[600]} />
                  <Text style={[styles.detailActionText, { color: colors.error[600] }]}>Delete</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </KeyboardAvoidingView>
        )}
      </ModalBase>

      {/* Add / edit */}
      <ModalBase visible={formOpen} onClose={() => setFormOpen(false)} title={editingId ? 'Edit entry' : 'Add money to track'}>
        <KeyboardAvoidingView behavior={Platform.OS === 'web' ? undefined : 'padding'}>
          <ScrollView style={{ maxHeight: 560 }} keyboardShouldPersistTaps="handled">
            <View style={styles.segment}>
              {(['to_get', 'to_give'] as MoneyDirection[]).map((d) => (
                <TouchableOpacity
                  key={d}
                  style={[styles.segBtn, direction === d && (d === 'to_get' ? styles.segOnGet : styles.segOnGive)]}
                  onPress={() => {
                    setDirection(d);
                    setKind(d === 'to_get' ? 'lent' : 'borrowed');
                  }}
                >
                  <Text style={[styles.segText, direction === d && { color: '#fff' }]}>{d === 'to_get' ? 'They owe me' : 'I owe them'}</Text>
                </TouchableOpacity>
              ))}
            </View>

            <View style={styles.chips}>
              {(Object.keys(kindMeta) as MoneyKind[])
                .filter((k) => kindMeta[k].direction === direction)
                .map((k) => {
                  const Icon = KIND_ICON[k];
                  return (
                    <TouchableOpacity key={k} style={[styles.kindChip, kind === k && styles.chipOn]} onPress={() => setKind(k)}>
                      <Icon size={16} color={kind === k ? '#fff' : colors.neutral[700]} />
                      <Text style={[styles.chipText, kind === k && styles.chipTextOn]}>{kindMeta[k].label}</Text>
                    </TouchableOpacity>
                  );
                })}
            </View>

            <Text style={styles.fieldLabel}>Who</Text>
            {others.length > 0 && (
              <View style={styles.chips}>
                {others.map((m) => (
                  <TouchableOpacity
                    key={m.id}
                    style={[styles.chip, personId === m.id && styles.chipOn]}
                    onPress={() => {
                      setPersonId(m.id);
                      setPersonName(m.display_name);
                    }}
                  >
                    <Text style={[styles.chipText, personId === m.id && styles.chipTextOn]}>{m.display_name}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}
            <TextInput
              value={personName}
              onChangeText={(t) => {
                setPersonName(t);
                if (personId && members.find((m) => m.id === personId)?.display_name !== t) setPersonId(null);
              }}
              placeholder={others.length ? 'Or type any name' : 'Name, e.g. Ramesh'}
              placeholderTextColor={colors.neutral[400]}
              style={styles.input}
              maxLength={60}
            />

            <Text style={styles.fieldLabel}>Amount</Text>
            <TextInput
              value={amount}
              onChangeText={setAmount}
              keyboardType="decimal-pad"
              placeholder="0"
              placeholderTextColor={colors.neutral[400]}
              style={[styles.input, styles.amountInput]}
            />

            <Text style={styles.fieldLabel}>{kind === 'paid_for' || kind === 'paid_for_me' ? 'What was it for?' : 'Note (optional)'}</Text>
            <TextInput
              value={note}
              onChangeText={setNote}
              placeholder={kind === 'paid_for' ? 'e.g. Movie tickets, groceries' : 'e.g. For college fees'}
              placeholderTextColor={colors.neutral[400]}
              style={styles.input}
              maxLength={200}
            />

            <Text style={styles.fieldLabel}>Date</Text>
            <DateField value={fromDateKey(givenOn)} onChange={(d) => d && setGivenOn(toDateKey(d))} maximumDate={new Date()} />

            <Text style={styles.fieldLabel}>Return by (optional)</Text>
            <View style={styles.chips}>
              {(
                [
                  ['No date', null],
                  ['1 week', addDaysKey(7)],
                  ['2 weeks', addDaysKey(14)],
                  ['1 month', addDaysKey(30)],
                ] as [string, string | null][]
              ).map(([label, key]) => (
                <TouchableOpacity key={label} style={[styles.chip, dueOn === key && styles.chipOn]} onPress={() => setDueOn(key)}>
                  <Text style={[styles.chipText, dueOn === key && styles.chipTextOn]}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <View style={{ marginTop: spacing.sm }}>
              <DateField
                value={dueOn ? fromDateKey(dueOn) : null}
                onChange={(d) => setDueOn(d ? toDateKey(d) : null)}
                placeholder="Pick a date"
                clearable
              />
            </View>

            {formError && <Text style={styles.error}>{formError}</Text>}
            <View style={{ marginTop: spacing.lg, paddingBottom: spacing.md }}>
              <Button label={editingId ? 'Save changes' : 'Add'} onPress={saveForm} fullWidth size="lg" />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </ModalBase>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.neutral[50] },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: spacing.md, paddingVertical: spacing.sm, gap: spacing.sm },
  iconBtn: { width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center' },
  addBtn: { backgroundColor: colors.primary[500] },
  title: { flex: 1, fontSize: 20, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  hero: { backgroundColor: colors.neutral[900], borderRadius: radius.xl, padding: spacing.lg },
  heroLabel: { color: colors.neutral[300], fontFamily: typography.fontFamilyMedium, fontSize: 13 },
  heroAmount: { color: '#fff', fontFamily: typography.fontFamilyBold, fontSize: 34, marginTop: 4 },
  heroSub: { color: colors.neutral[400], fontFamily: typography.fontFamilyRegular, fontSize: 13, marginTop: 2 },
  heroRow: { flexDirection: 'row', marginTop: spacing.md, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.12)', paddingTop: spacing.md },
  heroCell: { flex: 1 },
  heroCellLabel: { color: colors.neutral[400], fontFamily: typography.fontFamilyMedium, fontSize: 12 },
  heroCellValue: { color: '#fff', fontFamily: typography.fontFamilyBold, fontSize: 17, marginTop: 2 },
  quickRow: { flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md },
  quick: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 12, borderRadius: radius.lg },
  quickText: { fontFamily: typography.fontFamilyBold, fontSize: 13.5 },
  tabs: { flexDirection: 'row', backgroundColor: colors.neutral[100], borderRadius: radius.full, padding: 3, marginTop: spacing.lg, marginBottom: spacing.md },
  tab: { flex: 1, paddingVertical: 8, borderRadius: radius.full, alignItems: 'center' },
  tabOn: { backgroundColor: '#fff' },
  tabText: { fontFamily: typography.fontFamilyMedium, fontSize: 12.5, color: colors.neutral[500] },
  tabTextOn: { color: colors.neutral[900], fontFamily: typography.fontFamilyBold },
  empty: { alignItems: 'center', padding: spacing.xl, gap: spacing.sm },
  emptyTitle: { fontFamily: typography.fontFamilyBold, fontSize: 16, color: colors.neutral[800] },
  emptyText: { fontFamily: typography.fontFamilyRegular, fontSize: 13.5, color: colors.neutral[500], textAlign: 'center', lineHeight: 20 },
  allClear: { textAlign: 'center', color: colors.neutral[500], fontFamily: typography.fontFamilyMedium, padding: spacing.lg },
  personCard: { backgroundColor: '#fff', borderRadius: radius.lg, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.neutral[100], overflow: 'hidden' },
  personRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md },
  personName: { fontFamily: typography.fontFamilyBold, fontSize: 15.5, color: colors.neutral[900] },
  personSub: { fontFamily: typography.fontFamilyRegular, fontSize: 12.5, color: colors.neutral[500], marginTop: 2 },
  personNet: { fontFamily: typography.fontFamilyBold, fontSize: 16 },
  personEntries: { borderTopWidth: 1, borderTopColor: colors.neutral[100], paddingHorizontal: spacing.sm, paddingBottom: spacing.sm },
  entry: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: '#fff', borderRadius: radius.lg, padding: spacing.md, marginTop: spacing.sm, borderWidth: 1, borderColor: colors.neutral[100] },
  kindIcon: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center' },
  entryTitle: { fontFamily: typography.fontFamilyBold, fontSize: 14.5, color: colors.neutral[900] },
  metaRow: { flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap', marginTop: 2 },
  entryMeta: { fontFamily: typography.fontFamilyRegular, fontSize: 12, color: colors.neutral[500] },
  dueBadge: { flexDirection: 'row', alignItems: 'center', gap: 3, backgroundColor: colors.neutral[100], paddingHorizontal: 6, paddingVertical: 2, borderRadius: radius.full },
  dueBadgeOver: { backgroundColor: colors.error[50] },
  dueText: { fontSize: 11, fontFamily: typography.fontFamilyMedium, color: colors.neutral[600] },
  track: { height: 4, backgroundColor: colors.neutral[100], borderRadius: 2, marginTop: 6, overflow: 'hidden' },
  fill: { height: 4, backgroundColor: colors.success[500], borderRadius: 2 },
  entryAmount: { fontFamily: typography.fontFamilyBold, fontSize: 15 },
  entrySub: { fontFamily: typography.fontFamilyRegular, fontSize: 11.5, color: colors.neutral[400], marginTop: 1 },
  bigAmount: { fontFamily: typography.fontFamilyBold, fontSize: 30, color: colors.neutral[900] },
  detailLine: { fontFamily: typography.fontFamilyMedium, fontSize: 13.5, color: colors.neutral[600], marginTop: 4 },
  detailNote: { fontFamily: typography.fontFamilyRegular, fontSize: 14, color: colors.neutral[700], marginTop: 6, fontStyle: 'italic' },
  payRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  payText: { flex: 1, fontFamily: typography.fontFamilyMedium, fontSize: 13.5, color: colors.neutral[700] },
  payBox: { marginTop: spacing.md, padding: spacing.md, backgroundColor: colors.neutral[50], borderRadius: radius.lg, gap: 4 },
  detailActions: { flexDirection: 'row', justifyContent: 'center', gap: spacing.xl, marginTop: spacing.lg, paddingBottom: spacing.md },
  detailAction: { flexDirection: 'row', alignItems: 'center', gap: 6, padding: spacing.sm },
  detailActionText: { fontFamily: typography.fontFamilyBold, fontSize: 14, color: colors.neutral[700] },
  segment: { flexDirection: 'row', backgroundColor: colors.neutral[100], borderRadius: radius.full, padding: 3 },
  segBtn: { flex: 1, paddingVertical: 10, borderRadius: radius.full, alignItems: 'center' },
  segOnGet: { backgroundColor: colors.success[600] },
  segOnGive: { backgroundColor: colors.warning[600] },
  segText: { fontFamily: typography.fontFamilyBold, fontSize: 14, color: colors.neutral[600] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: spacing.sm },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.full, backgroundColor: colors.neutral[100] },
  kindChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 9, borderRadius: radius.full, backgroundColor: colors.neutral[100] },
  chipOn: { backgroundColor: colors.primary[500] },
  chipText: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[700] },
  chipTextOn: { color: '#fff' },
  fieldLabel: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[600], marginTop: spacing.md, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: colors.neutral[200], borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 15, fontFamily: typography.fontFamilyRegular, color: colors.neutral[900], backgroundColor: '#fff', marginTop: spacing.sm },
  amountInput: { fontSize: 22, fontFamily: typography.fontFamilyBold },
  error: { color: colors.error[600], fontFamily: typography.fontFamilyMedium, marginTop: spacing.sm },
});
