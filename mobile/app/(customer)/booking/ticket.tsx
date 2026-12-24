import React, { useState } from 'react';
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Colors } from '@/theme/colors';
import { Button } from '@/components/ui/Button';
import { Icon, type IconName } from '@/components/ui/Icon';
import { useCancelTicket, useMyTickets } from '@/modules/booking/booking.queries';
import { ticket as mockTicket } from '@contracts/mocks';

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
}
function formatDateShort(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' }).replace(',', '');
}

/** QR code visual (pixel-art style using nested Views) */
function QRCode({ size = 160 }: { size?: number }) {
  const cell = size / 10;
  // Simplified QR pattern
  const pattern = [
    [1,1,1,1,1,1,1,0,0,0,1,1,1,1,1,1,1,0,0,0],
    [1,0,0,0,0,0,1,0,1,0,1,0,0,0,0,0,1,0,1,0],
    [1,0,1,1,1,0,1,0,1,0,1,0,1,1,1,0,1,0,0,1],
    [1,0,1,1,1,0,1,0,0,1,1,0,1,1,1,0,1,0,1,0],
    [1,0,1,1,1,0,1,0,1,0,1,0,1,1,1,0,1,0,0,0],
    [1,0,0,0,0,0,1,0,0,1,1,0,0,0,0,0,1,0,0,1],
    [1,1,1,1,1,1,1,0,1,0,1,1,1,1,1,1,1,0,1,0],
    [0,0,0,0,0,0,0,0,0,1,0,0,0,0,0,0,0,0,0,1],
    [1,0,1,1,0,0,1,1,0,0,1,0,1,0,1,1,0,1,0,0],
    [0,1,0,0,1,0,0,1,1,0,0,1,0,0,1,0,0,1,1,0],
  ];
  return (
    <View style={{ width: size, height: size / 2 }}>
      {pattern.map((row, r) => (
        <View key={r} style={{ flexDirection: 'row', height: cell }}>
          {row.map((v, c) => (
            <View
              key={c}
              style={{
                width: cell,
                height: cell,
                backgroundColor: v ? Colors.white : 'transparent',
              }}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

function formatDateTime(iso: string) {
  return new Date(iso).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

export default function ETicketScreen() {
  const router = useRouter();
  const { code } = useLocalSearchParams<{ code: string }>();
  const { data: tickets } = useMyTickets();
  const ticket = tickets?.find(t => t.code === code) ?? mockTicket;
  const cancel = useCancelTicket();
  const [confirming, setConfirming] = useState(false);

  const departed = new Date(ticket.departureAt).getTime() <= Date.now();
  const canCancel = ticket.status === 'PAID' && !departed;

  const infoChips = [
    { label: 'Date', value: 'Tue 3' },
    { label: 'Seat', value: String(ticket.seatNumber) },
    { label: 'Bus', value: ticket.busPlate.replace(' ', '\u00A0') },
    { label: 'Gate', value: ticket.gate ?? '–' },
  ];

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.scroll}>

        {/* ── SUCCESS / CANCELLED HEADER ── */}
        {ticket.status === 'CANCELLED' ? (
          <View style={styles.successRow}>
            <View style={[styles.successIcon, { backgroundColor: Colors.errorLight }]}>
              <Icon name="x" size={26} color={Colors.error} />
            </View>
            <View>
              <Text style={styles.successTitle}>Ticket cancelled</Text>
              <Text style={styles.successSub}>This ticket is no longer valid for boarding</Text>
            </View>
          </View>
        ) : (
          <View style={styles.successRow}>
            <View style={styles.successIcon}>
              <Icon name="check" size={26} color={Colors.success} />
            </View>
            <View>
              <Text style={styles.successTitle}>You're booked</Text>
              <Text style={styles.successSub}>
                Paid {(ticket.price + ticket.bookingFee).toLocaleString('fr-FR')} FCFA with MTN MoMo
              </Text>
            </View>
          </View>
        )}

        {/* ── DARK TICKET CARD ── */}
        <View style={styles.ticketCard}>
          {/* Top: agency + VIP */}
          <View style={styles.ticketTopRow}>
            <View style={styles.ticketAgencyRow}>
              <View style={[styles.ticketAgencyAvatar, { backgroundColor: Colors.agencyEV }]}>
                <Text style={styles.ticketAgencyInitials}>{ticket.agency.initials}</Text>
              </View>
              <Text style={styles.ticketAgencyName}>{ticket.agency.name}</Text>
            </View>
            <View style={styles.vipBadge}>
              <Text style={styles.vipBadgeText}>{ticket.busClass}</Text>
            </View>
          </View>

          {/* Times + route */}
          <View style={styles.ticketTimesRow}>
            <View style={styles.ticketTimeBlock}>
              <Text style={styles.ticketTime}>{formatTime(ticket.departureAt)}</Text>
              <Text style={styles.ticketCity}>{ticket.originCity}, {ticket.originBranch}</Text>
            </View>
            {/* Dashed line with bus icon */}
            <View style={styles.ticketRouteLine}>
              <View style={styles.dashedLineLeft} />
              <Icon name="bus" size={18} color="rgba(255,255,255,0.5)" />
              <View style={styles.dashedLineRight} />
            </View>
            <View style={[styles.ticketTimeBlock, { alignItems: 'flex-end' }]}>
              <Text style={[styles.ticketTime, styles.ticketTimeArrival]}>
                {formatTime(ticket.arrivalEta)}
              </Text>
              <Text style={styles.ticketCity}>{ticket.destinationCity}, {ticket.destinationBranch}</Text>
            </View>
          </View>

          {/* Info chips */}
          <View style={styles.infoChips}>
            {infoChips.map(chip => (
              <View key={chip.label} style={styles.chip}>
                <Text style={styles.chipLabel}>{chip.label}</Text>
                <Text style={styles.chipValue}>{chip.value}</Text>
              </View>
            ))}
          </View>

          {/* Dashed separator with notches */}
          <View style={styles.ticketSeparator}>
            <View style={styles.notchLeft} />
            <View style={styles.dashedSep} />
            <View style={styles.notchRight} />
          </View>

          {/* QR + passenger info */}
          <View style={styles.ticketBottom}>
            <View style={styles.qrBox}>
              <QRCode size={160} />
            </View>
            <View style={styles.ticketPassengerInfo}>
              <Text style={styles.passengerLabel}>Passenger</Text>
              <Text style={styles.passengerName}>{ticket.passengerName}</Text>
              <Text style={[styles.passengerLabel, { marginTop: 12 }]}>Ticket</Text>
              <Text style={styles.ticketCode}>{ticket.code}</Text>
              <Text style={styles.boardingWarning}>
                Boarding closes {formatTime(ticket.boardingClosesAt)}
              </Text>
            </View>
          </View>
        </View>

        {/* ── ACTION BUTTONS ── */}
        <View style={styles.actionRow}>
          <TouchableOpacity style={styles.actionBtn}>
            <Icon name="cal" size={18} color={Colors.inkSecondary} />
            <Text style={styles.actionBtnText}>Add to calendar</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionBtn}>
            <Icon name="send" size={18} color={Colors.inkSecondary} />
            <Text style={styles.actionBtnText}>Share ticket</Text>
          </TouchableOpacity>
        </View>

        <Text style={styles.offlineHint}>
          Show this QR to the conductor. It works offline. On the day you can follow your bus live.
        </Text>

        {/* ── CANCEL ── */}
        {canCancel ? (
          <TouchableOpacity style={styles.cancelLink} onPress={() => setConfirming(true)}>
            <Text style={styles.cancelLinkText}>Cancel ticket</Text>
          </TouchableOpacity>
        ) : ticket.status !== 'CANCELLED' ? (
          <Text style={styles.cancelClosedHint}>
            {departed ? 'Boarding closed: this ticket can no longer be cancelled.' : ''}
          </Text>
        ) : null}

        <View style={{ height: 100 }} />
      </ScrollView>

      {/* ── DARK FLOATING TAB BAR ── */}
      <View style={styles.tabBar}>
        {(
          [
            { icon: 'home', label: 'Home', route: '/(customer)/(tabs)/', active: false },
            { icon: 'ticket', label: 'Trips', route: '/(customer)/(tabs)/trips', active: true },
            { icon: 'parcelBox', label: 'Parcels', route: '/(customer)/(tabs)/parcels', active: false },
            { icon: 'user', label: 'Profile', route: '/(customer)/(tabs)/profile', active: false },
          ] satisfies { icon: IconName; label: string; route: string; active: boolean }[]
        ).map(tab => (
          <TouchableOpacity
            key={tab.label}
            style={[styles.tabItem, tab.active && styles.tabItemActive]}
            onPress={() => router.replace(tab.route as Parameters<typeof router.replace>[0])}
          >
            <Icon name={tab.icon} size={tab.active ? 18 : 22} color={tab.active ? Colors.navy : Colors.white} />
            {tab.active && <Text style={styles.tabLabel}>{tab.label}</Text>}
          </TouchableOpacity>
        ))}
      </View>

      {/* ── CANCEL CONFIRMATION SHEET ── */}
      {confirming && (
        <View style={styles.sheetOverlay}>
          <View style={styles.sheet}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Cancel this ticket?</Text>
            <Text style={styles.sheetBody}>
              Your seat on {ticket.originCity} → {ticket.destinationCity}, {formatDateTime(ticket.departureAt)}, will be released.
              {ticket.payment.method === 'CASH'
                ? ' This was paid in cash, so refund it at the counter.'
                : ` ${(ticket.price + ticket.bookingFee).toLocaleString('fr-FR')} FCFA will be refunded to your ${ticket.payment.method === 'MTN_MOMO' ? 'MTN MoMo' : 'Orange Money'} number.`}
            </Text>
            {cancel.isError && <Text style={styles.sheetError}>Could not cancel this ticket. Try again.</Text>}
            <Button
              title="Yes, cancel my ticket"
              variant="danger"
              loading={cancel.isPending}
              onPress={() =>
                cancel.mutate(
                  { ticketId: ticket.id },
                  { onSuccess: () => setConfirming(false) },
                )
              }
              style={{ marginTop: 16 }}
            />
            <TouchableOpacity style={styles.sheetKeep} onPress={() => setConfirming(false)} disabled={cancel.isPending}>
              <Text style={styles.sheetKeepText}>Keep my ticket</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: Colors.background },
  scroll: { padding: 20 },

  successRow: { flexDirection: 'row', alignItems: 'center', gap: 16, marginBottom: 20 },
  successIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: Colors.successBg, alignItems: 'center', justifyContent: 'center' },
  successTitle: { fontSize: 24, fontWeight: '800', color: Colors.ink },
  successSub: { fontSize: 14, color: Colors.inkSecondary, marginTop: 2 },

  ticketCard: { backgroundColor: Colors.navy, borderRadius: 20, padding: 20, marginBottom: 16 },

  ticketTopRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 },
  ticketAgencyRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  ticketAgencyAvatar: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  ticketAgencyInitials: { fontSize: 13, fontWeight: '800', color: Colors.navy },
  ticketAgencyName: { fontSize: 16, fontWeight: '700', color: Colors.white },
  vipBadge: { backgroundColor: Colors.orange, paddingHorizontal: 14, paddingVertical: 5, borderRadius: 20 },
  vipBadgeText: { fontSize: 13, fontWeight: '800', color: Colors.navy },

  ticketTimesRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16 },
  ticketTimeBlock: { flex: 1 },
  ticketTime: { fontSize: 36, fontWeight: '900', color: Colors.white, letterSpacing: -1 },
  ticketTimeArrival: { color: 'rgba(255,255,255,0.5)' },
  ticketCity: { fontSize: 12, color: 'rgba(255,255,255,0.6)', marginTop: 4 },
  ticketRouteLine: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 4 },
  dashedLineLeft: { flex: 1, height: 1, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.2)', borderStyle: 'dashed' },
  dashedLineRight: { flex: 1, height: 1, borderTopWidth: 1, borderTopColor: 'rgba(255,255,255,0.2)', borderStyle: 'dashed' },

  infoChips: { flexDirection: 'row', gap: 8, marginBottom: 20 },
  chip: { flex: 1, backgroundColor: Colors.navyCard, borderRadius: 10, padding: 10 },
  chipLabel: { fontSize: 11, color: 'rgba(255,255,255,0.5)', marginBottom: 4 },
  chipValue: { fontSize: 15, fontWeight: '700', color: Colors.white },

  ticketSeparator: { flexDirection: 'row', alignItems: 'center', marginBottom: 20, marginHorizontal: -20 },
  notchLeft: { width: 16, height: 16, borderRadius: 8, backgroundColor: Colors.background },
  dashedSep: { flex: 1, borderTopWidth: 1.5, borderTopColor: 'rgba(255,255,255,0.15)', borderStyle: 'dashed' },
  notchRight: { width: 16, height: 16, borderRadius: 8, backgroundColor: Colors.background },

  ticketBottom: { flexDirection: 'row', gap: 16, alignItems: 'center' },
  qrBox: { backgroundColor: Colors.navy, padding: 8, borderRadius: 12, borderWidth: 2, borderColor: 'rgba(255,255,255,0.15)' },
  ticketPassengerInfo: { flex: 1 },
  passengerLabel: { fontSize: 12, color: 'rgba(255,255,255,0.5)' },
  passengerName: { fontSize: 18, fontWeight: '800', color: Colors.white, marginTop: 2 },
  ticketCode: { fontSize: 18, fontWeight: '800', color: Colors.white, marginTop: 2 },
  boardingWarning: { fontSize: 13, color: Colors.orange, fontWeight: '600', marginTop: 8 },

  actionRow: { flexDirection: 'row', gap: 12, marginBottom: 16 },
  actionBtn: {
    flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8,
    backgroundColor: Colors.surface, borderRadius: 14, paddingVertical: 16,
  },
  actionBtnText: { fontSize: 14, fontWeight: '600', color: Colors.ink },

  offlineHint: { fontSize: 13, color: Colors.inkSecondary, textAlign: 'center', lineHeight: 20 },

  cancelLink: { marginTop: 16, alignItems: 'center', paddingVertical: 8 },
  cancelLinkText: { fontSize: 14, fontWeight: '700', color: Colors.error },
  cancelClosedHint: { marginTop: 16, fontSize: 13, color: Colors.inkMuted, textAlign: 'center' },

  sheetOverlay: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: Colors.overlay, justifyContent: 'flex-end' },
  sheet: { backgroundColor: Colors.surface, borderTopLeftRadius: 28, borderTopRightRadius: 28, padding: 20, paddingBottom: 36 },
  sheetHandle: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: Colors.border, marginBottom: 16 },
  sheetTitle: { fontSize: 19, fontWeight: '800', color: Colors.ink },
  sheetBody: { fontSize: 14, color: Colors.inkSecondary, marginTop: 8, lineHeight: 20 },
  sheetError: { fontSize: 13, color: Colors.error, marginTop: 10, textAlign: 'center' },
  sheetKeep: { alignItems: 'center', paddingVertical: 14 },
  sheetKeepText: { fontSize: 14, fontWeight: '700', color: Colors.ink },

  // Inline tab bar (matches the dark pill design)
  tabBar: {
    position: 'absolute', bottom: 24, left: 16, right: 16,
    backgroundColor: Colors.navy, borderRadius: 36, height: 68,
    flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8,
  },
  tabItem: { flex: 1, alignItems: 'center', justifyContent: 'center', height: 52, borderRadius: 26 },
  tabItemActive: { backgroundColor: Colors.orange, flexDirection: 'row', gap: 6, paddingHorizontal: 12 },
  tabLabel: { fontSize: 14, fontWeight: '700', color: Colors.navy },
});
