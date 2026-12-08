import { Server } from 'socket.io';
import { db } from './db.js';
import { verifyToken } from './auth.js';

const ICE_SERVERS = [
  { urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] },
];

export function attachSocket(httpServer) {
  const io = new Server(httpServer, {
    maxHttpBufferSize: 1e6,
    cors: { origin: true, credentials: true },
  });

  const online = new Map();

  io.use((socket, next) => {
    const userId = verifyToken(socket.handshake.auth?.token);
    if (!userId) return next(new Error('unauthorized'));
    const user = db().users.find((u) => u.id === userId);
    if (!user) return next(new Error('unauthorized'));
    socket.userId = user.id;
    socket.userName = user.name;
    next();
  });

  io.on('connection', (socket) => {
    const userId = socket.userId;
    socket.join(`user:${userId}`);
    for (const chat of db().chats) {
      if (chat.memberIds.includes(userId)) socket.join(`chat:${chat.id}`);
    }

    online.set(userId, (online.get(userId) || 0) + 1);
    socket.emit('presence:list', [...online.keys()]);
    io.emit('presence:update', { userId, online: true });

    socket.on('chat:subscribe', (payload) => {
      const chatId = typeof payload === 'string' ? payload : payload?.chatId;
      if (!chatId) return;
      const chat = db().chats.find((c) => c.id === chatId);
      if (chat && chat.memberIds.includes(userId)) socket.join(`chat:${chatId}`);
    });

    socket.on('typing', (payload) => {
      const chatId = payload?.chatId;
      if (!chatId) return;
      const chat = db().chats.find((c) => c.id === chatId);
      if (!chat || !chat.memberIds.includes(userId)) return;
      socket.to(`chat:${chatId}`).emit('typing', {
        chatId,
        user: { id: userId, name: socket.userName },
      });
    });

    /* ---------------- WebRTC signaling ---------------- */

    socket.on('call:invite', (payload) => {
      const toUserId = payload?.toUserId;
      if (!toUserId || toUserId === userId) return;
      const target = db().users.find((u) => u.id === toUserId);
      if (!target) return;
      const caller = db().users.find((u) => u.id === userId);
      io.to(`user:${toUserId}`).emit('call:incoming', {
        fromUser: {
          id: userId,
          name: caller?.name || 'کاربر',
          avatarFileId: caller?.avatarFileId || null,
        },
        video: Boolean(payload?.video),
      });
    });

    socket.on('call:accept', (payload) => {
      const toUserId = payload?.toUserId;
      if (!toUserId) return;
      io.to(`user:${toUserId}`).emit('call:accepted', { fromUserId: userId });
    });

    socket.on('call:reject', (payload) => {
      const toUserId = payload?.toUserId;
      if (!toUserId) return;
      io.to(`user:${toUserId}`).emit('call:rejected', { fromUserId: userId, reason: payload?.reason || '' });
    });

    socket.on('call:offer', (payload) => {
      const toUserId = payload?.toUserId;
      if (!toUserId || !payload?.sdp) return;
      io.to(`user:${toUserId}`).emit('call:offer', { fromUserId: userId, sdp: payload.sdp });
    });

    socket.on('call:answer', (payload) => {
      const toUserId = payload?.toUserId;
      if (!toUserId || !payload?.sdp) return;
      io.to(`user:${toUserId}`).emit('call:answer', { fromUserId: userId, sdp: payload.sdp });
    });

    socket.on('call:ice', (payload) => {
      const toUserId = payload?.toUserId;
      if (!toUserId || !payload?.candidate) return;
      io.to(`user:${toUserId}`).emit('call:ice', { fromUserId: userId, candidate: payload.candidate });
    });

    socket.on('call:end', (payload) => {
      const toUserId = payload?.toUserId;
      if (!toUserId) return;
      io.to(`user:${toUserId}`).emit('call:ended', { fromUserId: userId, reason: payload?.reason || '' });
    });

    socket.on('call:config', (payload, ack) => {
      if (typeof ack === 'function') ack({ iceServers: ICE_SERVERS });
    });

    socket.on('disconnect', () => {
      const count = (online.get(userId) || 1) - 1;
      if (count <= 0) {
        online.delete(userId);
        io.emit('presence:update', { userId, online: false });
      } else {
        online.set(userId, count);
      }
    });
  });

  return io;
}
