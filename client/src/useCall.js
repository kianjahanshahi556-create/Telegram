import { useCallback, useEffect, useRef, useState } from 'react';
import { getSocket } from './socket.js';

const RTC_CONFIG = {
  iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }],
  iceCandidatePoolSize: 4,
};

const RING_TIMEOUT = 45000;

export function useCall() {
  const [call, setCall] = useState(null);
  const [localStream, setLocalStream] = useState(null);
  const [remoteStream, setRemoteStream] = useState(null);
  const [micOn, setMicOn] = useState(true);
  const [camOn, setCamOn] = useState(true);
  const [error, setError] = useState('');

  const st = useRef({ pc: null, local: null, peer: null, pending: [], ring: null, call: null });

  const setCallState = useCallback((next) => {
    st.current.call = next;
    setCall(next);
  }, []);

  const cleanup = useCallback(() => {
    const s = st.current;
    if (s.ring) {
      clearTimeout(s.ring);
      s.ring = null;
    }
    if (s.pc) {
      try {
        s.pc.onicecandidate = null;
        s.pc.ontrack = null;
        s.pc.onconnectionstatechange = null;
        s.pc.close();
      } catch {
        /* ignore */
      }
      s.pc = null;
    }
    if (s.local) {
      s.local.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          /* ignore */
        }
      });
      s.local = null;
    }
    s.pending = [];
    s.peer = null;
    setLocalStream(null);
    setRemoteStream(null);
    setMicOn(true);
    setCamOn(true);
    setCallState(null);
  }, [setCallState]);

  const ensureMedia = useCallback(async (video) => {
    const constraints = {
      audio: true,
      video: video ? { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' } : false,
    };
    const stream = await navigator.mediaDevices.getUserMedia(constraints);
    st.current.local = stream;
    setLocalStream(stream);
    return stream;
  }, []);

  const createPc = useCallback((peer) => {
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const local = st.current.local;
    if (local) local.getTracks().forEach((track) => pc.addTrack(track, local));
    pc.onicecandidate = (event) => {
      if (event.candidate) {
        getSocket().emit('call:ice', { toUserId: peer.id, candidate: event.candidate });
      }
    };
    pc.ontrack = (event) => {
      if (event.streams && event.streams[0]) setRemoteStream(event.streams[0]);
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        setError('اتصال تماس برقرار نشد. اتصال شبکه را بررسی کنید.');
        cleanup();
      }
    };
    st.current.pc = pc;
    return pc;
  }, [cleanup]);

  const startCall = useCallback(
    async (peer, video) => {
      if (!peer || st.current.call) return;
      setError('');
      try {
        await ensureMedia(video);
      } catch {
        setError('دسترسی به میکروفون/دوربین ممکن نشد. مجوز مرورگر را بررسی کنید.');
        cleanup();
        return;
      }
      st.current.peer = peer;
      setCallState({ phase: 'outgoing', peer, video });
      getSocket().emit('call:invite', { toUserId: peer.id, video });
      st.current.ring = setTimeout(() => {
        const current = st.current;
        if (current.call && current.call.phase !== 'active') {
          setError('پاسخی داده نشد');
          if (current.peer) getSocket().emit('call:end', { toUserId: current.peer.id, reason: 'timeout' });
          cleanup();
        }
      }, RING_TIMEOUT);
    },
    [cleanup, ensureMedia, setCallState]
  );

  const acceptCall = useCallback(async () => {
    const current = st.current.call;
    if (!current || current.phase !== 'incoming') return;
    setError('');
    try {
      await ensureMedia(current.video);
    } catch {
      setError('دسترسی به میکروفون/دوربین ممکن نشد.');
      getSocket().emit('call:reject', { toUserId: current.peer.id, reason: 'no-media' });
      cleanup();
      return;
    }
    if (st.current.ring) {
      clearTimeout(st.current.ring);
      st.current.ring = null;
    }
    st.current.peer = current.peer;
    createPc(current.peer);
    setCallState({ ...current, phase: 'connecting' });
    getSocket().emit('call:accept', { toUserId: current.peer.id });
  }, [cleanup, createPc, ensureMedia, setCallState]);

  const rejectCall = useCallback(() => {
    const current = st.current.call;
    if (current?.peer) getSocket().emit('call:reject', { toUserId: current.peer.id, reason: 'declined' });
    cleanup();
  }, [cleanup]);

  const endCall = useCallback(() => {
    const current = st.current.call;
    if (current?.peer) getSocket().emit('call:end', { toUserId: current.peer.id, reason: 'hangup' });
    cleanup();
  }, [cleanup]);

  const toggleMic = useCallback(() => {
    const stream = st.current.local;
    if (!stream) return;
    const track = stream.getAudioTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setMicOn(track.enabled);
  }, []);

  const toggleCam = useCallback(() => {
    const stream = st.current.local;
    if (!stream) return;
    const track = stream.getVideoTracks()[0];
    if (!track) return;
    track.enabled = !track.enabled;
    setCamOn(track.enabled);
  }, []);

  useEffect(() => {
    const socket = getSocket();

    const flushPending = async () => {
      const s = st.current;
      if (!s.pc || !s.pc.remoteDescription) return;
      const queued = s.pending;
      s.pending = [];
      for (const candidate of queued) {
        try {
          await s.pc.addIceCandidate(candidate);
        } catch {
          /* ignore */
        }
      }
    };

    const onIncoming = (payload) => {
      if (st.current.call) {
        if (payload?.fromUser?.id) {
          socket.emit('call:reject', { toUserId: payload.fromUser.id, reason: 'busy' });
        }
        return;
      }
      setError('');
      setCallState({
        phase: 'incoming',
        peer: payload.fromUser,
        video: Boolean(payload.video),
      });
      st.current.peer = payload.fromUser;
      st.current.ring = setTimeout(() => {
        if (st.current.call?.phase === 'incoming') {
          socket.emit('call:reject', { toUserId: payload.fromUser.id, reason: 'timeout' });
          cleanup();
        }
      }, RING_TIMEOUT);
    };

    const onAccepted = async () => {
      const s = st.current;
      if (!s.call || s.call.phase !== 'outgoing' || !s.peer) return;
      if (s.ring) {
        clearTimeout(s.ring);
        s.ring = null;
      }
      const pc = createPc(s.peer);
      setCallState({ ...s.call, phase: 'connecting' });
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        socket.emit('call:offer', { toUserId: s.peer.id, sdp: pc.localDescription });
      } catch {
        setError('برقراری تماس ناموفق بود');
        cleanup();
      }
    };

    const onOffer = async (payload) => {
      const s = st.current;
      if (!s.pc) return;
      try {
        await s.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPending();
        const answer = await s.pc.createAnswer();
        await s.pc.setLocalDescription(answer);
        socket.emit('call:answer', { toUserId: payload.fromUserId, sdp: s.pc.localDescription });
        setCallState(s.call ? { ...s.call, phase: 'active' } : s.call);
      } catch {
        setError('برقراری تماس ناموفق بود');
        cleanup();
      }
    };

    const onAnswer = async (payload) => {
      const s = st.current;
      if (!s.pc) return;
      try {
        await s.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        await flushPending();
        setCallState(s.call ? { ...s.call, phase: 'active' } : s.call);
      } catch {
        setError('برقراری تماس ناموفق بود');
        cleanup();
      }
    };

    const onIce = async (payload) => {
      const s = st.current;
      if (!payload?.candidate) return;
      if (!s.pc || !s.pc.remoteDescription) {
        s.pending.push(payload.candidate);
        return;
      }
      try {
        await s.pc.addIceCandidate(payload.candidate);
      } catch {
        /* ignore */
      }
    };

    const onRejected = (payload) => {
      const reason = payload?.reason;
      setError(reason === 'busy' ? 'مخاطب در حال تماس دیگری است' : 'تماس رد شد');
      cleanup();
    };

    const onEnded = () => cleanup();

    socket.on('call:incoming', onIncoming);
    socket.on('call:accepted', onAccepted);
    socket.on('call:offer', onOffer);
    socket.on('call:answer', onAnswer);
    socket.on('call:ice', onIce);
    socket.on('call:rejected', onRejected);
    socket.on('call:ended', onEnded);

    return () => {
      socket.off('call:incoming', onIncoming);
      socket.off('call:accepted', onAccepted);
      socket.off('call:offer', onOffer);
      socket.off('call:answer', onAnswer);
      socket.off('call:ice', onIce);
      socket.off('call:rejected', onRejected);
      socket.off('call:ended', onEnded);
    };
  }, [cleanup, createPc, setCallState]);

  return {
    call,
    localStream,
    remoteStream,
    micOn,
    camOn,
    error,
    startCall,
    acceptCall,
    rejectCall,
    endCall,
    toggleMic,
    toggleCam,
    clearError: () => setError(''),
  };
}
