import io, { Socket } from 'socket.io-client';
import { jwtDecode } from 'jwt-decode';
import * as Location from 'expo-location';
import { getApiBaseUrl } from '../config/network';
import { devLog, devWarn } from '../config/security';
import type {
  DriverStatusUpdatePayload,
  RideOfferPayload,
  RideOfferTimeoutPayload,
  RideOfferRejectedPayload,
  RideAcceptedPayload,
  RideAcceptFailedPayload,
  ScheduledOfferResultPayload,
  ScheduledOfferAcknowledgedPayload,
  ScheduledUpcomingOffersUpdatePayload,
  RideCancelledPayload,
  PickupProximityPayload,
  PickupCountdownExpiredPayload,
  ScheduledLateWarningPayload,
  RideProposalPayload,
  RideProposalTimeoutPayload,
  RideProposalRejectedPayload,
  RideProposalCancelledPayload,
  OpenRidesUpdatePayload,
  ChainRideOfferPayload,
  CustomerLocationUpdatePayload,
  CustomerLocationClearedPayload,
} from '../types/socket';

export type { ScheduledUpcomingOffersUpdatePayload };

const API_BASE_URL = getApiBaseUrl();

let socket: Socket | null = null;

let locationInterval: ReturnType<typeof setTimeout> | null = null;
let reconnectTimeout: ReturnType<typeof setTimeout> | null = null;
let isReconnecting = false;
let shouldReconnect = true;

let locationUpdateMode: 'idle' | 'active' = 'idle';
let trackedDriverId: number | null = null;
let lastSentLocation: { lat: number; lng: number } | null = null;
let locationTickInFlight = false;

const LOCATION_ACTIVE_INTERVAL_MS = 5000;
const LOCATION_IDLE_INTERVAL_MS = 30000;
const LOCATION_MIN_DISTANCE_METERS: Record<'idle' | 'active', number> = {
  active: 5,
  idle: 15,
};

const RECONNECT_BASE_DELAY = 1000;
const RECONNECT_MAX_DELAY = 10000;
let reconnectAttempts = 0;

let currentToken: string | null = null;
let currentVehicleTypeId = 1;
let currentJoinLocation: { lat: number; lng: number } | undefined;

type SocketListener = (...args: unknown[]) => void;
const persistentListeners = new Map<string, Set<SocketListener>>();

const addPersistentListener = (event: string, callback: SocketListener) => {
  let listeners = persistentListeners.get(event);
  if (!listeners) {
    listeners = new Set<SocketListener>();
    persistentListeners.set(event, listeners);
  }

  if (!listeners.has(callback)) {
    listeners.add(callback);
    if (socket) {
      socket.on(event, callback as (...args: unknown[]) => void);
    }
  }
};

const removePersistentListener = (event: string, callback?: SocketListener) => {
  const listeners = persistentListeners.get(event);

  if (!listeners) {
    if (socket) {
      socket.off(event);
    }
    return;
  }

  if (callback) {
    listeners.delete(callback);
    if (socket) {
      socket.off(event, callback as (...args: unknown[]) => void);
    }
    if (listeners.size === 0) {
      persistentListeners.delete(event);
    }
    return;
  }

  if (socket) {
    listeners.forEach((cb) => socket?.off(event, cb as (...args: unknown[]) => void));
    socket.off(event);
  }
  persistentListeners.delete(event);
};

const attachPersistentListeners = (targetSocket: Socket) => {
  persistentListeners.forEach((listeners, event) => {
    listeners.forEach((callback) => {
      targetSocket.on(event, callback as any);
    });
  });
};

const stopLocationUpdates = () => {
  if (locationInterval) {
    clearTimeout(locationInterval);
    locationInterval = null;
  }
};

function haversineMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (v: number) => (v * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + sinDLng * sinDLng * Math.cos(lat1) * Math.cos(lat2);
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

const sendLocationTick = async (driverId: number) => {
  if (locationTickInFlight) return;
  locationTickInFlight = true;
  try {
    const location = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
    const locationData = {
      lat: location.coords.latitude,
      lng: location.coords.longitude,
    };

    const minDistance = LOCATION_MIN_DISTANCE_METERS[locationUpdateMode];
    if (lastSentLocation && haversineMeters(lastSentLocation, locationData) < minDistance) {
      return;
    }

    if (socket && socket.connected) {
      lastSentLocation = locationData;
      socket.emit('updateLocation', { driverId, location: locationData });
      devLog('Location updated via socket');
    }
  } catch (error) {
    devWarn('Error updating location via socket:', error);
  } finally {
    locationTickInFlight = false;
  }
};

const getLocationIntervalMs = () =>
  locationUpdateMode === 'active' ? LOCATION_ACTIVE_INTERVAL_MS : LOCATION_IDLE_INTERVAL_MS;

const startLocationUpdates = (driverId: number) => {
  stopLocationUpdates();
  trackedDriverId = driverId;
  lastSentLocation = null;

  const tick = async () => {
    if (trackedDriverId !== driverId || !shouldReconnect) return;
    await sendLocationTick(driverId);
    if (trackedDriverId !== driverId || !shouldReconnect) return;
    locationInterval = setTimeout(tick, getLocationIntervalMs());
  };

  locationInterval = setTimeout(tick, getLocationIntervalMs());
};

export const setLocationUpdateMode = (mode: 'idle' | 'active') => {
  if (locationUpdateMode === mode) return;
  locationUpdateMode = mode;
  if (trackedDriverId != null) {
    startLocationUpdates(trackedDriverId);
  }
};

const joinDriverRoom = () => {
  if (!socket || !currentToken) return;

  try {
    const decoded: any = jwtDecode(currentToken);
    const driverId = Number(decoded?.driverId ?? decoded?.id);

    if (!Number.isFinite(driverId) || driverId <= 0) {
      devWarn('driverId not found in token payload');
      return;
    }

    socket.emit('join', {
      driverId,
      vehicleTypeId: currentVehicleTypeId,
      location: currentJoinLocation,
    });

    devLog('Joined driver room:', driverId, 'with vehicle type:', currentVehicleTypeId);
    startLocationUpdates(driverId);
  } catch (error) {
    devWarn('Error decoding token for socket join:', error);
  }
};

const scheduleReconnect = () => {
  if (!shouldReconnect || !currentToken) return;
  if (isReconnecting) return;

  isReconnecting = true;
  reconnectAttempts += 1;

  const delay = Math.min(RECONNECT_BASE_DELAY * reconnectAttempts, RECONNECT_MAX_DELAY);

  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
  }

  reconnectTimeout = setTimeout(() => {
    isReconnecting = false;

    if (!shouldReconnect || !currentToken) return;

    devLog(`Reconnecting socket (attempt ${reconnectAttempts})...`);

    if (!socket) {
      // سيتم إنشاء السوكيت من connectSocket لاحقاً
      connectSocket(currentToken, currentVehicleTypeId, currentJoinLocation);
      return;
    }

    socket.auth = { token: currentToken } as any;
    if (!socket.connected) {
      socket.connect();
    }
  }, delay);
};

const createSocket = () => {
  if (!currentToken) {
    throw new Error('Cannot create socket without token');
  }

  // Protocol (ws:// or wss://) is determined by the API URL protocol
  const wsUrl = API_BASE_URL.replace(/^https?/, (match) => (match === 'https' ? 'wss' : 'ws'));
  if (wsUrl.startsWith('ws://') && !__DEV__) {
    throw new Error(
      'Insecure WebSocket (ws://) is not allowed in production. Use an HTTPS API URL.',
    );
  }

  const newSocket = io(wsUrl, {
    auth: { token: currentToken },
    transports: ['websocket'],
    reconnection: false,
  });

  attachPersistentListeners(newSocket);

  newSocket.on('connect', () => {
    devLog('Socket connected successfully');
    reconnectAttempts = 0;
    isReconnecting = false;

    if (reconnectTimeout) {
      clearTimeout(reconnectTimeout);
      reconnectTimeout = null;
    }

    joinDriverRoom();
  });

  newSocket.on('connect_error', (err) => {
    devWarn('Socket connect_error:', err?.message || err);
    scheduleReconnect();
  });

  newSocket.on('disconnect', (reason) => {
    devLog('Disconnected from socket:', reason);
    stopLocationUpdates();

    if (shouldReconnect && reason !== 'io client disconnect') {
      scheduleReconnect();
    }
  });

  socket = newSocket;
  return newSocket;
};

export const connectSocket = (
  token: string,
  vehicleTypeId: number = 1,
  location?: { lat: number; lng: number },
): Socket => {
  currentToken = token;
  currentVehicleTypeId = vehicleTypeId;
  currentJoinLocation = location;
  shouldReconnect = true;

  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
    reconnectTimeout = null;
  }

  if (!socket) {
    return createSocket();
  }

  socket.auth = { token } as any;

  if (socket.connected) {
    joinDriverRoom();
  } else {
    socket.connect();
  }

  return socket;
};

