import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Compass,
  Copy,
  Edit3,
  Globe,
  Hash,
  Maximize2,
  MoreVertical,
  PhoneOff,
  Play,
  Plus,
  Radio,
  Trash2,
  User,
  Users,
} from 'lucide-react';
import { RecentRoomEntry, RoomSummary, UserProfile } from '../types/watchParty';
import {
  getOrCreateUserId,
  getRecentRooms,
  getSavedEmail,
  getSavedUserProfile,
  removeRecentRoom,
  saveRecentRoom,
} from '../utils/identity';
import CreateRoomModal from '../components/CreateRoomModal';
import JoinRoomModal from '../components/JoinRoomModal';
import EditServerModal from '../components/EditServerModal';
import InstallPromptBanner from '../components/InstallPromptBanner';
import { copyTextReliable } from '../utils/clipboard';
import Avatar from '../components/Avatar';
import ServerRail from '../components/ServerRail';
import UserDock from '../components/UserDock';
import ProfileModal from '../components/ProfileModal';

interface LandingPageProps {
  autoOpenJoin?: boolean;
  minimizedRoom?: { id: string; name: string } | null;
  onRestoreRoom?: () => void;
  onDisconnectRoom?: () => void;
}

type ServerWithEmails = RoomSummary & { invitedEmails?: string[] };

