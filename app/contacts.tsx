import { useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { BookUser, ChevronLeft, MessageCircle, Phone, Plus, Search, Trash2, UserPlus } from 'lucide-react-native';
import { colors, radius, spacing, typography } from '@/lib/theme';
import { useAuthStore } from '@/lib/auth-store';
import { useFamilyStore } from '@/lib/family-store';
import { cleanPhone, pickPhoneContact, useContactsStore, type FamilyContact } from '@/lib/contacts';
import { supabase } from '@/lib/supabase';
import { Avatar } from '@/components/Avatar';
import { Button } from '@/components/Button';
import { ModalBase } from '@/components/ModalBase';

const EMPTY: FamilyContact[] = [];

function call(phone: string) {
  Linking.openURL(`tel:${cleanPhone(phone)}`).catch(() => {});
}
function whatsapp(phone: string) {
  Linking.openURL(`https://wa.me/${cleanPhone(phone).replace('+', '')}`).catch(() => {});
}

export default function ContactsScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { user, profile, updateProfile } = useAuthStore();
  const { family, members } = useFamilyStore();
  const familyId = family?.id ?? null;
  const contacts = useContactsStore((s) => (familyId ? s.byFamily[familyId] ?? EMPTY : EMPTY));
  const { load, add, remove } = useContactsStore();

  const [query, setQuery] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [label, setLabel] = useState('');
  const [choices, setChoices] = useState<{ label: string; number: string }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [myNumber, setMyNumber] = useState('');
  const [editingMine, setEditingMine] = useState(false);

  const isAdmin = profile?.role === 'admin' || family?.created_by === user?.id;

  useEffect(() => {
    if (!familyId) return;
    load(familyId);
    const ch = supabase
      .channel(`contacts-${familyId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'family_contacts', filter: `family_id=eq.${familyId}` }, () =>
        load(familyId)
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [familyId, load]);

  const q = query.trim().toLowerCase();
  const match = (n: string, p?: string | null) =>
    !q || n.toLowerCase().includes(q) || (!!p && cleanPhone(p).includes(cleanPhone(q) || '\u0000'));
  const shownMembers = useMemo(
    () => members.filter((m) => match(m.display_name, m.phone_number)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [members, q]
  );
  const shownContacts = useMemo(
    () => contacts.filter((c) => match(c.name, c.phone) || c.label.toLowerCase().includes(q)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contacts, q]
  );

  const memberName = (id: string | null) =>
    id === user?.id ? 'you' : members.find((m) => m.id === id)?.display_name ?? 'a member';

  const openAdd = () => {
    setName('');
    setPhone('');
    setLabel('');
    setChoices([]);
    setError(null);
    setShowAdd(true);
  };

  const fromPhone = async () => {
    setError(null);
    try {
      const c = await pickPhoneContact();
      if (!c) return;
      if (!c.phones.length) {
        setError(`${c.name || 'That contact'} has no phone number.`);
        return;
      }
      setName(c.name);
      setPhone(c.phones[0].number);
      setChoices(c.phones.length > 1 ? c.phones : []);
      setShowAdd(true);
    } catch (e) {
      const msg = (e as Error).message;
      if (Platform.OS === 'web') setError(msg);
      else Alert.alert('Contacts', msg);
    }
  };

  const save = async () => {
    if (!familyId || !user) return;
    setSaving(true);
    const err = await add({ familyId, userId: user.id, name, phone, label });
    setSaving(false);
    if (err) setError(err);
    else setShowAdd(false);
  };

  const confirmRemove = (c: FamilyContact) => {
    const run = () => familyId && remove(c.id, familyId);
    const msg = `Remove ${c.name} from the family contact book?`;
    if (Platform.OS === 'web') {
      // eslint-disable-next-line no-alert
      if (typeof window !== 'undefined' && window.confirm(msg)) run();
    } else {
      Alert.alert('Remove contact?', msg, [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Remove', style: 'destructive', onPress: run },
      ]);
    }
  };

  const saveMine = async () => {
    const { error: e } = await updateProfile({ phone_number: myNumber.trim() });
    if (!e) setEditingMine(false);
  };

  return (
    <View style={[styles.container, { paddingTop: insets.top }]}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)'))} style={styles.iconBtn}>
          <ChevronLeft size={24} color={colors.neutral[800]} />
        </TouchableOpacity>
        <Text style={styles.title}>Contact book</Text>
        <TouchableOpacity onPress={openAdd} style={[styles.iconBtn, styles.addBtn]} disabled={!familyId}>
          <Plus size={20} color="#fff" />
        </TouchableOpacity>
      </View>

      {!familyId ? (
        <View style={styles.empty}>
          <BookUser size={40} color={colors.neutral[400]} />
          <Text style={styles.emptyText}>Join or create a family to share contacts.</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={{ padding: spacing.md, paddingBottom: insets.bottom + 40 }}>
          <View style={styles.search}>
            <Search size={18} color={colors.neutral[500]} />
            <TextInput
              value={query}
              onChangeText={setQuery}
              placeholder="Search name or number"
              placeholderTextColor={colors.neutral[400]}
              style={styles.searchInput}
            />
          </View>

          <Text style={styles.section}>Family members</Text>
          {shownMembers.map((m, i) => {
            const isMe = m.id === user?.id;
            return (
              <View key={m.id} style={styles.row}>
                <Avatar userId={m.id} name={m.display_name} size={44} status={m.status} colorIndex={i} />
                <View style={styles.rowText}>
                  <Text style={styles.name}>
                    {m.display_name}
                    {isMe ? ' (You)' : ''}
                  </Text>
                  {isMe && editingMine ? (
                    <View style={styles.inlineEdit}>
                      <TextInput
                        value={myNumber}
                        onChangeText={setMyNumber}
                        keyboardType="phone-pad"
                        placeholder="98XXXXXXXX"
                        placeholderTextColor={colors.neutral[400]}
                        style={styles.inlineInput}
                        autoFocus
                      />
                      <TouchableOpacity onPress={saveMine}>
                        <Text style={styles.link}>Save</Text>
                      </TouchableOpacity>
                    </View>
                  ) : m.phone_number ? (
                    <Text style={styles.phone}>{m.phone_number}</Text>
                  ) : isMe ? (
                    <TouchableOpacity
                      onPress={() => {
                        setMyNumber('');
                        setEditingMine(true);
                      }}
                    >
                      <Text style={styles.link}>Add your mobile number</Text>
                    </TouchableOpacity>
                  ) : (
                    <Text style={styles.muted}>No number added yet</Text>
                  )}
                </View>
                {m.phone_number && !isMe ? (
                  <View style={styles.actions}>
                    <TouchableOpacity style={styles.round} onPress={() => whatsapp(m.phone_number!)}>
                      <MessageCircle size={18} color={colors.success[600]} />
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.round, styles.callRound]} onPress={() => call(m.phone_number!)}>
                      <Phone size={18} color="#fff" />
                    </TouchableOpacity>
                  </View>
                ) : isMe && m.phone_number && !editingMine ? (
                  <TouchableOpacity
                    onPress={() => {
                      setMyNumber(m.phone_number ?? '');
                      setEditingMine(true);
                    }}
                  >
                    <Text style={styles.link}>Edit</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            );
          })}

          <View style={styles.sectionRow}>
            <Text style={styles.section}>Shared contacts ({contacts.length})</Text>
            {Platform.OS !== 'web' && (
              <TouchableOpacity onPress={fromPhone} style={styles.importBtn}>
                <UserPlus size={15} color={colors.primary[600]} />
                <Text style={styles.importText}>From my phone</Text>
              </TouchableOpacity>
            )}
          </View>
          {shownContacts.length === 0 ? (
            <Text style={styles.muted}>
              {q ? 'No contacts match your search.' : 'Add numbers the whole family needs: doctor, school, plumber, relatives…'}
            </Text>
          ) : (
            shownContacts.map((c, i) => {
              const canDelete = c.added_by === user?.id || isAdmin;
              return (
                <View key={c.id} style={styles.row}>
                  <Avatar name={c.name} size={44} colorIndex={i + 3} uri={null} />
                  <View style={styles.rowText}>
                    <Text style={styles.name}>
                      {c.name}
                      {c.label ? <Text style={styles.label}>  · {c.label}</Text> : null}
                    </Text>
                    <Text style={styles.phone}>{c.phone}</Text>
                    <Text style={styles.addedBy}>Added by {memberName(c.added_by)}</Text>
                  </View>
                  <View style={styles.actions}>
                    {canDelete && (
                      <TouchableOpacity style={styles.round} onPress={() => confirmRemove(c)}>
                        <Trash2 size={16} color={colors.error[500]} />
                      </TouchableOpacity>
                    )}
                    <TouchableOpacity style={styles.round} onPress={() => whatsapp(c.phone)}>
                      <MessageCircle size={18} color={colors.success[600]} />
                    </TouchableOpacity>
                    <TouchableOpacity style={[styles.round, styles.callRound]} onPress={() => call(c.phone)}>
                      <Phone size={18} color="#fff" />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })
          )}
        </ScrollView>
      )}

      <ModalBase visible={showAdd} onClose={() => setShowAdd(false)} title="Add a contact">
        {Platform.OS !== 'web' && (
          <Button label="Pick from my phone contacts" variant="outline" onPress={fromPhone} fullWidth icon={<UserPlus size={18} color={colors.primary[600]} />} />
        )}
        <Text style={styles.fieldLabel}>Name</Text>
        <TextInput value={name} onChangeText={setName} placeholder="e.g. Dr. Sharma" placeholderTextColor={colors.neutral[400]} style={styles.input} maxLength={80} />
        <Text style={styles.fieldLabel}>Phone number</Text>
        <TextInput value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="98XXXXXXXX" placeholderTextColor={colors.neutral[400]} style={styles.input} maxLength={30} />
        {choices.length > 1 && (
          <View style={styles.chips}>
            {choices.map((p) => (
              <TouchableOpacity key={p.number} onPress={() => setPhone(p.number)} style={[styles.chip, phone === p.number && styles.chipOn]}>
                <Text style={[styles.chipText, phone === p.number && styles.chipTextOn]}>
                  {p.label ? `${p.label}: ` : ''}
                  {p.number}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}
        <Text style={styles.fieldLabel}>Label (optional)</Text>
        <TextInput value={label} onChangeText={setLabel} placeholder="Doctor, School, Uncle…" placeholderTextColor={colors.neutral[400]} style={styles.input} maxLength={30} />
        {error && <Text style={styles.error}>{error}</Text>}
        <Button label="Save for the family" onPress={save} loading={saving} fullWidth size="lg" />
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
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.sm, padding: spacing.lg },
  emptyText: { fontFamily: typography.fontFamilyMedium, color: colors.neutral[600], textAlign: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, backgroundColor: '#fff', borderRadius: radius.md, paddingHorizontal: spacing.md, borderWidth: 1, borderColor: colors.neutral[200] },
  searchInput: { flex: 1, paddingVertical: 11, fontFamily: typography.fontFamilyRegular, fontSize: 15, color: colors.neutral[900] },
  section: { fontSize: 13, fontFamily: typography.fontFamilyBold, color: colors.neutral[500], textTransform: 'uppercase', letterSpacing: 0.6, marginTop: spacing.lg, marginBottom: spacing.sm },
  sectionRow: { flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' },
  importBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: spacing.sm, paddingVertical: 4 },
  importText: { color: colors.primary[600], fontFamily: typography.fontFamilyMedium, fontSize: 13 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, backgroundColor: '#fff', borderRadius: radius.lg, padding: spacing.md, marginBottom: spacing.sm, borderWidth: 1, borderColor: colors.neutral[100] },
  rowText: { flex: 1, minWidth: 0 },
  name: { fontSize: 15.5, fontFamily: typography.fontFamilyBold, color: colors.neutral[900] },
  label: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[500] },
  phone: { fontSize: 14, fontFamily: typography.fontFamilyMedium, color: colors.neutral[700], marginTop: 2 },
  addedBy: { fontSize: 11.5, fontFamily: typography.fontFamilyRegular, color: colors.neutral[400], marginTop: 2 },
  muted: { fontSize: 13.5, fontFamily: typography.fontFamilyRegular, color: colors.neutral[500], marginTop: 2 },
  link: { fontSize: 13.5, fontFamily: typography.fontFamilyBold, color: colors.primary[600], marginTop: 2 },
  actions: { flexDirection: 'row', gap: 8 },
  round: { width: 38, height: 38, borderRadius: 19, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.neutral[100] },
  callRound: { backgroundColor: colors.success[500] },
  inlineEdit: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginTop: 4 },
  inlineInput: { flex: 1, borderWidth: 1, borderColor: colors.neutral[200], borderRadius: radius.sm, paddingHorizontal: 10, paddingVertical: 6, fontFamily: typography.fontFamilyRegular, color: colors.neutral[900] },
  fieldLabel: { fontSize: 13, fontFamily: typography.fontFamilyMedium, color: colors.neutral[600], marginTop: spacing.md, marginBottom: 6 },
  input: { borderWidth: 1, borderColor: colors.neutral[200], borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: 12, fontSize: 15, fontFamily: typography.fontFamilyRegular, color: colors.neutral[900], backgroundColor: '#fff' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginTop: 8 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.full, backgroundColor: colors.neutral[100] },
  chipOn: { backgroundColor: colors.primary[500] },
  chipText: { fontSize: 12.5, fontFamily: typography.fontFamilyMedium, color: colors.neutral[700] },
  chipTextOn: { color: '#fff' },
  error: { color: colors.error[600], fontFamily: typography.fontFamilyMedium, marginVertical: spacing.sm },
});
