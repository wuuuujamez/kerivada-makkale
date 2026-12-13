import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Globe, Lock, Radio, Users, X } from 'lucide-react';
import { RoomSummary } from '../types/watchParty';
import {
  AVATAR_PALETTE,
  extractRoomCode,
  getSavedAvatarColor,
  getSavedDisplayName,
  getSavedEmail,
  saveAvatarColor,
  saveDisplayName,
  saveEmail,
  saveRecentRoom,
} from '../utils/identity';
import Avatar from './Avatar';

interface JoinRoomModalProps {
  open: boolean;
  initialRoomCode?: string;
  onClose: () => void;
}

export default function JoinRoomModal({ open, initialRoomCode = '', onClose }: JoinRoomModalProps) {
  const navigate = useNavigate();
  const [roomInput, setRoomInput] = useState(initialRoomCode);
  const [displayName, setDisplayName] = useState(getSavedDisplayName() || '');
  const [email, setEmail] = useState(getSavedEmail() || '');
  const [avatarColor, setAvatarColor] = useState(getSavedAvatarColor());
  const [passcode, setPasscode] = useState('');
  const [preview, setPreview] = useState<RoomSummary | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (initialRoomCode) {
      setRoomInput(initialRoomCode);
    }
  }, [initialRoomCode]);

  const parsedCode = extractRoomCode(roomInput);

  useEffect(() => {
    if (!open) return;
    if (!parsedCode || parsedCode.length < 4) {
      setPreview(null);
      setError('');
      return;
    }

    const timer = setTimeout(async () => {
      setChecking(true);
      setError('');
      try {
        const res = await fetch(`/api/rooms/${encodeURIComponent(parsedCode)}`);
        const data = await res.json();
        if (!res.ok) {
          setPreview(null);
          setError(data.error || 'Room not found.');
        } else {
          setPreview(data.room);
        }
      } catch {
        setPreview(null);
        setError('Unable to reach server to check room.');
      } finally {
        setChecking(false);
      }
    }, 280);

    return () => clearTimeout(timer);
  }, [open, parsedCode]);

  if (!open) return null;

  async function handleJoin(e: React.FormEvent) {
    e.preventDefault();
    const code = extractRoomCode(roomInput);
    const cleanName = displayName.trim();

    if (!code) {
      setError('Please enter a room code or paste an invitation link.');
      return;
    }
    if (!cleanName) {
      setError('Please enter your display name.');
      return;
    }

    setJoining(true);
    setError('');
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(code)}`);
      const rawText = await res.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error('Backend server is unreachable. Ensure the Node Web Service is running.');
      }
      if (!res.ok) {
        throw new Error(data.error || 'Room not found.');
      }

      const room: RoomSummary = data.room;
      if (room.hasPasscode) {
        const verifyRes = await fetch(`/api/rooms/${encodeURIComponent(code)}/verify-passcode`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode: passcode.trim() }),
        });
        const verifyData = await verifyRes.json();
        if (!verifyRes.ok || !verifyData.valid) {
          throw new Error(verifyData.error || 'Incorrect room passcode.');
        }
      }

      saveDisplayName(cleanName);
      if (email.trim()) saveEmail(email.trim());
      saveAvatarColor(avatarColor);
      saveRecentRoom({
        id: room.id,
        name: room.name,
        joinedAt: Date.now(),
        role: 'guest',
        privacy: room.privacy,
        hostName: room.hostName,
        allowAddedMembersAsHost: room.allowAddedMembersAsHost,
      });

      onClose();
      navigate(`/room/${room.id}`, {
        state: {
          displayName: cleanName,
          email: email.trim(),
          avatarColor,
          passcode: passcode.trim(),
        },
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to join room.');
    } finally {
      setJoining(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#0d1422] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
              <Users className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-lg font-bold text-white">Join Watch Party</h2>
              <p className="text-xs text-slate-400">Enter a room code or paste your invite link</p>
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

        <form onSubmit={handleJoin} className="space-y-4 p-6">
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Room Code or Invitation Link
            </label>
            <input
              type="text"
              value={roomInput}
              onChange={(e) => setRoomInput(e.target.value)}
              placeholder="e.g. AR7X-92KM or http://localhost:5173/room/AR7X-92KM"
              className="font-mono-code w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20"
            />
          </div>

          {checking && (
            <div className="rounded-xl border border-white/10 bg-[#070b12]/70 px-4 py-3 text-xs text-slate-400">
              Looking up room <span className="font-mono-code text-white">{parsedCode}</span>...
            </div>
          )}

          {preview && !checking && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-300">
                      <Radio className="h-3 w-3 animate-pulse" />
                      Active Room
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-slate-400">
                      {preview.privacy === 'private' ? <Lock className="h-3 w-3" /> : <Globe className="h-3 w-3" />}
                      {preview.privacy === 'private' ? 'Private' : 'Open Lobby'}
                    </span>
                  </div>
                  <h3 className="mt-1.5 text-base font-bold text-white">{preview.name}</h3>
                  <p className="text-xs text-slate-400">
                    Hosted by <span className="text-slate-200">{preview.hostName}</span> •{' '}
                    {preview.participantCount} {preview.participantCount === 1 ? 'viewer' : 'viewers'} online
                  </p>
                </div>
                <span className="font-mono-code rounded-lg border border-white/10 bg-[#070b12] px-2.5 py-1 text-xs font-semibold text-emerald-300">
                  {preview.id}
                </span>
              </div>

              {preview.participantsPreview.length > 0 && (
                <div className="mt-3 flex items-center gap-2 border-t border-white/10 pt-3">
                  <div className="flex -space-x-2">
                    {preview.participantsPreview.map((p) => (
                      <Avatar key={p.id} name={p.name} color={p.avatarColor} size="xs" isHost={p.isHost} />
                    ))}
                  </div>
                  <span className="text-xs text-slate-300">
                    In room: {preview.participantsPreview.map((p) => p.name).join(', ')}
                    {preview.participantCount > preview.participantsPreview.length ? '…' : ''}
                  </span>
                </div>
              )}
            </div>
          )}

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
                placeholder="e.g. Jordan"
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20"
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
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Your Email {preview?.requiresEmailInvite ? '(Required for this room)' : '(Optional — unlocks co-host if added)'}
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@gmail.com"
              className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20"
            />
          </div>

          {preview?.hasPasscode && (
            <div>
              <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
                Room Passcode Required
              </label>
              <input
                type="password"
                value={passcode}
                onChange={(e) => setPasscode(e.target.value)}
                placeholder="Enter passcode from your host"
                className="w-full rounded-xl border border-white/10 bg-[#070b12] px-4 py-2.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-cyan-500 focus:ring-2 focus:ring-cyan-500/20"
              />
            </div>
          )}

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
              disabled={joining}
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-2.5 text-sm font-semibold text-slate-950 shadow-lg shadow-cyan-500/20 transition hover:bg-cyan-400 disabled:opacity-50"
            >
              {joining ? 'Joining...' : 'Enter Watch Party'}
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