export const onDriverStatusUpdate = (callback: (data: DriverStatusUpdatePayload) => void) => {
  addPersistentListener('driverStatusUpdate', callback as SocketListener);
};

export const offDriverStatusUpdate = () => {
  removePersistentListener('driverStatusUpdate');
};

export const ensureSocketConnected = (): void => {
  if (!currentToken) return;

  shouldReconnect = true;
  reconnectAttempts = 0;
  isReconnecting = false;

  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
    reconnectTimeout = null;
  }

  if (!socket) {
    connectSocket(currentToken, currentVehicleTypeId, currentJoinLocation);
    return;
  }

  if (socket.connected) {
    joinDriverRoom();
    return;
  }

  socket.auth = { token: currentToken } as any;
  socket.connect();
};

export const disconnectSocket = () => {
  shouldReconnect = false;
  isReconnecting = false;
  reconnectAttempts = 0;
  currentToken = null;
  currentJoinLocation = undefined;

  if (reconnectTimeout) {
    clearTimeout(reconnectTimeout);
    reconnectTimeout = null;
  }

  stopLocationUpdates();
  trackedDriverId = null;
  lastSentLocation = null;

  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }

  persistentListeners.clear();
};

export const acceptRide = (rideId: number) => {
  if (socket) {
    socket.emit('acceptRide', { rideId });
  }
};

export const rejectRide = (rideId: number) => {
  if (socket) {
    socket.emit('rejectRide', { rideId });
  }
};

export const acceptChainRide = (rideId: number) => {
  if (socket) {
    socket.emit('acceptChainRide', { rideId });
  }
};

export const updateLocation = (location: { lat: number; lng: number }) => {
  if (socket) {
    socket.emit('updateLocation', { location });
  }
};

export const onRideAccepted = (callback: (data: RideAcceptedPayload) => void) => {
  addPersistentListener('rideAccepted', callback as SocketListener);
};

export const onRideAcceptFailed = (callback: (data: RideAcceptFailedPayload) => void) => {
  addPersistentListener('rideAcceptFailed', callback as SocketListener);
};

export const onRideOffer = (callback: (data: RideOfferPayload) => void) => {
  addPersistentListener('rideOffer', callback as SocketListener);
};

export const offRideOffer = (callback?: (data: RideOfferPayload) => void) => {
  removePersistentListener('rideOffer', callback as SocketListener | undefined);
};

export const onRideOfferTimeout = (callback: (data: RideOfferTimeoutPayload) => void) => {
  addPersistentListener('rideOfferTimeout', callback as SocketListener);
};

export const offRideOfferTimeout = () => {
  removePersistentListener('rideOfferTimeout');
};

export const onRideOfferRejected = (callback: (data: RideOfferRejectedPayload) => void) => {
  addPersistentListener('rideOfferRejected', callback as SocketListener);
};

export const offRideOfferRejected = () => {
  removePersistentListener('rideOfferRejected');
};

export const onScheduledOfferResult = (callback: (data: ScheduledOfferResultPayload) => void) => {
  addPersistentListener('scheduledOfferResult', callback as SocketListener);
};

export const offScheduledOfferResult = () => {
  removePersistentListener('scheduledOfferResult');
};

export const onScheduledOfferAcknowledged = (
  callback: (data: ScheduledOfferAcknowledgedPayload) => void,
) => {
  addPersistentListener('scheduledOfferAcknowledged', callback as SocketListener);
};

export const offScheduledOfferAcknowledged = () => {
  removePersistentListener('scheduledOfferAcknowledged');
};

export const onScheduledUpcomingOffersUpdate = (
  callback: (data: ScheduledUpcomingOffersUpdatePayload) => void,
) => {
  addPersistentListener('scheduledUpcomingOffersUpdate', callback as SocketListener);
};

export const offScheduledUpcomingOffersUpdate = () => {
  removePersistentListener('scheduledUpcomingOffersUpdate');
};

export const onRideCancelled = (callback: (data: RideCancelledPayload) => void) => {
  addPersistentListener('rideCancelled', callback as SocketListener);
};

export const offRideCancelled = () => {
  removePersistentListener('rideCancelled');
};

export const sendRideTimeout = (rideId: number) => {
  if (socket) {
    socket.emit('rideTimeout', { rideId });
  }
};

export const onPickupProximity = (callback: (data: PickupProximityPayload) => void) => {
  addPersistentListener('pickupProximity', callback as SocketListener);
};

