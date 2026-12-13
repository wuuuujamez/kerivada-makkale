import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Globe, Lock, Mail, ShieldCheck, Sparkles, UserCheck, X } from 'lucide-react';
import {
  AVATAR_PALETTE,
  getOrCreateUserId,
  getSavedAvatarColor,
  getSavedDisplayName,
  saveAvatarColor,
  saveDisplayName,
  saveRecentRoom,
} from '../utils/identity';

interface CreateRoomModalProps {
  open: boolean;
  onClose: () => void;
}

export default function CreateRoomModal({ open, onClose }: CreateRoomModalProps) {
  const navigate = useNavigate();
  const [roomName, setRoomName] = useState('Champions League Watch Party');
  const [displayName, setDisplayName] = useState(getSavedDisplayName() || '');
  const [avatarColor, setAvatarColor] = useState(getSavedAvatarColor());
  const [privacy, setPrivacy] = useState<'private' | 'public' | 'invited'>('invited');
  const [invitedEmailsText, setInvitedEmailsText] = useState('');
  const [allowAddedMembersAsHost, setAllowAddedMembersAsHost] = useState(true);
  const [passcode, setPasscode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  if (!open) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanHost = displayName.trim();
    const cleanRoom = roomName.trim();

    if (!cleanRoom) {
      setError('Please enter a room name.');
      return;
    }
    if (!cleanHost) {
      setError('Please enter your display name.');
      return;
    }

    setError('');
    setLoading(true);
    try {
      const hostId = getOrCreateUserId();
      saveDisplayName(cleanHost);
      saveAvatarColor(avatarColor);

      const invitedEmails = invitedEmailsText
        .split(/[\s,;]+/)
        .map((e) => e.trim().toLowerCase())
        .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));

      const res = await fetch('/api/rooms', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: cleanRoom,
          privacy,
          passcode: passcode.trim(),
          hostId,
          hostName: cleanHost,
          invitedEmails,
          allowAddedMembersAsHost,
        }),
      });

      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error('Backend server is unreachable or returned non-JSON. Deploy as a Node Web Service (npm start), not a Static Site.');
      }
      if (!res.ok) {
        throw new Error(data.error || 'Could not create watch party room.');
      }
      if (!data.room?.id) {
        throw new Error('Backend server did not return room details. Ensure the Node server is running.');
      }

      saveRecentRoom({
        id: data.room.id,
        name: data.room.name,
        joinedAt: Date.now(),
        role: 'host',
        privacy: data.room.privacy,
        hostId,
        hostName: cleanHost,
        invitedEmails,
        allowAddedMembersAsHost,
      });

      onClose();
      navigate(`/room/${data.room.id}`, {
        state: {
          displayName: cleanHost,
          avatarColor,
          passcode: passcode.trim(),
          justCreated: true,
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm animate-fadeIn">
      <div className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#0d1422] shadow-2xl shadow-emerald-950/30">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Sparkles className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Create Watch Party</h2>
              <p className="text-xs text-slate-400">You will automatically become the room host</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-5 p-6">
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Room Name
            </label>
            <input
              type="text"
              value={roomName}
              onChange={(e) => setRoomName(e.target.value)}
              maxLength={60}
              placeholder="e.g. Sunday Derby Night"
              className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Your Display Name
              </label>
              <input
                type="text"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                maxLength={32}
                placeholder="e.g. Alex"
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Avatar Color
              </label>
              <div className="flex h-[42px] items-center gap-2 rounded-xl border border-white/10 bg-[#070b12] px-3">
                {AVATAR_PALETTE.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setAvatarColor(color)}
                    className={`h-6 w-6 rounded-full transition-transform ${avatarColor === color ? 'scale-115 ring-2 ring-white ring-offset-2 ring-offset-[#070b12]' : 'opacity-75 hover:opacity-100'
                      }`}
                    style={{ backgroundColor: color }}
                    aria-label={`Select color ${color}`}
                  />
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Room Access &amp; Privacy
            </label>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
              <button
                type="button"
                onClick={() => setPrivacy('invited')}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  privacy === 'invited'
                    ? 'border-emerald-500/60 bg-emerald-500/10 text-white'
                    : 'border-white/10 bg-[#070b12]/60 text-slate-400 hover:border-white/20 hover:text-slate-200'
                }`}
              >
                <UserCheck className={`mt-0.5 h-4 w-4 shrink-0 ${privacy === 'invited' ? 'text-emerald-400' : ''}`} />
                <div>
                  <div className="text-xs font-semibold">Added Friends</div>
                  <div className="mt-0.5 text-[10px] leading-snug text-slate-400">
                    Open to added emails; can host themselves
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPrivacy('private')}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  privacy === 'private'
                    ? 'border-emerald-500/60 bg-emerald-500/10 text-white'
                    : 'border-white/10 bg-[#070b12]/60 text-slate-400 hover:border-white/20 hover:text-slate-200'
                }`}
              >
                <Lock className={`mt-0.5 h-4 w-4 shrink-0 ${privacy === 'private' ? 'text-emerald-400' : ''}`} />
                <div>
                  <div className="text-xs font-semibold">Private Link</div>
                  <div className="mt-0.5 text-[10px] leading-snug text-slate-400">
                    Invite link or room code only
                  </div>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setPrivacy('public')}
                className={`flex items-start gap-2.5 rounded-xl border p-3 text-left transition ${
                  privacy === 'public'
                    ? 'border-emerald-500/60 bg-emerald-500/10 text-white'
                    : 'border-white/10 bg-[#070b12]/60 text-slate-400 hover:border-white/20 hover:text-slate-200'
                }`}
              >
                <Globe className={`mt-0.5 h-4 w-4 shrink-0 ${privacy === 'public' ? 'text-emerald-400' : ''}`} />
                <div>
                  <div className="text-xs font-semibold">Open Lobby</div>
                  <div className="mt-0.5 text-[10px] leading-snug text-slate-400">
                    Visible in active lobby &amp; link
                  </div>
                </div>
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <Mail className="h-3.5 w-3.5 text-emerald-400" />
              Add Friends by Email (Optional)
            </label>
            <input
              type="text"
              value={invitedEmailsText}
              onChange={(e) => setInvitedEmailsText(e.target.value)}
              placeholder="friend1@gmail.com, friend2@gmail.com"
              className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={allowAddedMembersAsHost}
                onChange={(e) => setAllowAddedMembersAsHost(e.target.checked)}
                className="h-4 w-4 rounded accent-emerald-500"
              />
              Allow added members to host &amp; stream themselves (room stays open to them)
            </label>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-300">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" />
              Optional Room Passcode
            </label>
            <input
              type="password"
              value={passcode}
              onChange={(e) => setPasscode(e.target.value)}
              maxLength={24}
              placeholder="Leave blank for one-click invite join"
              className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-emerald-500 focus:ring-2 focus:ring-emerald-500/20"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 px-4 py-2.5 text-sm font-medium text-slate-300 transition hover:bg-white/5"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={loading}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-emerald-500/25 transition hover:bg-emerald-400 disabled:opacity-50"
            >
              {loading ? 'Creating Room...' : 'Launch Watch Party'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
