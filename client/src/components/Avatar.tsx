import { Crown } from 'lucide-react';
import { PresenceStatus } from '../types/watchParty';
import { getInitials } from '../utils/identity';

interface AvatarProps {
  name: string;
  color: string;
  avatarUrl?: string;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  isHost?: boolean;
  online?: boolean;
  presence?: PresenceStatus;
  isSpeaking?: boolean;
}

const SIZE_CLASSES = {
  xs: 'h-6 w-6 text-[10px]',
  sm: 'h-8 w-8 text-xs',
  md: 'h-10 w-10 text-sm',
  lg: 'h-16 w-16 text-xl',
};

const PRESENCE_DOT: Record<PresenceStatus, string> = {
  online: 'bg-[#23a55a]',
  idle: 'bg-[#f0b232]',
  dnd: 'bg-[#f23f43]',
};

export default function Avatar({
  name,
  color,
  avatarUrl,
  size = 'md',
  isHost = false,
  online,
  presence = 'online',
  isSpeaking = false,
}: AvatarProps) {
  return (
    <div className="relative inline-flex shrink-0">
      {avatarUrl ? (
        <img
          src={avatarUrl}
          alt={name}
          className={`${SIZE_CLASSES[size]} rounded-full object-cover shadow-inner transition-all duration-200 ${
            isSpeaking ? 'ring-2 ring-[#23a55a] ring-offset-2 ring-offset-[#1e1f22]' : 'ring-1 ring-white/15'
          }`}
        />
      ) : (
        <div
          className={`${SIZE_CLASSES[size]} flex items-center justify-center rounded-full font-bold text-white shadow-inner transition-all duration-200 ${
            isSpeaking ? 'ring-2 ring-[#23a55a] ring-offset-2 ring-offset-[#1e1f22]' : 'ring-1 ring-white/15'
          }`}
          style={{ backgroundColor: color || '#5865f2' }}
        >
          {getInitials(name)}
        </div>
      )}

      {isHost && (
        <span
          title="Server Host"
          className="absolute -right-1 -top-1 flex h-4 w-4 items-center justify-center rounded-full bg-[#f0b232] text-[#111214] shadow ring-2 ring-[#1e1f22]"
        >
          <Crown className="h-2.5 w-2.5 stroke-[2.5]" />
        </span>
      )}

      {typeof online === 'boolean' && (
        <span
          title={online ? presence : 'Reconnecting'}
          className={`absolute -bottom-0.5 -right-0.5 h-3 w-3 rounded-full ring-2 ring-[#1e1f22] ${
            online ? PRESENCE_DOT[presence] : 'bg-[#f0b232]'
          }`}
        />
      )}
    </div>
  );
}
