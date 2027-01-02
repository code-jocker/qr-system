import { Server } from 'socket.io';
import { env } from '../config/env.js';
import { User, Order, Branch } from '../models/index.js';
import { verifyToken } from '../middleware/auth.js';
import { setIo } from '../services/realtime.js';

export function setupSockets(httpServer) {
  const io = new Server(httpServer, {
    cors: { origin: env.webOrigins, methods: ['GET', 'POST'] },
  });
  setIo(io);

  io.use(async (socket, next) => {
    const token = socket.handshake.auth?.token;
    if (!token) {
      socket.data.user = null;
      return next();
    }
    try {
      const payload = verifyToken(token);
      const user = await User.findById(payload.sub);
      if (!user || !user.isActive) return next(new Error('unauthorized'));
      if ((user.tenant ? String(user.tenant) : null) !== (payload.tenant || null)) {
        return next(new Error('unauthorized'));
      }
      socket.data.user = user;
      return next();
    } catch {
      return next(new Error('unauthorized'));
    }
  });

  io.on('connection', async (socket) => {
    const user = socket.data.user;

    if (user) {
      try {
        if (user.role === 'platform_admin') {
          socket.join('platform');
        } else if (user.tenant) {
          socket.join(`tenant:${user.tenant}`);
          if (user.role === 'manager') {
            const branches = await Branch.find({ tenant: user.tenant, isActive: true }).select('_id');
            for (const branch of branches) socket.join(`branch:${branch._id}`);
          } else {
            for (const branchId of user.branches) socket.join(`branch:${branchId}`);
          }
        }
      } catch (err) {
        console.error('[socket] room join failed', err.message);
      }
    }

    socket.on('track:join', async (payload = {}, ack) => {
      try {
        const token = typeof payload?.token === 'string' ? payload.token : '';
        if (!/^[a-f\\d]{24,64}$/i.test(token)) return;
        const order = await Order.findOne({ publicToken: token }).select('publicToken');
        if (!order) return;
        socket.join(`track:${order.publicToken}`);
        if (typeof ack === 'function') ack({ ok: true });
      } catch {
        // ignore invalid tracking tokens
      }
    });

    socket.on('track:leave', (payload = {}) => {
      if (typeof payload?.token === 'string') socket.leave(`track:${payload.token}`);
    });
  });

  return io;
}