export default function LandingPage({
  autoOpenJoin = false,
  minimizedRoom = null,
  onRestoreRoom,
  onDisconnectRoom,
}: LandingPageProps) {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(autoOpenJoin);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profile, setProfile] = useState<UserProfile>(() => getSavedUserProfile());
  const [joinCode, setJoinCode] = useState(roomId || '');
  const [publicRooms, setPublicRooms] = useState<ServerWithEmails[]>([]);
  const [recentRooms, setRecentRooms] = useState<
    Array<RecentRoomEntry & { liveSummary?: ServerWithEmails | null }>
  >([]);

  const [editingServer, setEditingServer] = useState<ServerWithEmails | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    server: ServerWithEmails;
  } | null>(null);
  const [actionToast, setActionToast] = useState<string | null>(null);

  function showActionToast(msg: string) {
    setActionToast(msg);
    setTimeout(() => {
      setActionToast((cur) => (cur === msg ? null : cur));
    }, 3000);
  }

  useEffect(() => {
    if (autoOpenJoin && roomId) {
      setJoinCode(roomId);
      setJoinOpen(true);
    }
  }, [autoOpenJoin, roomId]);

  useEffect(() => {
    const closeMenu = () => setContextMenu(null);
    window.addEventListener('click', closeMenu);
    return () => window.removeEventListener('click', closeMenu);
  }, []);

  async function loadRooms(isActive = () => true) {
    try {
      const res = await fetch('/api/rooms/public');
      if (res.ok) {
        const data = await res.json();
        if (isActive()) setPublicRooms(data.rooms || []);
      }
    } catch { }

    const saved = getRecentRooms();
    const myUserId = getOrCreateUserId();
    const myEmail = getSavedEmail();
    let serverMyRooms: ServerWithEmails[] = [];
    try {
      const myRes = await fetch(
        `/api/rooms/my?userId=${encodeURIComponent(myUserId)}&email=${encodeURIComponent(myEmail)}`
      );
      if (myRes.ok) {
        const myData = await myRes.json();
        serverMyRooms = myData.rooms || [];
      }
    } catch { }

    const missingFromServer: RecentRoomEntry[] = [];
    const hydrated: Array<RecentRoomEntry & { liveSummary?: ServerWithEmails | null }> =
      await Promise.all(
        saved.map(async (entry) => {
          const fromMy = serverMyRooms.find((r) => r.id === entry.id);
          if (fromMy) return { ...entry, liveSummary: fromMy };
          try {
            const res = await fetch(`/api/rooms/${encodeURIComponent(entry.id)}`);
            if (!res.ok) {
              if (res.status === 404) missingFromServer.push(entry);
              return { ...entry, liveSummary: null };
            }
            const data = await res.json();
            return { ...entry, liveSummary: data.room as ServerWithEmails };
          } catch {
            return { ...entry, liveSummary: null };
          }
        })
      );

    // Automatically restore any persistent servers if server restarted/redeployed
    if (missingFromServer.length > 0) {
      try {
        const restoreRes = await fetch('/api/rooms/restore', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ rooms: missingFromServer, userId: myUserId }),
        });
        if (restoreRes.ok) {
          const restoreData = await restoreRes.json();
          const restoredList: ServerWithEmails[] = restoreData.rooms || [];
          for (const item of hydrated) {
            if (!item.liveSummary) {
              const found = restoredList.find((r) => r.id === item.id);
              if (found) item.liveSummary = found;
            }
          }
        }
      } catch {}
    }

    const seenIds = new Set(hydrated.map((r) => r.id));
    for (const sr of serverMyRooms) {
      // Keep local backup up-to-date for redeploy persistence
      saveRecentRoom({
        id: sr.id,
        name: sr.name,
        joinedAt: sr.createdAt,
        role: sr.hostName === profile.displayName ? 'host' : 'guest',
        privacy: sr.privacy,
        hostId: (sr as any).hostId,
        hostName: sr.hostName,
        invitedEmails: sr.invitedEmails || [],
        allowAddedMembersAsHost: sr.allowAddedMembersAsHost,
      });
      if (!seenIds.has(sr.id)) {
        hydrated.push({
          id: sr.id,
          name: sr.name,
          joinedAt: sr.createdAt,
          role: 'guest',
          liveSummary: sr,
        });
      }
    }
    if (isActive()) setRecentRooms(hydrated);
  }

  useEffect(() => {
    let active = true;
    loadRooms(() => active);
    const interval = setInterval(() => loadRooms(() => active), 12000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [profile.email]);

  async function handleEnterServerDirect(serverId: string) {
    const cached = getRecentRooms().find((r) => r.id.toUpperCase() === serverId.toUpperCase());
    if (cached) {
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(serverId)}`);
        if (res.status === 404) {
          await fetch('/api/rooms/restore', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ rooms: [cached], userId: getOrCreateUserId() }),
          }).catch(() => {});
        }
      } catch {}
    }
    if (profile.displayName.trim()) {
      navigate(`/room/${serverId}`, {
        state: {
          displayName: profile.displayName.trim(),
          email: profile.email.trim(),
          avatarColor: profile.avatarColor,
        },
      });
    } else {
      setJoinCode(serverId);
      setJoinOpen(true);
    }
  }

  function handleOpenContextMenu(e: React.MouseEvent, server: ServerWithEmails) {
    e.preventDefault();
    e.stopPropagation();
    const x = Math.min(e.clientX, window.innerWidth - 210);
    const y = Math.min(e.clientY, window.innerHeight - 200);
    setContextMenu({ x, y, server });
  }

  async function handleDeleteServer(server: ServerWithEmails) {
    setContextMenu(null);
    const userId = getOrCreateUserId();
    const userEmail = profile.email.trim();
    try {
      const res = await fetch(
        `/api/rooms/${encodeURIComponent(server.id)}?userId=${encodeURIComponent(userId)}&email=${encodeURIComponent(userEmail)}`,
        { method: 'DELETE' }
      );
      if (res.ok || res.status === 404) {
        removeRecentRoom(server.id);
        setRecentRooms((prev) => prev.filter((r) => r.id !== server.id));
        setPublicRooms((prev) => prev.filter((r) => r.id !== server.id));
        if (minimizedRoom?.id === server.id) {
          onDisconnectRoom?.();
        }
        showActionToast(`Deleted server "${server.name}".`);
      } else {
        const data = await res.json().catch(() => ({}));
        showActionToast(data.error || 'Only the server creator or co-host can delete this server.');
      }
    } catch {
      showActionToast('Could not delete server.');
    }
  }

  function handleRemoveRecent(id: string) {
    removeRecentRoom(id);
    setRecentRooms((prev) => prev.filter((r) => r.id !== id));
  }

  return (
    <div className="flex min-h-screen bg-[#313338] text-[#f2f3f5]">
      {/* Far-left Discord Server Rail */}
      <ServerRail
        onOpenCreate={() => setCreateOpen(true)}
        onOpenJoin={() => {
          setJoinCode('');
          setJoinOpen(true);
        }}
        onServerContextMenu={(e, server) => handleOpenContextMenu(e, server)}
      />

      {/* Discord Left Navigation Sidebar */}
      <aside className="hidden w-60 shrink-0 flex-col border-r border-black/30 bg-[#2b2d31] md:flex">
        <div className="flex h-12 items-center justify-between border-b border-black/30 px-4">
          <span className="font-malayalam truncate text-lg font-bold text-white">കേറിവാട മക്കളെ</span>
          <span className="rounded bg-[#5865f2]/20 px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#949cf7]">
            Live
          </span>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-2.5 py-3">
          <div className="space-y-1">
            <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#949ba4]">
              Lobby
            </div>
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#dbdee1] transition hover:bg-[#35373c] hover:text-white"
            >
              <Plus className="h-4 w-4 text-[#23a55a]" />
              Create Server
            </button>
            <button
              type="button"
              onClick={() => {
                setJoinCode('');
                setJoinOpen(true);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#dbdee1] transition hover:bg-[#35373c] hover:text-white"
            >
              <Compass className="h-4 w-4 text-[#949cf7]" />
              Join by Code / Link
            </button>
            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-sm font-medium text-[#dbdee1] transition hover:bg-[#35373c] hover:text-white"
            >
              <User className="h-4 w-4 text-[#f0b232]" />
              Edit Profile
            </button>
          </div>

          {recentRooms.length > 0 && (
            <div className="space-y-1">
              <div className="px-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-[#949ba4]">
                Your Servers ({recentRooms.length})
              </div>
              {recentRooms.map((entry) => {
                const summary: ServerWithEmails = entry.liveSummary || {
                  id: entry.id,
                  name: entry.name,
                  privacy: 'private',
                  hasPasscode: false,
                  hostName: 'Host',
                  participantCount: 0,
                  participantsPreview: [],
                  hasVideo: false,
                  activeScreenShare: false,
                  createdAt: entry.joinedAt,
                };
                return (
                  <button
                    key={entry.id}
                    type="button"
                    onClick={() => handleEnterServerDirect(entry.id)}
                    onContextMenu={(e) => handleOpenContextMenu(e, summary)}
                    title="Click to enter • Right-click to edit or delete"
                    className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#b5bac1] transition hover:bg-[#35373c] hover:text-white"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <Hash className="h-3.5 w-3.5 shrink-0 text-[#949ba4]" />
                      <span className="truncate">{summary.name}</span>
                    </span>
                    {summary.participantCount > 0 && (
                      <span className="rounded-full bg-[#23a55a]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#23a55a]">
                        {summary.participantCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Minimized Active Server Bar (Discord Voice/Server Connected style) */}
        {minimizedRoom && (
          <div className="border-t border-black/30 bg-[#1e1f22] px-3 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#23a55a]">
                  <Radio className="h-3 w-3 animate-pulse" />
                  Server Connected
                </div>
                <div className="truncate text-xs font-semibold text-white">{minimizedRoom.name}</div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={onRestoreRoom}
                  title="Return to server"
                  className="rounded-lg bg-[#5865f2] p-1.5 text-white transition hover:bg-[#4752c4]"
                >
                  <Maximize2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={onDisconnectRoom}
                  title="Disconnect from server"
                  className="rounded-lg bg-[#f23f43]/20 p-1.5 text-[#f23f43] transition hover:bg-[#f23f43] hover:text-white"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Discord Bottom-Left User Profile Dock */}
        <UserDock profile={profile} onOpenProfile={() => setProfileOpen(true)} />
      </aside>

      {/* Main Content Stage */}
      <div className="relative flex flex-1 flex-col overflow-y-auto bg-[#313338]">
        {/* Top Bar */}
        <header className="flex h-12 shrink-0 items-center justify-between border-b border-black/30 bg-[#313338]/95 px-5 backdrop-blur-sm">
          <div className="flex items-center gap-2">
            <Hash className="h-4 w-4 text-[#949ba4]" />
            <span className="text-sm font-bold text-white">welcome</span>
            <span className="hidden text-xs text-[#949ba4] sm:inline">
              • Right-click any server to Edit or Delete
            </span>
          </div>

          <div className="flex items-center gap-2">
            {minimizedRoom && (
              <button
                type="button"
                onClick={onRestoreRoom}
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#23a55a] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#1e8e4c]"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="max-w-[120px] truncate">{minimizedRoom.name}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => setProfileOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2b2d31] px-3 py-1.5 text-xs font-semibold text-[#dbdee1] transition hover:bg-[#3f4147] hover:text-white"
            >
              <Avatar
                name={profile.displayName || 'Me'}
                color={profile.avatarColor}
                avatarUrl={profile.avatarUrl}
                size="xs"
                online
                presence={profile.presence}
              />
              <span className="hidden sm:inline">{profile.displayName || 'Set Profile'}</span>
            </button>

            <button
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865f2] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#4752c4]"
            >
              <Plus className="h-3.5 w-3.5 stroke-[2.5]" />
              Create Server
            </button>
          </div>
        </header>

        {actionToast && (
          <div className="fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-full bg-[#1e1f22] px-4 py-2 text-xs font-semibold text-white shadow-2xl ring-1 ring-white/15">
            {actionToast}
          </div>
        )}

        {/* Hero Section */}
        <main className="mx-auto w-full max-w-5xl flex-1 px-6 pb-16 pt-8 lg:pt-12">
          <InstallPromptBanner />
          <div className="mx-auto flex max-w-3xl flex-col items-center text-center">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#5865f2]/40 bg-[#5865f2]/15 px-3.5 py-1.5 text-xs font-medium text-[#b8c0ff]">
              <Radio className="h-3.5 w-3.5 animate-pulse text-[#23a55a]" />
              Real-Time Playback Sync • WebRTC Video Calls • 60fps Screen Share
            </div>

            <h1 className="mt-7 inline-block rounded-3xl border border-white/10 bg-[#2b2d31] px-8 py-5 shadow-2xl">
              <span className="font-malayalam bg-gradient-to-r from-[#8ea1ff] via-[#5865f2] to-[#23a55a] bg-clip-text text-5xl font-bold leading-tight tracking-wide text-transparent sm:text-7xl">
                കേറിവാട മക്കളെ
              </span>
            </h1>

            {/* Two Primary CTA Buttons */}
            <div className="mt-9 flex flex-wrap items-center justify-center gap-4">
              <button
                onClick={() => setCreateOpen(true)}
                className="group inline-flex items-center gap-2.5 rounded-xl bg-[#5865f2] px-7 py-3.5 text-sm font-bold text-white shadow-xl shadow-[#5865f2]/25 transition-all hover:-translate-y-0.5 hover:bg-[#4752c4] sm:text-base"
              >
                <Play className="h-5 w-5 fill-white" />
                Create Server
                <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
              </button>

              <button
                onClick={() => {
                  setJoinCode('');
                  setJoinOpen(true);
                }}
                className="inline-flex items-center gap-2.5 rounded-xl border border-white/10 bg-[#2b2d31] px-7 py-3.5 text-sm font-semibold text-white transition-all hover:-translate-y-0.5 hover:bg-[#383a40] sm:text-base"
              >
                <Users className="h-5 w-5 text-[#23a55a]" />
                Join a Server
              </button>
            </div>
          </div>

          {/* Your Servers & Active Open Servers */}
          {(recentRooms.length > 0 || publicRooms.length > 0) && (
            <section className="mt-14 grid gap-6 lg:grid-cols-2">
              {recentRooms.length > 0 && (
                <div className="rounded-2xl border border-black/30 bg-[#2b2d31] p-5 shadow-lg">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-[#dbdee1]">
                      Your Rooms (Servers)
                    </h2>
                    <span className="text-[11px] text-[#949ba4]">Right-click to edit / delete</span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {recentRooms.map((entry) => {
                      const isLive = Boolean(entry.liveSummary);
                      const summary: ServerWithEmails = entry.liveSummary || {
                        id: entry.id,
                        name: entry.name,
                        privacy: 'private',
                        hasPasscode: false,
                        hostName: 'Host',
                        participantCount: 0,
                        participantsPreview: [],
                        hasVideo: false,
                        activeScreenShare: false,
                        createdAt: entry.joinedAt,
                      };
                      return (
                        <div
                          key={entry.id}
                          onContextMenu={(e) => handleOpenContextMenu(e, summary)}
                          className="flex items-center justify-between gap-3 rounded-xl bg-[#1e1f22] px-4 py-3 transition hover:bg-[#232428]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-semibold text-white">
                                {summary.name}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${isLive
                                    ? 'bg-[#23a55a]/15 text-[#23a55a]'
                                    : 'bg-white/5 text-[#949ba4]'
                                  }`}
                              >
                                {isLive ? `${summary.participantCount} online • Open` : 'Offline'}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-[#949ba4]">
                              <span className="font-mono-code text-[#dbdee1]">{entry.id}</span>
                              <span>•</span>
                              <span>{entry.role === 'host' ? 'Host' : 'Member'}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={() => handleEnterServerDirect(entry.id)}
                              className="rounded-lg bg-[#5865f2] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#4752c4]"
                            >
                              {isLive ? 'Enter' : 'Open'}
                            </button>
                            <button
                              type="button"
                              onClick={(e) => handleOpenContextMenu(e, summary)}
                              className="rounded-lg p-1.5 text-[#949ba4] transition hover:bg-white/10 hover:text-white"
                              title="Server options (Edit / Delete)"
                            >
                              <MoreVertical className="h-4 w-4" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {publicRooms.length > 0 && (
                <div className="rounded-2xl border border-black/30 bg-[#2b2d31] p-5 shadow-lg">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <Globe className="h-4 w-4 text-[#23a55a]" />
                      <h2 className="text-sm font-bold uppercase tracking-wider text-[#dbdee1]">
                        Active Open Servers
                      </h2>
                    </div>
                    <span className="text-xs text-[#23a55a]">{publicRooms.length} live</span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {publicRooms.map((room) => (
                      <div
                        key={room.id}
                        onContextMenu={(e) => handleOpenContextMenu(e, room)}
                        className="flex items-center justify-between gap-3 rounded-xl bg-[#1e1f22] px-4 py-3 transition hover:bg-[#232428]"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-white">{room.name}</span>
                            <span className="font-mono-code rounded bg-white/5 px-1.5 py-0.5 text-[10px] text-[#dbdee1]">
                              {room.id}
                            </span>
                          </div>
                          <div className="mt-1 flex items-center gap-2 text-xs text-[#949ba4]">
                            {room.participantsPreview.length > 0 && (
                              <div className="flex -space-x-1.5">
                                {room.participantsPreview.slice(0, 4).map((p) => (
                                  <Avatar key={p.id} name={p.name} color={p.avatarColor} size="xs" />
                                ))}
                              </div>
                            )}
                            <span>
                              Host: {room.hostName} • {room.participantCount}{' '}
                              {room.participantCount === 1 ? 'friend' : 'friends'} online
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            onClick={() => handleEnterServerDirect(room.id)}
                            className="shrink-0 rounded-lg bg-[#23a55a] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1e8e4c]"
                          >
                            Join
                          </button>
                          <button
                            type="button"
                            onClick={(e) => handleOpenContextMenu(e, room)}
                            className="rounded-lg p-1.5 text-[#949ba4] transition hover:bg-white/10 hover:text-white"
                            title="Server options"
                          >
                            <MoreVertical className="h-4 w-4" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </main>

        {/* Right-Click Discord Context Menu */}
        {contextMenu && (
          <div
            style={{ top: contextMenu.y, left: contextMenu.x }}
            onClick={(e) => e.stopPropagation()}
            className="fixed z-50 w-48 overflow-hidden rounded-xl border border-white/10 bg-[#111214] p-1.5 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => {
                const id = contextMenu.server.id;
                setContextMenu(null);
                handleEnterServerDirect(id);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#dbdee1] hover:bg-[#5865f2] hover:text-white"
            >
              <Play className="h-3.5 w-3.5" />
              Enter Server
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingServer(contextMenu.server);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#dbdee1] hover:bg-[#5865f2] hover:text-white"
            >
              <Edit3 className="h-3.5 w-3.5" />
              Edit Server
            </button>

            <button
              type="button"
              onClick={async () => {
                const link = `${window.location.origin}/room/${contextMenu.server.id}`;
                const ok = await copyTextReliable(link);
                setContextMenu(null);
                showActionToast(ok ? 'Invite link copied!' : `Link: ${link}`);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#dbdee1] hover:bg-[#5865f2] hover:text-white"
            >
              <Copy className="h-3.5 w-3.5" />
              Copy Invite Link
            </button>

            <div className="my-1 h-px bg-white/10" />

            <button
              type="button"
              onClick={() => handleDeleteServer(contextMenu.server)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-semibold text-[#f23f43] hover:bg-[#f23f43] hover:text-white"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete Server
            </button>

            <button
              type="button"
              onClick={() => {
                handleRemoveRecent(contextMenu.server.id);
                setContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[11px] font-medium text-[#949ba4] hover:bg-white/10 hover:text-white"
            >
              Hide from List
            </button>
          </div>
        )}

        <CreateRoomModal open={createOpen} onClose={() => setCreateOpen(false)} />
        <JoinRoomModal open={joinOpen} initialRoomCode={joinCode} onClose={() => setJoinOpen(false)} />
        <EditServerModal
          server={editingServer}
          onClose={() => setEditingServer(null)}
          onSaved={(updated) => {
            setRecentRooms((prev) =>
              prev.map((r) =>
                r.id === updated.id ? { ...r, name: updated.name, liveSummary: updated } : r
              )
            );
            setPublicRooms((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
            showActionToast(`Updated "${updated.name}".`);
          }}
        />
        <ProfileModal
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          onSaved={(updated) => setProfile(updated)}
        />

        {/* Floating Minimized Window Tab (visible on both Mobile & PC when server is minimized) */}
        {minimizedRoom && (
          <div className="fixed bottom-4 left-4 right-4 z-50 flex items-center justify-between gap-3 rounded-2xl border border-[#23a55a]/40 bg-[#1e1f22]/95 px-4 py-3 shadow-2xl backdrop-blur-md sm:left-auto sm:w-80">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#23a55a]">
                <Radio className="h-3 w-3 animate-pulse" />
                Minimized • Audio & Mic Live
              </div>
              <div className="truncate text-xs font-bold text-white">{minimizedRoom.name}</div>
            </div>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={onRestoreRoom}
                className="inline-flex items-center gap-1 rounded-xl bg-[#23a55a] px-3 py-1.5 text-xs font-bold text-white transition hover:bg-[#1e8e4c]"
                title="Open minimized window"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                Open
              </button>
              <button
                type="button"
                onClick={onDisconnectRoom}
                className="rounded-xl bg-[#f23f43]/15 p-2 text-[#f23f43] transition hover:bg-[#f23f43] hover:text-white"
                title="Disconnect"
              >
                <PhoneOff className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
