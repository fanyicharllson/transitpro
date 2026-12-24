import React, { useState } from 'react';
import {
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
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '@/theme/colors';
import { Button } from '@/components/ui/Button';
import { Icon } from '@/components/ui/Icon';
import { useMyTickets, useRateTrip } from '@/modules/booking/booking.queries';
import { ticket as mockTicket } from '@contracts/mocks';

function Stars({ value, onChange, size = 32 }: { value: number; onChange: (n: number) => void; size?: number }) {
  return (
    <View style={styles.starsRow}>
      {[1, 2, 3, 4, 5].map((n) => (
        <TouchableOpacity key={n} onPress={() => onChange(n)} hitSlop={6}>
          <Text style={[styles.star, { fontSize: size, color: n <= value ? Colors.orange : Colors.border }]}>★</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

function CategoryRow({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  return (
    <View style={styles.categoryRow}>
      <Text style={styles.categoryLabel}>{label}</Text>
      <Stars value={value} onChange={onChange} size={20} />
    </View>
  );
}

export default function RateTripScreen() {
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code: string }>();
  const { data: tickets } = useMyTickets();
  const ticket = tickets?.find((t) => t.code === code) ?? mockTicket;
  const rate = useRateTrip();

  const [overall, setOverall] = useState(0);
  const [onTime, setOnTime] = useState(0);
  const [comfort, setComfort] = useState(0);
  const [staff, setStaff] = useState(0);
  const [comment, setComment] = useState('');
  const [done, setDone] = useState(ticket.reviewed === true);

  const canSubmit = overall > 0 && onTime > 0 && comfort > 0 && staff > 0 && !rate.isPending;

  function submit() {
    if (!canSubmit) return;
    rate.mutate(
      {
        ticketId: ticket.id,
        overallStars: overall,
        onTimeStars: onTime,
        comfortStars: comfort,
        staffStars: staff,
        comment: comment.trim() || undefined,
      },
      { onSuccess: () => setDone(true) },
    );
  }

  if (done) {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
        <View style={styles.doneWrap}>
          <View style={styles.doneIcon}>
            <Icon name="check" size={30} color={Colors.success} />
          </View>
          <Text style={styles.doneTitle}>Thanks for rating your trip</Text>
          <Text style={styles.doneSub}>Your review helps other travellers choose {ticket.agency.name}.</Text>
          <Button title="Back to My trips" onPress={() => router.replace('/(customer)/(tabs)/trips')} style={{ marginTop: 24, alignSelf: 'stretch' }} />
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Icon name="chevronLeft" size={20} color={Colors.ink} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Rate your trip</Text>
        </View>

        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <Text style={styles.tripLabel}>
            {ticket.originCity} → {ticket.destinationCity} · {ticket.agency.name}
          </Text>

          <View style={styles.overallCard}>
            <Text style={styles.overallTitle}>Overall</Text>
            <Stars value={overall} onChange={setOverall} size={40} />
          </View>

          <View style={styles.card}>
            <CategoryRow label="On time" value={onTime} onChange={setOnTime} />
            <CategoryRow label="Comfort" value={comfort} onChange={setComfort} />
            <CategoryRow label="Staff" value={staff} onChange={setStaff} />
          </View>

          <View style={styles.card}>
            <Text style={styles.commentLabel}>Comment (optional)</Text>
            <TextInput
              style={styles.commentInput}
              value={comment}
              onChangeText={setComment}
              placeholder="How was the trip?"
              placeholderTextColor={Colors.inkMuted}
              multiline
            />
          </View>

          {rate.isError && <Text style={styles.errorText}>Could not send your review. Try again.</Text>}
        </ScrollView>

        <View style={styles.footer}>
          <Button title="Submit rating" onPress={submit} disabled={!canSubmit} loading={rate.isPending} />
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  flex: { flex: 1 },

  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 14 },
  backBtn: { width: 44, height: 44, borderRadius: 12, backgroundColor: Colors.surface, alignItems: 'center', justifyContent: 'center' },
  headerTitle: { fontSize: 18, fontWeight: '700', color: Colors.ink },

  scroll: { padding: 16, gap: 12, paddingBottom: 24 },
  tripLabel: { fontSize: 14, color: Colors.inkSecondary, marginBottom: 4 },

  overallCard: { backgroundColor: Colors.surface, borderRadius: 16, padding: 20, alignItems: 'center', marginBottom: 12 },
  overallTitle: { fontSize: 15, fontWeight: '700', color: Colors.ink, marginBottom: 10 },

  card: { backgroundColor: Colors.surface, borderRadius: 16, padding: 16, marginBottom: 12, gap: 12 },
  categoryRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  categoryLabel: { fontSize: 15, fontWeight: '600', color: Colors.ink },

  starsRow: { flexDirection: 'row', gap: 4 },
  star: { fontWeight: '900' },

  commentLabel: { fontSize: 13, color: Colors.inkSecondary, marginBottom: 8 },
  commentInput: { minHeight: 80, borderWidth: 1.5, borderColor: Colors.border, borderRadius: 12, padding: 12, fontSize: 15, color: Colors.ink, textAlignVertical: 'top' },

  errorText: { fontSize: 13, color: Colors.error, textAlign: 'center' },

  footer: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 18, backgroundColor: Colors.background },

  doneWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  doneIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: Colors.successBg, alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  doneTitle: { fontSize: 20, fontWeight: '800', color: Colors.ink, textAlign: 'center' },
  doneSub: { fontSize: 14, color: Colors.inkSecondary, textAlign: 'center', marginTop: 8 },
});
