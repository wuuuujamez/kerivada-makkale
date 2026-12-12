import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowRight,
  Compass,
  Globe,
  Hash,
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
} from '../utils/identity';
import CreateRoomModal from '../components/CreateRoomModal';
import JoinRoomModal from '../components/JoinRoomModal';
import Avatar from '../components/Avatar';
import ServerRail from '../components/ServerRail';
import UserDock from '../components/UserDock';
import ProfileModal from '../components/ProfileModal';

interface LandingPageProps {
  autoOpenJoin?: boolean;
}

export default function LandingPage({ autoOpenJoin = false }: LandingPageProps) {
  const { roomId } = useParams<{ roomId: string }>();
  const navigate = useNavigate();
  const [createOpen, setCreateOpen] = useState(false);
  const [joinOpen, setJoinOpen] = useState(autoOpenJoin);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profile, setProfile] = useState<UserProfile>(() => getSavedUserProfile());
  const [joinCode, setJoinCode] = useState(roomId || '');
  const [publicRooms, setPublicRooms] = useState<RoomSummary[]>([]);
  const [recentRooms, setRecentRooms] = useState<
    Array<RecentRoomEntry & { liveSummary?: RoomSummary | null }>
  >([]);

  useEffect(() => {
    if (autoOpenJoin && roomId) {
      setJoinCode(roomId);
      setJoinOpen(true);
    }
  }, [autoOpenJoin, roomId]);

  useEffect(() => {
    let active = true;

    async function loadRooms() {
      try {
        const res = await fetch('/api/rooms/public');
        if (res.ok) {
          const data = await res.json();
          if (active) setPublicRooms(data.rooms || []);
        }
      } catch {}

      const saved = getRecentRooms();
      const myUserId = getOrCreateUserId();
      const myEmail = getSavedEmail();
      let serverMyRooms: RoomSummary[] = [];
      try {
        const myRes = await fetch(
          `/api/rooms/my?userId=${encodeURIComponent(myUserId)}&email=${encodeURIComponent(myEmail)}`
        );
        if (myRes.ok) {
          const myData = await myRes.json();
          serverMyRooms = myData.rooms || [];
        }
      } catch {}

      const hydrated = await Promise.all(
        saved.map(async (entry) => {
          const fromMy = serverMyRooms.find((r) => r.id === entry.id);
          if (fromMy) return { ...entry, liveSummary: fromMy };
          try {
            const res = await fetch(`/api/rooms/${encodeURIComponent(entry.id)}`);
            if (!res.ok) return { ...entry, liveSummary: null };
            const data = await res.json();
            return { ...entry, liveSummary: data.room as RoomSummary };
          } catch {
            return { ...entry, liveSummary: null };
          }
        })
      );

      const seenIds = new Set(hydrated.map((r) => r.id));
      for (const sr of serverMyRooms) {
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
      if (active) setRecentRooms(hydrated);
    }

    loadRooms();
    const interval = setInterval(loadRooms, 15000);
    return () => {
      active = false;
      clearInterval(interval);
    };
  }, [profile.email]);

  function handleQuickJoin(code: string) {
    setJoinCode(code);
    setJoinOpen(true);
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
              {recentRooms.map((entry) => (
                <button
                  key={entry.id}
                  type="button"
                  onClick={() => navigate(`/room/${entry.id}`)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-[#b5bac1] transition hover:bg-[#35373c] hover:text-white"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Hash className="h-3.5 w-3.5 shrink-0 text-[#949ba4]" />
                    <span className="truncate">{entry.liveSummary?.name || entry.name}</span>
                  </span>
                  {entry.liveSummary && entry.liveSummary.participantCount > 0 && (
                    <span className="rounded-full bg-[#23a55a]/20 px-1.5 py-0.5 text-[10px] font-bold text-[#23a55a]">
                      {entry.liveSummary.participantCount}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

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
              • Watch together, voice &amp; video calls, Spotify &amp; screen share
            </span>
          </div>

          <div className="flex items-center gap-2">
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

        {/* Hero Section */}
        <main className="mx-auto w-full max-w-5xl flex-1 px-6 pb-16 pt-12 lg:pt-16">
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
                Create Room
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
                Join a Room
              </button>
            </div>
          </div>

          {/* Your Servers & Open Servers */}
          {(recentRooms.length > 0 || publicRooms.length > 0) && (
            <section className="mt-14 grid gap-6 lg:grid-cols-2">
              {recentRooms.length > 0 && (
                <div className="rounded-2xl border border-black/30 bg-[#2b2d31] p-5 shadow-lg">
                  <div className="flex items-center justify-between">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-[#dbdee1]">
                      Your Rooms (Servers)
                    </h2>
                    <span className="text-xs text-[#949ba4]">{recentRooms.length} saved</span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {recentRooms.map((entry) => {
                      const isLive = Boolean(entry.liveSummary);
                      return (
                        <div
                          key={entry.id}
                          className="flex items-center justify-between gap-3 rounded-xl bg-[#1e1f22] px-4 py-3 transition hover:bg-[#232428]"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="truncate text-sm font-semibold text-white">
                                {entry.liveSummary?.name || entry.name}
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  isLive
                                    ? 'bg-[#23a55a]/15 text-[#23a55a]'
                                    : 'bg-white/5 text-[#949ba4]'
                                }`}
                              >
                                {isLive ? `${entry.liveSummary?.participantCount ?? 0} online • Open` : 'Offline'}
                              </span>
                            </div>
                            <div className="mt-0.5 flex items-center gap-2 text-xs text-[#949ba4]">
                              <span className="font-mono-code text-[#dbdee1]">{entry.id}</span>
                              <span>•</span>
                              <span>{entry.role === 'host' ? 'Host' : 'Member'}</span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {isLive && (
                              <button
                                onClick={() => handleQuickJoin(entry.id)}
                                className="rounded-lg bg-[#5865f2] px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-[#4752c4]"
                              >
                                Enter
                              </button>
                            )}
                            <button
                              onClick={() => handleRemoveRecent(entry.id)}
                              className="rounded-lg p-1.5 text-[#949ba4] transition hover:bg-white/10 hover:text-[#f23f43]"
                              title="Remove from list"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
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
                        Open Servers
                      </h2>
                    </div>
                    <span className="text-xs text-[#23a55a]">{publicRooms.length} active</span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {publicRooms.map((room) => (
                      <div
                        key={room.id}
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

                        <button
                          onClick={() => handleQuickJoin(room.id)}
                          className="shrink-0 rounded-lg bg-[#23a55a] px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-[#1e8e4c]"
                        >
                          Join
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>
          )}
        </main>

        <CreateRoomModal open={createOpen} onClose={() => setCreateOpen(false)} />
        <JoinRoomModal open={joinOpen} initialRoomCode={joinCode} onClose={() => setJoinOpen(false)} />
        <ProfileModal
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          onSaved={(updated) => setProfile(updated)}
        />
      </div>
    </div>
  );
}
