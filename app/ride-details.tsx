import { useState, useEffect, useRef } from 'react';
import {
  View,
  Text,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  Alert,
  ActivityIndicator,
} from 'react-native';
import { useAuth } from '../src/context/AuthContext';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { getRide } from '../src/services/api';
import { useRideOfferRedirect } from '../src/hooks/useRideOfferRedirect';
import { devLog } from '../src/config/security';
import { useTranslation } from '../src/hooks/useTranslation';
import { Ionicons } from '@expo/vector-icons';
import { colors, shadows } from '../src/theme';
import * as Linking from 'expo-linking';
import { buildGoogleMapsDirectionsUrl, isValidCoordinate } from '../src/utils/navigation-link';

export default function RideDetailsScreen() {
  const { authState } = useAuth();
  const router = useRouter();
  const { id } = useLocalSearchParams();
  const { t, getCurrentLanguage } = useTranslation();
  const [ride, setRide] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const navLockRef = useRef(false);

  useRideOfferRedirect(true);

  useEffect(() => {
    const rideId = id as string;

    if (rideId) {
      loadRideDetails(rideId);
    }
  }, []);

  const loadRideDetails = async (rideId: string) => {
    if (!authState.token) return;

    setLoading(true);
    try {
      const response = await getRide(rideId, authState.token);
      if (response.ok && response.data) {
        setRide(response.data);
      } else {
        Alert.alert(t('error'), t('ride_details_load_failed'));
        router.back();
      }
    } catch (error) {
      devLog('Error loading ride details:', error);
      Alert.alert(t('error'), t('ride_details_load_failed'));
      router.back();
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (dateString?: string | null) => {
    if (!dateString) return t('not_available');
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return t('not_available');
    const locale =
      getCurrentLanguage() === 'ar' ? 'ar' : getCurrentLanguage() === 'da' ? 'da-DK' : 'en-GB';
    return date.toLocaleDateString(locale, {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  const formatTime = (dateString?: string | null) => {
    if (!dateString) return t('not_available');
    const date = new Date(dateString);
    if (Number.isNaN(date.getTime())) return t('not_available');
    const locale =
      getCurrentLanguage() === 'ar' ? 'ar' : getCurrentLanguage() === 'da' ? 'da-DK' : 'en-GB';
    return date.toLocaleTimeString(locale, {
      hour: '2-digit',
      minute: '2-digit',
    });
  };

  const getRideStatusLabel = (status?: string | null) => {
    const normalizedStatus = String(status || '').toLowerCase();
    if (normalizedStatus === 'completed') return t('ride_status_completed');
    if (normalizedStatus === 'pending') return t('ride_status_pending');
    if (normalizedStatus === 'cancelled' || normalizedStatus === 'canceled')
      return t('ride_status_cancelled');
    return status || t('not_available');
  };

  // المبلغ الفعلي الموحد: نفس معادلة صفحة التاريخ والخادم (السعر النهائي
  // المعتمد أولاً ثم التقديري).
  const resolveRideAmount = (): number => {
    const ore = Number(ride?.finalPriceOre);
    if (Number.isFinite(ore) && ore > 0) return ore / 100;
    return Number(ride?.price ?? 0);
  };

  const goBack = () => {
    router.back();
  };

  const openNavigation = (destination?: unknown, fallbackAddress?: string) => {
    if (navLockRef.current) return;

    const dest = isValidCoordinate(destination)
      ? destination
      : { address: (fallbackAddress || '').trim() };

    const result = buildGoogleMapsDirectionsUrl(dest);
    if (!result.ok) {
      Alert.alert(t('error'), t('nav_no_destination'));
      return;
    }

    navLockRef.current = true;
    setTimeout(() => {
      navLockRef.current = false;
    }, 1500);

    Linking.openURL(result.url).catch(() => {
      Alert.alert(t('error'), t('nav_open_failed'));
    });
  };

  const getStatusMeta = (status?: string | null) => {
    switch (String(status || '').toLowerCase()) {
      case 'completed':
        return {
          badgeStyle: styles.statusBadgeCompleted,
          dotStyle: styles.statusDotCompleted,
          textStyle: styles.statusTextCompleted,
          icon: 'checkmark-circle-outline' as const,
        };
      case 'cancelled':
      case 'canceled':
        return {
          badgeStyle: styles.statusBadgeCanceled,
          dotStyle: styles.statusDotCanceled,
          textStyle: styles.statusTextCanceled,
          icon: 'close-circle-outline' as const,
        };
      default:
        return {
          badgeStyle: styles.statusBadgePending,
          dotStyle: styles.statusDotPending,
          textStyle: styles.statusTextPending,
          icon: 'time-outline' as const,
        };
    }
  };

  const statusMeta = getStatusMeta(ride?.status);

  const renderHeader = (title: string) => (
    <View style={styles.header}>
      <TouchableOpacity style={styles.backButton} onPress={goBack}>
        <Ionicons name="chevron-back" size={20} color={colors.primary[600]} />
      </TouchableOpacity>
      <Text style={styles.headerTitle}>{title}</Text>
    </View>
  );

  if (loading) {
    return (
      <View style={styles.container}>
        {renderHeader(t('ride_details'))}
        <View style={styles.centerState}>
          <ActivityIndicator size="large" color={colors.primary[500]} />
          <Text style={styles.centerStateText}>{t('ride_details_loading')}</Text>
        </View>
      </View>
    );
  }

  if (!ride) {
    return (
      <View style={styles.container}>
        {renderHeader(t('ride_details'))}
        <View style={styles.centerState}>
          <Ionicons name="car-sport-outline" size={36} color={colors.danger[300]} />
          <Text style={styles.centerStateText}>{t('ride_not_found')}</Text>
        </View>
      </View>
    );
  }

  const isCanceled =
    String(ride.status || '').toLowerCase() === 'canceled' ||
    String(ride.status || '').toLowerCase() === 'cancelled';

  return (
    <View style={styles.container}>
      {renderHeader(t('ride_details'))}

      <ScrollView style={styles.scrollView} contentContainerStyle={styles.scrollContent}>
        {/* ── بطاقة البطل: الحالة + المبلغ ── */}
        <View style={styles.heroCard}>
          <View style={[styles.statusBadge, statusMeta.badgeStyle]}>
            <View style={[styles.statusDot, statusMeta.dotStyle]} />
            <Text style={[styles.statusText, statusMeta.textStyle]}>
              {getRideStatusLabel(ride.status)}
            </Text>
          </View>

          <Text style={styles.heroRideId}>#{ride.id}</Text>
          <Text style={styles.heroAmount}>
            {resolveRideAmount().toLocaleString(undefined, { maximumFractionDigits: 2 })}
            <Text style={styles.heroCurrency}> DKK</Text>
          </Text>

          <View style={styles.chipsRow}>
            <View style={styles.chip}>
              <Ionicons name="calendar-outline" size={13} color={colors.light.textSecondary} />
              <Text style={styles.chipText}>{formatDate(ride.pickupTime || ride.createdAt)}</Text>
            </View>
            <View style={styles.chip}>
              <Ionicons name="time-outline" size={13} color={colors.light.textSecondary} />
              <Text style={styles.chipText}>{formatTime(ride.pickupTime || ride.createdAt)}</Text>
            </View>
            {ride.distanceKm != null ? (
              <View style={styles.chip}>
                <Ionicons name="map-outline" size={13} color={colors.light.textSecondary} />
                <Text style={styles.chipText}>
                  {Number(ride.distanceKm).toFixed(1)} {t('kilometers_short')}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* ── المسار ── */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{t('route_information')}</Text>

          <View style={styles.timeline}>
            <View style={styles.timelineRow}>
              <View style={styles.timelineIconWrap}>
                <Ionicons name="radio-button-on" size={13} color={colors.success[500]} />
              </View>
              <View style={styles.timelineText}>
                <Text style={styles.timelineLabel}>{t('pickup')}</Text>
                <Text style={styles.timelineValue}>{ride.pickupAddress || t('not_available')}</Text>
              </View>
            </View>

            {ride.stopAddress ? (
              <View style={styles.timelineRow}>
                <View style={styles.timelineIconWrap}>
                  <Ionicons name="pause" size={13} color={colors.warning[500]} />
                </View>
                <View style={styles.timelineText}>
                  <Text style={styles.timelineLabel}>{t('stop')}</Text>
                  <Text style={styles.timelineValue}>{ride.stopAddress}</Text>
                </View>
              </View>
            ) : null}

            <View style={styles.timelineRow}>
              <View style={styles.timelineIconWrap}>
                <Ionicons name="location" size={13} color={colors.danger[500]} />
              </View>
              <View style={styles.timelineText}>
                <Text style={styles.timelineLabel}>{t('dropoff')}</Text>
                <Text style={styles.timelineValue}>
                  {ride.dropoffAddress || t('not_available')}
                </Text>
              </View>
            </View>
          </View>

          <View style={styles.navButtonsRow}>
            <TouchableOpacity
              style={styles.navButton}
              activeOpacity={0.85}
              onPress={() => openNavigation(ride.startLatLon, ride.pickupAddress)}
            >
              <Ionicons name="navigate-outline" size={16} color="#ffffff" />
              <Text style={styles.navButtonText}>{t('navigate_to_pickup')}</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={styles.navButton}
              activeOpacity={0.85}
              onPress={() => openNavigation(ride.endLatLon, ride.dropoffAddress)}
            >
              <Ionicons name="navigate-outline" size={16} color="#ffffff" />
              <Text style={styles.navButtonText}>{t('navigate_to_dropoff')}</Text>
            </TouchableOpacity>
          </View>
        </View>

        {/* ── المركبة والدفع ── */}
        <View style={styles.card}>
          <Text style={styles.sectionTitle}>{t('ride_info')}</Text>

          <View style={styles.infoRow}>
            <View style={styles.infoItem}>
              <Ionicons name="car-sport-outline" size={18} color={colors.primary[500]} />
              <Text style={styles.infoLabel}>{t('vehicle_type')}</Text>
              <Text style={styles.infoValue}>
                {ride.vehicleTypeName || ride.vehicleType?.title || t('not_available')}
              </Text>
            </View>
            <View style={styles.infoItem}>
              <Ionicons name="card-outline" size={18} color={colors.primary[500]} />
              <Text style={styles.infoLabel}>{t('payment')}</Text>
              <Text style={styles.infoValue}>{ride.paymentMethod || t('cash')}</Text>
            </View>
          </View>

          {ride.riderName ? (
            <View style={styles.infoRow}>
              <View style={styles.infoItem}>
                <Ionicons name="person-outline" size={18} color={colors.primary[500]} />
                <Text style={styles.infoLabel}>{t('rider')}</Text>
                <Text style={styles.infoValue}>{ride.riderName}</Text>
              </View>
            </View>
          ) : null}
        </View>

        {/* ── العميل ── */}
        {ride.user && (ride.user.firstName || ride.user.phone) ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>{t('customer_information')}</Text>
            <View style={styles.customerInfo}>
              <View style={styles.customerAvatar}>
                <Text style={styles.avatarText}>
                  {(ride.user.firstName || '?').charAt(0).toUpperCase()}
                </Text>
              </View>
              <View style={styles.customerDetails}>
                <Text style={styles.customerName}>
                  {[ride.user.firstName, ride.user.lastName].filter(Boolean).join(' ') ||
                    t('not_available')}
                </Text>
                {ride.user.phone ? (
                  <View style={styles.phoneRow}>
                    <Ionicons name="call-outline" size={13} color={colors.light.textSecondary} />
                    <Text style={styles.customerPhone}>{ride.user.phone}</Text>
                  </View>
                ) : null}
              </View>
            </View>
          </View>
        ) : null}

        {/* ── تفاصيل إضافية ── */}
        <View style={[styles.card, styles.lastCard]}>
          <Text style={styles.sectionTitle}>{t('additional_details')}</Text>

          {ride.acceptedAt ? (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{t('accepted_time')}</Text>
              <Text style={styles.detailValue}>
                {formatDate(ride.acceptedAt)} • {formatTime(ride.acceptedAt)}
              </Text>
            </View>
          ) : null}

          {ride.pickedAt ? (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{t('pickup_time')}</Text>
              <Text style={styles.detailValue}>
                {formatDate(ride.pickedAt)} • {formatTime(ride.pickedAt)}
              </Text>
            </View>
          ) : null}

          {ride.droppedAt ? (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{t('dropoff_time')}</Text>
              <Text style={styles.detailValue}>
                {formatDate(ride.droppedAt)} • {formatTime(ride.droppedAt)}
              </Text>
            </View>
          ) : null}

          {ride.durationMin != null ? (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{t('estimated_time')}</Text>
              <Text style={styles.detailValue}>
                {ride.durationMin} {t('minutes')}
              </Text>
            </View>
          ) : null}

          {ride.notes ? (
            <View style={styles.detailRow}>
              <Text style={styles.detailLabel}>{t('notes')}</Text>
              <Text style={styles.detailValue}>{ride.notes}</Text>
            </View>
          ) : null}

          {isCanceled && (ride.cancellationReason || ride.canceledBy) ? (
            <View style={styles.cancellationDetails}>
              <View style={styles.cancellationTitleRow}>
                <Ionicons name="alert-circle-outline" size={15} color={colors.danger[700]} />
                <Text style={styles.cancellationTitle}>{t('cancellation_details')}</Text>
              </View>
              {ride.cancellationReason ? (
                <Text style={styles.cancellationText}>
                  {t('cancellation_reason')}: {t(ride.cancellationReason)}
                </Text>
              ) : null}
              {ride.canceledBy ? (
                <Text style={styles.cancellationText}>
                  {t('canceled_by')}: {t(`canceled_by_${String(ride.canceledBy).toLowerCase()}`)}
                </Text>
              ) : null}
            </View>
          ) : null}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.light.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 12,
    backgroundColor: colors.light.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.light.border,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: colors.primary[50],
    justifyContent: 'center',
    alignItems: 'center',
  },
  headerTitle: {
    flex: 1,
    textAlign: 'center',
    fontSize: 18,
    fontWeight: '800',
    color: colors.light.text,
    marginHorizontal: 12,
  },
  centerState: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    gap: 12,
  },
  centerStateText: {
    fontSize: 15,
    color: colors.light.textSecondary,
    fontWeight: '600',
  },
  scrollView: {
    flex: 1,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  heroCard: {
    backgroundColor: colors.light.surface,
    borderRadius: 20,
    padding: 18,
    marginBottom: 14,
    alignItems: 'center',
    ...shadows.md,
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 5,
    marginBottom: 12,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
  },
  statusDotCompleted: { backgroundColor: colors.success[500] },
  statusDotCanceled: { backgroundColor: colors.danger[500] },
  statusDotPending: { backgroundColor: colors.warning[500] },
  statusBadgeCompleted: { backgroundColor: colors.success[50] },
  statusBadgeCanceled: { backgroundColor: colors.danger[50] },
  statusBadgePending: { backgroundColor: colors.warning[50] },
  statusText: {
    fontSize: 13,
    fontWeight: '800',
  },
  statusTextCompleted: { color: colors.success[700] },
  statusTextCanceled: { color: colors.danger[700] },
  statusTextPending: { color: colors.warning[700] },
  heroRideId: {
    fontSize: 13,
    color: colors.light.textTertiary,
    fontWeight: '700',
    marginBottom: 6,
  },
  heroAmount: {
    fontSize: 32,
    fontWeight: '800',
    color: colors.success[700],
    marginBottom: 14,
  },
  heroCurrency: {
    fontSize: 16,
    fontWeight: '700',
    color: colors.light.textSecondary,
  },
  chipsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: colors.light.surfaceVariant,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  chipText: {
    fontSize: 12,
    color: colors.light.textSecondary,
    fontWeight: '600',
  },
  card: {
    backgroundColor: colors.light.surface,
    borderRadius: 20,
    padding: 18,
    marginBottom: 14,
    ...shadows.base,
  },
  lastCard: {
    marginBottom: 0,
  },
  sectionTitle: {
    fontSize: 15,
    fontWeight: '800',
    color: colors.light.text,
    marginBottom: 14,
  },
  timeline: {
    borderLeftWidth: 2,
    borderLeftColor: colors.light.border,
    paddingLeft: 14,
  },
  timelineRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    marginBottom: 14,
  },
  timelineIconWrap: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.light.surfaceVariant,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 10,
  },
  timelineText: {
    flex: 1,
  },
  timelineLabel: {
    fontSize: 11,
    color: colors.light.textTertiary,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginBottom: 2,
  },
  timelineValue: {
    fontSize: 14,
    color: colors.light.text,
    fontWeight: '500',
    lineHeight: 20,
  },
  navButtonsRow: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 16,
  },
  navButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: colors.primary[500],
    borderRadius: 12,
    paddingVertical: 12,
  },
  navButtonText: {
    color: '#ffffff',
    fontSize: 14,
    fontWeight: '800',
  },
  infoRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 16,
  },
  infoItem: {
    flex: 1,
    marginRight: 10,
  },
  infoLabel: {
    fontSize: 11,
    color: colors.light.textTertiary,
    fontWeight: '700',
    textTransform: 'uppercase',
    marginTop: 4,
    marginBottom: 2,
  },
  infoValue: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.light.text,
  },
  customerInfo: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  customerAvatar: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: colors.primary[500],
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 14,
  },
  avatarText: {
    fontSize: 20,
    fontWeight: '800',
    color: '#ffffff',
  },
  customerDetails: {
    flex: 1,
  },
  customerName: {
    fontSize: 16,
    fontWeight: '800',
    color: colors.light.text,
    marginBottom: 3,
  },
  phoneRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  customerPhone: {
    fontSize: 13,
    color: colors.light.textSecondary,
    fontWeight: '600',
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: colors.light.borderLight,
  },
  detailLabel: {
    fontSize: 13,
    color: colors.light.textSecondary,
    fontWeight: '600',
  },
  detailValue: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.light.text,
    flexShrink: 1,
    textAlign: 'right',
  },
  cancellationDetails: {
    marginTop: 14,
    backgroundColor: colors.danger[50],
    borderColor: colors.danger[100],
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  cancellationTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  cancellationTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: colors.danger[700],
  },
  cancellationText: {
    fontSize: 12,
    color: colors.danger[700],
    marginBottom: 2,
  },
});
