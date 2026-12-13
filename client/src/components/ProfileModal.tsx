import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Trash2, User, X } from 'lucide-react';
import { PresenceStatus, UserProfile } from '../types/watchParty';
import { AVATAR_PALETTE, getSavedUserProfile, saveUserProfile } from '../utils/identity';
import Avatar from './Avatar';

async function compressAvatarFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image'));
      img.onload = () => {
        const size = 192;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas unavailable'));
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  onSaved?: (profile: UserProfile) => void;
}

export default function ProfileModal({ open, onClose, onSaved }: ProfileModalProps) {
  const [profile, setProfile] = useState<UserProfile>(() => getSavedUserProfile());
  const [savedNotice, setSavedNotice] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (open) {
      setProfile(getSavedUserProfile());
      setSavedNotice(false);
    }
  }, [open]);

  if (!open) return null;

  async function handleAvatarUpload(file: File | null | undefined) {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await compressAvatarFile(file);
      setProfile((p) => ({ ...p, avatarUrl: dataUrl }));
    } catch {}
  }

  function handleSave(e: React.FormEvent) {
    e.preventDefault();
    const cleaned: UserProfile = {
      ...profile,
      displayName: profile.displayName.trim() || 'Player',
      username:
        profile.username.trim().toLowerCase().replace(/[^a-z0-9_]/g, '') ||
        profile.displayName.trim().toLowerCase().replace(/[^a-z0-9_]/g, '') ||
        'player',
      customStatus: profile.customStatus.trim().slice(0, 60),
      bio: profile.bio.trim().slice(0, 190),
      email: profile.email.trim().toLowerCase(),
    };
    saveUserProfile(cleaned);
    onSaved?.(cleaned);
    setSavedNotice(true);
    setTimeout(() => {
      setSavedNotice(false);
      onClose();
    }, 500);
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="relative max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-white/10 bg-[#313338] shadow-2xl">
        <div className="flex items-center justify-between border-b border-black/30 bg-[#2b2d31] px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#5865f2] text-white">
              <User className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">User Profile</h2>
              <p className="text-xs text-[#b5bac1]">Customize how friends see you across all servers</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#b5bac1] transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="grid gap-6 p-6 md:grid-cols-12">
          {/* Live Discord Profile Card Preview */}
          <div className="md:col-span-5">
            <div className="overflow-hidden rounded-xl border border-black/30 bg-[#111214] shadow-lg">
              <div className="h-20 w-full" style={{ backgroundColor: profile.avatarColor || '#5865f2' }} />
              <div className="px-4 pb-4">
                <div className="-mt-9 flex items-end justify-between">
                  <div className="rounded-full ring-4 ring-[#111214]">
                    <Avatar
                      name={profile.displayName || 'Player'}
                      color={profile.avatarColor}
                      avatarUrl={profile.avatarUrl}
                      size="lg"
                      online
                      presence={profile.presence}
                    />
                  </div>
                  <div className="flex gap-1.5">
                    <button
                      type="button"
                      onClick={() => fileRef.current?.click()}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#5865f2] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#4752c4]"
                    >
                      <Camera className="h-3 w-3" />
                      Photo
                    </button>
                    {profile.avatarUrl && (
                      <button
                        type="button"
                        onClick={() => setProfile((p) => ({ ...p, avatarUrl: '' }))}
                        className="rounded-lg bg-[#2b2d31] p-1 text-[#b5bac1] hover:text-[#f23f43]"
                        title="Remove photo"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <input
                  ref={fileRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => {
                    handleAvatarUpload(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />

                <div className="mt-3 rounded-lg bg-[#1e1f22] p-3">
                  <div className="text-base font-bold text-white">
                    {profile.displayName || 'Your Name'}
                  </div>
                  <div className="text-xs text-[#b5bac1]">
                    @{profile.username || 'username'}
                  </div>

                  {profile.customStatus && (
                    <div className="mt-2 border-t border-white/10 pt-2 text-xs text-[#dbdee1]">
                      {profile.customStatus}
                    </div>
                  )}

                  {profile.bio && (
                    <div className="mt-2 border-t border-white/10 pt-2">
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#b5bac1]">
                        About Me
                      </div>
                      <p className="mt-0.5 text-xs text-[#dbdee1]">{profile.bio}</p>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Profile Fields */}
          <div className="space-y-3.5 md:col-span-7">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                  Display Name
                </label>
                <input
                  type="text"
                  value={profile.displayName}
                  onChange={(e) => setProfile((p) => ({ ...p, displayName: e.target.value }))}
                  maxLength={32}
                  placeholder="Alex"
                  className="w-full rounded-lg bg-[#1e1f22] px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#5865f2]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                  Username
                </label>
                <input
                  type="text"
                  value={profile.username}
                  onChange={(e) => setProfile((p) => ({ ...p, username: e.target.value }))}
                  maxLength={24}
                  placeholder="alex_07"
                  className="w-full rounded-lg bg-[#1e1f22] px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#5865f2]"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                  Custom Status
                </label>
                <input
                  type="text"
                  value={profile.customStatus}
                  onChange={(e) => setProfile((p) => ({ ...p, customStatus: e.target.value }))}
                  maxLength={60}
                  placeholder="Watching live match ⚽"
                  className="w-full rounded-lg bg-[#1e1f22] px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#5865f2]"
                />
              </div>

              <div>
                <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                  Online Status
                </label>
                <select
                  value={profile.presence}
                  onChange={(e) =>
                    setProfile((p) => ({ ...p, presence: e.target.value as PresenceStatus }))
                  }
                  className="w-full rounded-lg bg-[#1e1f22] px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#5865f2]"
                >
                  <option value="online">Online</option>
                  <option value="idle">Idle</option>
                  <option value="dnd">Do Not Disturb</option>
                </select>
              </div>
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                About Me
              </label>
              <textarea
                rows={2}
                value={profile.bio}
                onChange={(e) => setProfile((p) => ({ ...p, bio: e.target.value }))}
                maxLength={190}
                placeholder="Tell friends about yourself..."
                className="w-full rounded-lg bg-[#1e1f22] px-3 py-2 text-xs text-white outline-none focus:ring-2 focus:ring-[#5865f2]"
              />
            </div>

            <div>
              <label className="mb-1 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                Email (for Added-Friend Servers)
              </label>
              <input
                type="email"
                value={profile.email}
                onChange={(e) => setProfile((p) => ({ ...p, email: e.target.value }))}
                placeholder="you@gmail.com"
                className="w-full rounded-lg bg-[#1e1f22] px-3 py-2 text-sm text-white outline-none focus:ring-2 focus:ring-[#5865f2]"
              />
            </div>

            <div>
              <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
                Banner &amp; Avatar Color
              </label>
              <div className="flex items-center gap-2 rounded-lg bg-[#1e1f22] px-3 py-2">
                {AVATAR_PALETTE.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setProfile((p) => ({ ...p, avatarColor: color }))}
                    className={`h-6 w-6 rounded-full transition-transform ${
                      profile.avatarColor === color
                        ? 'scale-110 ring-2 ring-white ring-offset-2 ring-offset-[#1e1f22]'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            </div>

            <div className="flex items-center justify-end gap-2.5 pt-2">
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg px-4 py-2 text-xs font-semibold text-[#dbdee1] hover:underline"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865f2] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#4752c4]"
              >
                {savedNotice && <Check className="h-3.5 w-3.5" />}
                {savedNotice ? 'Saved!' : 'Save Profile'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