export const offPickupProximity = () => {
  removePersistentListener('pickupProximity');
};

export const onPickupCountdownExpired = (
  callback: (data: PickupCountdownExpiredPayload) => void,
) => {
  addPersistentListener('pickupCountdownExpired', callback as SocketListener);
};

export const offPickupCountdownExpired = () => {
  removePersistentListener('pickupCountdownExpired');
};

export const onScheduledLateWarning = (callback: (data: ScheduledLateWarningPayload) => void) => {
  addPersistentListener('scheduledLateWarning', callback as SocketListener);
};

export const offScheduledLateWarning = () => {
  removePersistentListener('scheduledLateWarning');
};

export const onRideProposal = (callback: (data: RideProposalPayload) => void) => {
  addPersistentListener('rideProposal', callback as SocketListener);
};

export const offRideProposal = () => {
  removePersistentListener('rideProposal');
};

export const onRideProposalTimeout = (callback: (data: RideProposalTimeoutPayload) => void) => {
  addPersistentListener('rideProposalTimeout', callback as SocketListener);
};

export const offRideProposalTimeout = () => {
  removePersistentListener('rideProposalTimeout');
};

export const onRideProposalRejected = (callback: (data: RideProposalRejectedPayload) => void) => {
  addPersistentListener('rideProposalRejected', callback as SocketListener);
};

export const offRideProposalRejected = () => {
  removePersistentListener('rideProposalRejected');
};

export const onRideProposalCancelled = (callback: (data: RideProposalCancelledPayload) => void) => {
  addPersistentListener('rideProposalCancelled', callback as SocketListener);
};

export const offRideProposalCancelled = () => {
  removePersistentListener('rideProposalCancelled');
};

export const onOpenRidesUpdate = (callback: (data: OpenRidesUpdatePayload) => void) => {
  addPersistentListener('openRidesUpdate', callback as SocketListener);
};

export const offOpenRidesUpdate = () => {
  removePersistentListener('openRidesUpdate');
};

export const onChainRideOffer = (callback: (data: ChainRideOfferPayload) => void) => {
  addPersistentListener('chainRideOffer', callback as SocketListener);
};

export const offChainRideOffer = () => {
  removePersistentListener('chainRideOffer');
};

export const onChainRideOfferTimeout = (callback: (data: { rideId: number }) => void) => {
  addPersistentListener('chainRideOfferTimeout', callback as SocketListener);
};

export const offChainRideOfferTimeout = () => {
  removePersistentListener('chainRideOfferTimeout');
};

export const onChainRideOfferRejected = (callback: (data: { rideId: number }) => void) => {
  addPersistentListener('chainRideOfferRejected', callback as SocketListener);
};

export const offChainRideOfferRejected = () => {
  removePersistentListener('chainRideOfferRejected');
};

export const onChainRideOfferCancelled = (
  callback: (data: { rideId: number; reason?: string }) => void,
) => {
  addPersistentListener('chainRideOfferCancelled', callback as SocketListener);
};

export const offChainRideOfferCancelled = () => {
  removePersistentListener('chainRideOfferCancelled');
};

export const onChainAccepted = (callback: (data: { rideId: number }) => void) => {
  addPersistentListener('chainAccepted', callback as SocketListener);
};

export const offChainAccepted = () => {
  removePersistentListener('chainAccepted');
};

export const onChainAcceptFailed = (
  callback: (data: { rideId: number; reason?: string }) => void,
) => {
  addPersistentListener('chainAcceptFailed', callback as SocketListener);
};

export const offChainAcceptFailed = () => {
  removePersistentListener('chainAcceptFailed');
};

export const onChainRideCancelled = (
  callback: (data: { rideId: number; reason?: string }) => void,
) => {
  addPersistentListener('chainRideCancelled', callback as SocketListener);
};

export const offChainRideCancelled = () => {
  removePersistentListener('chainRideCancelled');
};

export const onCustomerLocationUpdate = (
  callback: (data: CustomerLocationUpdatePayload) => void,
) => {
  addPersistentListener('customerLocationUpdate', callback as SocketListener);
};

export const offCustomerLocationUpdate = () => {
  removePersistentListener('customerLocationUpdate');
};

export const onCustomerLocationCleared = (
  callback: (data: CustomerLocationClearedPayload) => void,
) => {
  addPersistentListener('customerLocationCleared', callback as SocketListener);
};

export const offCustomerLocationCleared = () => {
  removePersistentListener('customerLocationCleared');
};

export const getSocket = (): Socket | null => socket;
