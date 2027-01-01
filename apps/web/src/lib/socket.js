import { io } from 'socket.io-client';
import { store } from './store.js';

let socket = null;
let socketAuthKey = null;

function authKey() {
  return store.token ? `token:${store.token}` : 'anon';
}

export function getSocket() {
  const key = authKey();
  if (socket && socketAuthKey === key) {
    if (!socket.connected) socket.connect();
    return socket;
  }
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
  socketAuthKey = key;
  socket = io({
    path: '/socket.io',
    transports: ['websocket', 'polling'],
    auth: store.token ? { token: store.token } : {},
    reconnection: true,
    reconnectionDelay: 800,
    reconnectionDelayMax: 5000,
  });
  return socket;
}

export function disconnectSocket() {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
  socketAuthKey = null;
}

export function onSocket(event, handler) {
  const s = getSocket();
  s.on(event, handler);
  return () => {
    if (s) s.off(event, handler);
  };
}

export function onConnectionState(handler) {
  const s = getSocket();
  const onConnect = () => handler(true);
  const onDisconnect = () => handler(false);
  s.on('connect', onConnect);
  s.on('disconnect', onDisconnect);
  s.on('connect_error', onDisconnect);
  handler(s.connected);
  return () => {
    if (!s) return;
    s.off('connect', onConnect);
    s.off('disconnect', onDisconnect);
    s.off('connect_error', onDisconnect);
  };
}

export function joinTrack(publicToken) {
  const s = getSocket();
  const join = () => s.emit('track:join', { token: publicToken });
  if (s.connected) join();
  s.on('connect', join);
  return () => {
    s.off('connect', join);
    if (s.connected) s.emit('track:leave', { token: publicToken });
  };
}
