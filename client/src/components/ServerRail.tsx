import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Compass, Plus, Radio } from 'lucide-react';
import { RoomSummary } from '../types/watchParty';
import { getInitials, getOrCreateUserId, getRecentRooms, getSavedEmail } from '../utils/identity';

const SERVER_COLORS = [
  '#10b981',
  '#3b82f6',
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#06b6d4',
  '#f97316',
];

function pickServerColor(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return SERVER_COLORS[hash % SERVER_COLORS.length];
}

interface ServerRailProps {
  activeRoomId?: string;
  onOpenCreate: () => void;
  onOpenJoin: () => void;
  onHomeClick?: () => void;
  onServerContextMenu?: (e: React.MouseEvent, server: RoomSummary) => void;
}

export default function ServerRail({
  activeRoomId,
  onOpenCreate,
  onOpenJoin,
  onHomeClick,
  onServerContextMenu,
}: ServerRailProps) {
  const navigate = useNavigate();
  const [servers, setServers] = useState<RoomSummary[]>([]);

  useEffect(() => {
    let active = true;

    async function loadServers() {
      const userId = getOrCreateUserId();
      const email = getSavedEmail();
      const recent = getRecentRooms();

      let myServers: RoomSummary[] = [];
      try {
        const res = await fetch(
          `/api/rooms/my?userId=${encodeURIComponent(userId)}&email=${encodeURIComponent(email)}`
        );
        if (res.ok) {
          const data = await res.json();
          myServers = data.rooms || [];
        }
      } catch {}

      const seen = new Set(myServers.map((s) => s.id));
      for (const entry of recent) {
        if (!seen.has(entry.id)) {
          try {
            const res = await fetch(`/api/rooms/${encodeURIComponent(entry.id)}`);
            if (res.ok) {
              const data = await res.json();
              if (data.room) {
                myServers.push(data.room);
                seen.add(entry.id);
              }
            }
          } catch {}
        }
      }

      if (active) setServers(myServers);
    }

    loadServers();
    const timer = setInterval(loadServers, 12000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [activeRoomId]);

  const normalizedActive = (activeRoomId || '').toUpperCase();

  return (
    <nav
      aria-label="Servers"
      className="flex w-[68px] shrink-0 flex-col items-center gap-2.5 border-r border-black/30 bg-[#1e1f22] py-3"
    >
      {/* Home / Main Brand Icon */}
      <div className="relative flex w-full items-center justify-center">
        {!normalizedActive && (
          <span className="absolute left-0 h-8 w-1 rounded-r-full bg-white" />
        )}
        <button
          type="button"
          onClick={() => (onHomeClick ? onHomeClick() : navigate('/'))}
          title={onHomeClick ? 'Minimize server to Home (stay connected)' : 'kerivada makkale — Home'}
          className={`flex h-12 w-12 items-center justify-center overflow-hidden transition-all ${
            !normalizedActive
              ? 'rounded-2xl ring-2 ring-[#5865f2] shadow-lg shadow-[#5865f2]/25'
              : 'rounded-[24px] bg-[#313338] hover:rounded-2xl hover:ring-2 hover:ring-[#5865f2]'
          }`}
        >
          <img
            src="/app-logo.jpg?v=2"
            alt="kerivada makkale"
            className="h-full w-full object-cover"
          />
        </button>
      </div>

      <div className="h-[2px] w-8 rounded-full bg-white/10" />

      {/* Persistent Server Icons */}
      <div className="flex w-full flex-1 flex-col items-center gap-2.5 overflow-y-auto py-0.5">
        {servers.map((server) => {
          const isActive = server.id.toUpperCase() === normalizedActive;
          const isLive = server.participantCount > 0 || server.activeScreenShare;
          const bg = pickServerColor(server.id);

          return (
            <div key={server.id} className="group relative flex w-full items-center justify-center">
              {isActive ? (
                <span className="absolute left-0 h-9 w-1 rounded-r-full bg-white" />
              ) : (
                <span className="absolute left-0 h-2 w-1 rounded-r-full bg-white/0 transition-all group-hover:h-5 group-hover:bg-white/80" />
              )}

              <button
                type="button"
                onClick={() => navigate(`/room/${server.id}`)}
                onContextMenu={(e) => onServerContextMenu?.(e, server)}
                title={`${server.name} (${server.participantCount} online)`}
                style={{ backgroundColor: isActive ? bg : undefined }}
                className={`relative flex h-12 w-12 items-center justify-center font-display text-sm font-bold transition-all ${
                  isActive
                    ? 'rounded-2xl text-white shadow-lg ring-2 ring-white/25'
                    : 'rounded-[24px] bg-[#313338] text-[#dbdee1] hover:rounded-2xl hover:bg-[#5865f2] hover:text-white'
                }`}
              >
                {getInitials(server.name)}

                {isLive && (
                  <span
                    title={`${server.participantCount} online`}
                    className="absolute -bottom-0.5 -right-0.5 flex h-4 w-4 items-center justify-center rounded-full bg-[#23a55a] text-white ring-2 ring-[#1e1f22]"
                  >
                    <Radio className="h-2.5 w-2.5" />
                  </span>
                )}
              </button>
            </div>
          );
        })}

        {/* Create Server (+) */}
        <button
          type="button"
          onClick={onOpenCreate}
          title="Create a Server / Room"
          className="flex h-12 w-12 items-center justify-center rounded-[24px] bg-[#313338] text-[#23a55a] transition-all hover:rounded-2xl hover:bg-[#23a55a] hover:text-white"
        >
          <Plus className="h-5 w-5 stroke-[2.5]" />
        </button>

        {/* Discover / Join Server */}
        <button
          type="button"
          onClick={onOpenJoin}
          title="Join or Discover a Server"
          className="flex h-12 w-12 items-center justify-center rounded-[24px] bg-[#313338] text-[#23a55a] transition-all hover:rounded-2xl hover:bg-[#23a55a] hover:text-white"
        >
          <Compass className="h-5 w-5" />
        </button>
      </div>
    </nav>
  );
}
