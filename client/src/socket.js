import { io } from 'socket.io-client';
import { getToken } from './api.js';

let socket = null;

export function getSocket() {
  if (!socket) {
    socket = io({
      auth: { token: getToken() },
      // ترتیب پیش‌فرض (polling سپس ارتقا به websocket) در پروکسی هاست پایدارتر است
      tryAllTransports: true,
      reconnection: true,
      reconnectionDelay: 800,
      reconnectionDelayMax: 4000,
    });
  }
  return socket;
}

export function closeSocket() {
  if (socket) {
    socket.removeAllListeners();
    socket.disconnect();
    socket = null;
  }
}
