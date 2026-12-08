import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { getSocket } from '../socket.js';
import { useCall } from '../useCall.js';
import ChatList from '../components/ChatList.jsx';
import ChatWindow from '../components/ChatWindow.jsx';
import ProfileModal from '../components/ProfileModal.jsx';
import NewChatModal from '../components/NewChatModal.jsx';
import ChannelModal from '../components/ChannelModal.jsx';
import DiscoverModal from '../components/DiscoverModal.jsx';
import CallOverlay from '../components/CallOverlay.jsx';

export default function Main({ user, onLogout, onUserChange }) {
  const [chats, setChats] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [online, setOnline] = useState(() => new Set());
  const [typing, setTyping] = useState(null);
  const [modal, setModal] = useState(null);
  const [toast, setToast] = useState('');
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [connected, setConnected] = useState(true);

  const activeRef = useRef(null);
  const chatsRef = useRef([]);
  const toastTimer = useRef(null);
  const typingTimer = useRef(null);
  const call = useCall();

  const showToast = useCallback((message) => {
    if (!message) return;
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(''), 4000);
  }, []);

  useEffect(() => {
    if (call.error) {
      showToast(call.error);
      call.clearError();
    }
  }, [call.error]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshChats = useCallback(async () => {
    try {
      const list = await api('/chats');
      chatsRef.current = list;
      setChats(list);
    } catch (err) {
      if (err.status === 401) onLogout();
    }
  }, [onLogout]);

  useEffect(() => {
    refreshChats();
  }, [refreshChats]);

  const openChat = useCallback(
    async (chat) => {
      activeRef.current = chat.id;
      setActiveId(chat.id);
      setSidebarOpen(false);
      setMessages([]);
      setLoadingMessages(true);
      try {
        const list = await api(`/chats/${chat.id}/messages`);
        setMessages(list);
        await api(`/chats/${chat.id}/read`, { method: 'POST' });
        setChats((prev) => prev.map((c) => (c.id === chat.id ? { ...c, unread: 0 } : c)));
        getSocket().emit('chat:subscribe', { chatId: chat.id });
      } catch (err) {
        showToast(err.message);
      } finally {
        setLoadingMessages(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    const socket = getSocket();

    const onConnect = () => {
      setConnected(true);
      chatsRef.current.forEach((c) => socket.emit('chat:subscribe', { chatId: c.id }));
    };
    const onDisconnect = () => setConnected(false);
    const onPresenceList = (ids) => setOnline(new Set(ids));
    const onPresenceUpdate = ({ userId, online: isOn }) => {
      setOnline((prev) => {
        const next = new Set(prev);
        if (isOn) next.add(userId);
        else next.delete(userId);
        return next;
      });
    };

    const onMessage = (msg) => {
      if (!msg?.chatId) return;
      const isActive = msg.chatId === activeRef.current;
      if (isActive) {
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
        if (msg.senderId !== user.id) api(`/chats/${msg.chatId}/read`, { method: 'POST' }).catch(() => {});
      }
      setChats((prev) => {
        const index = prev.findIndex((c) => c.id === msg.chatId);
        if (index === -1) {
          refreshChats();
          return prev;
        }
        const next = [...prev];
        const current = next[index];
        const mine = msg.senderId === user.id;
        next[index] = {
          ...current,
          lastMessage: msg,
          unread: isActive || mine ? 0 : (current.unread || 0) + 1,
        };
        next.sort((a, b) =>
          (b.lastMessage?.createdAt || b.createdAt).localeCompare(a.lastMessage?.createdAt || a.createdAt)
        );
        return next;
      });
    };

    const onChatUpdated = () => refreshChats();
    const onChatCreated = () => refreshChats();

    const onTyping = ({ chatId, user: typingUser }) => {
      if (!chatId) return;
      setTyping({ chatId, name: typingUser?.name || 'کاربر' });
      if (typingTimer.current) clearTimeout(typingTimer.current);
      typingTimer.current = setTimeout(() => setTyping(null), 2600);
    };

    const onConnectError = () => setConnected(false);

    socket.on('connect', onConnect);
    socket.on('disconnect', onDisconnect);
    socket.on('connect_error', onConnectError);
    socket.on('presence:list', onPresenceList);
    socket.on('presence:update', onPresenceUpdate);
    socket.on('message:new', onMessage);
    socket.on('chat:updated', onChatUpdated);
    socket.on('chat:created', onChatCreated);
    socket.on('typing', onTyping);

    if (socket.connected) onConnect();

    return () => {
      socket.off('connect', onConnect);
      socket.off('disconnect', onDisconnect);
      socket.off('connect_error', onConnectError);
      socket.off('presence:list', onPresenceList);
      socket.off('presence:update', onPresenceUpdate);
      socket.off('message:new', onMessage);
      socket.off('chat:updated', onChatUpdated);
      socket.off('chat:created', onChatCreated);
      socket.off('typing', onTyping);
    };
  }, [refreshChats, user.id]);

  const activeChat = chats.find((c) => c.id === activeId) || null;

  const sendMessage = useCallback(
    async (payload) => {
      const chatId = activeRef.current;
      if (!chatId) return;
      try {
        const msg = await api(`/chats/${chatId}/messages`, { method: 'POST', body: payload });
        setMessages((prev) => (prev.some((m) => m.id === msg.id) ? prev : [...prev, msg]));
      } catch (err) {
        showToast(err.message);
        throw err;
      }
    },
    [showToast]
  );

  const startDirect = useCallback(
    async (targetUser) => {
      try {
        const chat = await api('/chats/direct', { method: 'POST', body: { userId: targetUser.id } });
        setModal(null);
        await refreshChats();
        await openChat(chat);
      } catch (err) {
        showToast(err.message);
      }
    },
    [openChat, refreshChats, showToast]
  );

  const createChannel = useCallback(
    async ({ title, about }) => {
      try {
        const chat = await api('/chats/channel', { method: 'POST', body: { title, about } });
        setModal(null);
        await refreshChats();
        await openChat(chat);
      } catch (err) {
        showToast(err.message);
      }
    },
    [openChat, refreshChats, showToast]
  );

  const joinChannel = useCallback(
    async (channel) => {
      try {
        const chat = await api(`/chats/${channel.id}/join`, { method: 'POST' });
        setModal(null);
        await refreshChats();
        await openChat(chat);
      } catch (err) {
        showToast(err.message);
      }
    },
    [openChat, refreshChats, showToast]
  );

  const notifyTyping = useCallback(() => {
    const chatId = activeRef.current;
    if (chatId) getSocket().emit('typing', { chatId });
  }, []);

  const audioCall = useCallback(
    (peer) => {
      if (!peer) return;
      call.startCall(peer, false);
    },
    [call]
  );

  const videoCall = useCallback(
    (peer) => {
      if (!peer) return;
      call.startCall(peer, true);
    },
    [call]
  );

  const handleProfileUpdate = (updated) => {
    onUserChange(updated);
  };

  return (
    <div className="app-shell">
      {!connected && <div className="conn-banner">اتصال به سرور قطع شد؛ در حال تلاش مجدد...</div>}

      <div className={`layout ${sidebarOpen ? '' : 'chat-open'}`}>
        <ChatList
          me={user}
          chats={chats}
          activeId={activeId}
          online={online}
          onSelect={openChat}
          onNewChat={() => setModal('new-chat')}
          onNewChannel={() => setModal('new-channel')}
          onDiscover={() => setModal('discover')}
          onProfile={() => setModal('profile')}
        />

        <main className="main-panel">
          {activeChat ? (
            <ChatWindow
              chat={activeChat}
              me={user}
              messages={messages}
              loading={loadingMessages}
              online={online}
              typingName={typing && typing.chatId === activeChat.id ? typing.name : null}
              onSend={sendMessage}
              onTyping={notifyTyping}
              onBack={() => setSidebarOpen(true)}
              onAudioCall={audioCall}
              onVideoCall={videoCall}
              onOpenInfo={() =>
                activeChat.type === 'direct'
                  ? audioCall(activeChat.peer)
                  : showToast(`کانال ${activeChat.title} — ${activeChat.memberCount} عضو`)
              }
            />
          ) : (
            <div className="welcome">
              <img src="/logo.webp" alt="Telegram" />
              <h2>به Telegram خوش آمدید</h2>
              <p>یک گفتگو را انتخاب کنید یا چت/کانال جدید بسازید.</p>
              <div className="welcome-actions">
                <button className="btn-primary" onClick={() => setModal('new-chat')}>
                  شروع چت جدید
                </button>
                <button className="btn-secondary" onClick={() => setModal('new-channel')}>
                  ساخت کانال
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {modal === 'profile' && (
        <ProfileModal
          user={user}
          onClose={() => setModal(null)}
          onLogout={onLogout}
          onUpdated={handleProfileUpdate}
          onError={showToast}
        />
      )}
      {modal === 'new-chat' && (
        <NewChatModal onClose={() => setModal(null)} onSelect={startDirect} onError={showToast} />
      )}
      {modal === 'new-channel' && (
        <ChannelModal onClose={() => setModal(null)} onCreate={createChannel} onError={showToast} />
      )}
      {modal === 'discover' && (
        <DiscoverModal onClose={() => setModal(null)} onJoin={joinChannel} onError={showToast} />
      )}

      <CallOverlay
        call={call.call}
        localStream={call.localStream}
        remoteStream={call.remoteStream}
        micOn={call.micOn}
        camOn={call.camOn}
        onAccept={call.acceptCall}
        onReject={call.rejectCall}
        onEnd={call.endCall}
        onToggleMic={call.toggleMic}
        onToggleCam={call.toggleCam}
      />

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
