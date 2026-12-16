import { useEffect, useState } from 'react';
import { Globe, Lock, Mail, Save, UserCheck, X } from 'lucide-react';
import { RoomSummary } from '../types/watchParty';
import { getOrCreateUserId, getSavedEmail } from '../utils/identity';

interface EditServerModalProps {
  server: (RoomSummary & { invitedEmails?: string[] }) | null;
  onClose: () => void;
  onSaved: (updated: RoomSummary & { invitedEmails?: string[] }) => void;
}

export default function EditServerModal({ server, onClose, onSaved }: EditServerModalProps) {
  const [name, setName] = useState('');
  const [privacy, setPrivacy] = useState<'private' | 'public' | 'invited'>('invited');
  const [invitedEmailsText, setInvitedEmailsText] = useState('');
  const [invitedEmailsDirty, setInvitedEmailsDirty] = useState(false);
  const [allowAddedMembersAsHost, setAllowAddedMembersAsHost] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (server) {
      setName(server.name || '');
      setPrivacy(server.privacy || 'invited');
      setInvitedEmailsText((server.invitedEmails || []).join(', '));
      setInvitedEmailsDirty(false);
      setAllowAddedMembersAsHost(server.allowAddedMembersAsHost ?? true);
      setError('');
    }
  }, [server]);

  if (!server) return null;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!server) return;
    if (!name.trim()) {
      setError('Server name cannot be empty.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(server.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          userId: getOrCreateUserId(),
          email: getSavedEmail(),
          name: name.trim(),
          privacy,
          ...(Array.isArray(server.invitedEmails) || invitedEmailsDirty
            ? { invitedEmails: invitedEmailsText }
            : {}),
          allowAddedMembersAsHost,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not update server.');
      }
      onSaved(data.room);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save changes.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#313338] shadow-2xl">
        <div className="flex items-center justify-between border-b border-black/30 bg-[#2b2d31] px-6 py-4">
          <div>
            <h2 className="text-base font-bold text-white">Edit Server</h2>
            <p className="font-mono-code text-xs text-[#949ba4]">{server.id}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#b5bac1] transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-6">
          <div>
            <label className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
              Server Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={60}
              className="w-full rounded-lg bg-[#1e1f22] px-3.5 py-2.5 text-sm text-white outline-none focus:ring-2 focus:ring-[#5865f2]"
            />
          </div>

          <div>
            <label className="mb-2 block text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
              Server Access
            </label>
            <div className="grid grid-cols-3 gap-2">
              {[
                { id: 'invited' as const, label: 'Added Friends', icon: UserCheck },
                { id: 'private' as const, label: 'Private Link', icon: Lock },
                { id: 'public' as const, label: 'Open Lobby', icon: Globe },
              ].map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setPrivacy(opt.id)}
                  className={`flex items-center gap-1.5 rounded-lg border p-2.5 text-xs font-semibold transition ${
                    privacy === opt.id
                      ? 'border-[#5865f2] bg-[#5865f2]/20 text-white'
                      : 'border-white/10 bg-[#1e1f22] text-[#b5bac1] hover:text-white'
                  }`}
                >
                  <opt.icon className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate">{opt.label}</span>
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#b5bac1]">
              <Mail className="h-3.5 w-3.5 text-[#23a55a]" />
              Added Friend Emails (comma-separated)
            </label>
            <textarea
              rows={2}
              value={invitedEmailsText}
              onChange={(e) => {
                setInvitedEmailsText(e.target.value);
                setInvitedEmailsDirty(true);
              }}
              placeholder="friend1@gmail.com, friend2@gmail.com"
              className="w-full rounded-lg bg-[#1e1f22] px-3.5 py-2 text-xs text-white placeholder-[#949ba4] outline-none focus:ring-2 focus:ring-[#5865f2]"
            />
            <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-[#dbdee1]">
              <input
                type="checkbox"
                checked={allowAddedMembersAsHost}
                onChange={(e) => setAllowAddedMembersAsHost(e.target.checked)}
                className="h-4 w-4 rounded accent-[#5865f2]"
              />
              Allow added members to host &amp; start the server anytime
            </label>
          </div>

          {error && (
            <div className="rounded-lg bg-[#f23f43]/15 px-3 py-2 text-xs text-[#f23f43]">{error}</div>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg px-4 py-2 text-xs font-semibold text-[#dbdee1] hover:underline"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5865f2] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#4752c4] disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
