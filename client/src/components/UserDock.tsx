import { Settings } from 'lucide-react';
import { UserProfile } from '../types/watchParty';
import Avatar from './Avatar';

interface UserDockProps {
  profile: UserProfile;
  onOpenProfile: () => void;
}

export default function UserDock({ profile, onOpenProfile }: UserDockProps) {
  return (
    <div className="flex items-center justify-between gap-2 border-t border-black/30 bg-[#232428] px-2.5 py-2">
      <button
        type="button"
        onClick={onOpenProfile}
        className="flex min-w-0 flex-1 items-center gap-2 rounded-lg p-1 text-left transition hover:bg-white/5"
        title="Edit your profile"
      >
        <Avatar
          name={profile.displayName || 'Player'}
          color={profile.avatarColor}
          avatarUrl={profile.avatarUrl}
          size="sm"
          online
          presence={profile.presence}
        />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-bold text-white">
            {profile.displayName || 'Set Profile'}
          </div>
          <div className="truncate text-[10px] text-[#949ba4]">
            {profile.customStatus || (profile.username ? `@${profile.username}` : 'Click to customize')}
          </div>
        </div>
      </button>

      <button
        type="button"
        onClick={onOpenProfile}
        title="Profile Settings"
        className="rounded-lg p-1.5 text-[#b5bac1] transition hover:bg-white/10 hover:text-white"
      >
        <Settings className="h-4 w-4" />
      </button>
    </div>
  );
}
