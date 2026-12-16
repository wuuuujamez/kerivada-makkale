import { useEffect, useState } from 'react';
import { copyTextReliable } from '../utils/clipboard';
import { Check, Copy, ExternalLink, Mail, Send, X } from 'lucide-react';

interface SendEmailModalProps {
  open: boolean;
  onClose: () => void;
  roomId: string;
  roomName: string;
  senderName: string;
  invitedEmails: string[];
  isStreamingOrSharing?: boolean;
  streamTitle?: string;
}

export default function SendEmailModal({
  open,
  onClose,
  roomId,
  roomName,
  senderName,
  invitedEmails,
  isStreamingOrSharing = false,
  streamTitle = '',
}: SendEmailModalProps) {
  const roomUrl = `${window.location.origin}/room/${roomId}`;

  const defaultSubject = isStreamingOrSharing
    ? `${senderName} is live streaming in "${roomName}" — Join now!`
    : `${senderName} invited you to "${roomName}" on കേറിവാട മക്കളെ`;

  const defaultMessage = isStreamingOrSharing
    ? `Hey!\n\n${senderName} is currently hosting/streaming${streamTitle ? ` (${streamTitle})` : ''} in "${roomName}".\n\nJoin the room here: ${roomUrl}\nRoom Code: ${roomId}`
    : `Hey!\n\nYou've been added to "${roomName}" on കേറിവാട മക്കളെ. You can join anytime and host or stream together!\n\nJoin link: ${roomUrl}\nRoom Code: ${roomId}`;

  const [recipientsInput, setRecipientsInput] = useState(invitedEmails.join(', '));
  const [subject, setSubject] = useState(defaultSubject);
  const [message, setMessage] = useState(defaultMessage);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [resultInfo, setResultInfo] = useState<{
    mode: 'smtp' | 'mailto';
    sentTo: string[];
    mailtoUrl?: string;
  } | null>(null);
  const [copiedBody, setCopiedBody] = useState(false);

  useEffect(() => {
    if (open) {
      setRecipientsInput((prev) => prev || invitedEmails.join(', '));
      setSubject(defaultSubject);
      setMessage(defaultMessage);
      setError('');
      setResultInfo(null);
    }
  }, [open, invitedEmails.join(','), isStreamingOrSharing, streamTitle]);

  if (!open) return null;

  async function handleSend(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    setResultInfo(null);
    setSending(true);
    try {
      const res = await fetch(`/api/rooms/${encodeURIComponent(roomId)}/send-email`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          recipients: recipientsInput,
          subject,
          message,
          roomUrl,
          senderName,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not send email.');
      }
      setResultInfo(data);
      if (data.mode === 'mailto' && data.mailtoUrl) {
        window.open(data.mailtoUrl, '_blank', 'noopener,noreferrer');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send email.');
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
      <div className="relative max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl border border-white/10 bg-[#0d1422] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/10 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Mail className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Send Email Notification</h2>
              <p className="text-xs text-slate-400">
                Invite or notify friends while hosting or streaming
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSend} className="space-y-4 p-6">
          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Recipient Emails (comma-separated)
            </label>
            <input
              type="text"
              value={recipientsInput}
              onChange={(e) => setRecipientsInput(e.target.value)}
              placeholder="friend1@gmail.com, friend2@gmail.com"
              className="w-full rounded-xl border border-white/10 bg-[#070b12] px-3.5 py-2.5 text-sm text-white placeholder-slate-500 outline-none focus:border-emerald-500"
            />
            <p className="mt-1 text-[11px] text-slate-400">
              Emailed friends are also added to this room so they can join and host anytime.
            </p>
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Subject
            </label>
            <input
              type="text"
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#070b12] px-3.5 py-2 text-sm text-white outline-none focus:border-emerald-500"
            />
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-semibold uppercase tracking-wider text-slate-300">
              Message
            </label>
            <textarea
              rows={4}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              className="w-full rounded-xl border border-white/10 bg-[#070b12] px-3.5 py-2 text-xs leading-relaxed text-white outline-none focus:border-emerald-500 sm:text-sm"
            />
          </div>

          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-300">
              {error}
            </div>
          )}

          {resultInfo && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-200">
              {resultInfo.mode === 'smtp' ? (
                <span>Email sent directly to: {resultInfo.sentTo.join(', ')}</span>
              ) : (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>Email draft ready for {resultInfo.sentTo.length} recipient(s).</span>
                  <div className="flex items-center gap-2">
                    {resultInfo.mailtoUrl && (
                      <a
                        href={resultInfo.mailtoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg bg-emerald-500 px-2.5 py-1 font-semibold text-slate-950 hover:bg-emerald-400"
                      >
                        Open Email App
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyTextReliable(`${subject}\n\n${message}`);
                        if (ok) {
                          setCopiedBody(true);
                          setTimeout(() => setCopiedBody(false), 1800);
                        }
                      }}
                      className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/5 px-2.5 py-1 text-slate-200 hover:bg-white/10"
                    >
                      {copiedBody ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                      {copiedBody ? 'Copied' : 'Copy Text'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 px-4 py-2 text-xs font-medium text-slate-300 hover:bg-white/5 sm:text-sm"
            >
              Close
            </button>
            <button
              type="submit"
              disabled={sending}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-500 px-5 py-2 text-xs font-bold text-slate-950 transition hover:bg-emerald-400 disabled:opacity-50 sm:text-sm"
            >
              <Send className="h-3.5 w-3.5" />
              {sending ? 'Sending...' : 'Send Email'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
