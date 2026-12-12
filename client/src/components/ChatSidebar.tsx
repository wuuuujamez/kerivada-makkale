import { useEffect, useRef, useState } from 'react';
import { ArrowDown, Crown, ImagePlus, Send, Smile, X } from 'lucide-react';
import { ChatMessage, Participant } from '../types/watchParty';
import { formatMessageTimestamp } from '../utils/identity';
import Avatar from './Avatar';

const EMOJI_LIST = [
  '⚽', '🏀', '🏈', '🏏', '🎾', '🏎️', '🏆', '🥇',
  '🔥', '👏', '🙌', '😱', '🤯', '🥳', '🎉', '💪',
  '😂', '😭', '😤', '👀', '💯', '⚡', '❤️', '🚩',
];

async function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const img = new Image();
      img.onerror = () => resolve(dataUrl);
      img.onload = () => {
        const maxDim = 1280;
        let { width, height } = img;
        if (width <= maxDim && height <= maxDim && dataUrl.length < 900_000) {
          resolve(dataUrl);
          return;
        }
        const scale = Math.min(1, maxDim / Math.max(width, height));
        width = Math.round(width * scale);
        height = Math.round(height * scale);
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.82));
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

interface ChatSidebarProps {
  messages: ChatMessage[];
  participants: Participant[];
  selfUserId: string;
  onSendMessage: (payload: { text: string; imageUrl?: string }) => void;
}

export default function ChatSidebar({
  messages,
  participants,
  selfUserId,
  onSendMessage,
}: ChatSidebarProps) {
  const [text, setText] = useState('');
  const [pendingImage, setPendingImage] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);
  const [emojiOpen, setEmojiOpen] = useState(false);
  const [autoScroll, setAutoScroll] = useState(true);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const bottomRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const onlineParticipants = participants.filter((p) => p.online);

  useEffect(() => {
    if (autoScroll) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, autoScroll]);

  function handleScroll() {
    const el = scrollContainerRef.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 70;
    setAutoScroll(nearBottom);
  }

  async function handleFileSelect(file: File | null | undefined) {
    if (!file || !file.type.startsWith('image/')) return;
    try {
      const compressed = await compressImageFile(file);
      setPendingImage(compressed);
    } catch {
      // Ignore unreadable image
    }
  }

  function handlePaste(e: React.ClipboardEvent<HTMLInputElement>) {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (const item of items) {
      if (item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          handleFileSelect(file);
          break;
        }
      }
    }
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const clean = text.trim();
    if (!clean && !pendingImage) return;
    onSendMessage({
      text: clean,
      ...(pendingImage ? { imageUrl: pendingImage } : {}),
    });
    setText('');
    setPendingImage(null);
    setEmojiOpen(false);
    setAutoScroll(true);
  }

  function insertEmoji(emoji: string) {
    setText((prev) => `${prev}${emoji}`);
  }

  return (
    <div className="flex h-full flex-col">
      {/* Online Friends Strip */}
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
        <div className="flex items-center gap-2">
          <span className="h-2 w-2 rounded-full bg-emerald-400" />
          <span className="text-xs font-semibold text-slate-300">
            {onlineParticipants.length} {onlineParticipants.length === 1 ? 'Friend' : 'Friends'} Online
          </span>
        </div>
        <div className="flex -space-x-1.5">
          {onlineParticipants.slice(0, 5).map((p) => (
            <Avatar key={p.id} name={p.name} color={p.avatarColor} avatarUrl={p.avatarUrl} size="xs" isHost={p.isHost} />
          ))}
        </div>
      </div>

      {/* Message Feed */}
      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        className="relative flex-1 space-y-3 overflow-y-auto px-4 py-3"
      >
        {messages.map((msg) => {
          if (msg.type === 'system') {
            return (
              <div key={msg.id} className="flex justify-center">
                <span className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-center text-[11px] text-slate-400">
                  {msg.text}
                </span>
              </div>
            );
          }

          const isSelf = msg.senderId === selfUserId;
          return (
            <div key={msg.id} className="group flex items-start gap-2.5 rounded-xl px-1.5 py-1 transition hover:bg-white/[0.03]">
              <Avatar
                name={msg.senderName || '?'}
                color={msg.avatarColor || '#5865f2'}
                avatarUrl={msg.avatarUrl}
                size="sm"
                isHost={msg.isHost}
              />
              <div className="min-w-0 flex-1">
                <div className="flex items-baseline gap-1.5">
                  <span
                    className={`truncate text-xs font-bold ${
                      isSelf ? 'text-emerald-300' : 'text-slate-100'
                    }`}
                  >
                    {msg.senderName}
                  </span>
                  {msg.isHost && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-400/15 px-1 py-0.2 text-[9px] font-bold uppercase text-amber-300">
                      <Crown className="h-2.5 w-2.5" /> Host
                    </span>
                  )}
                  <span className="font-mono-code text-[10px] text-slate-500">
                    {formatMessageTimestamp(msg.timestamp)}
                  </span>
                </div>
                {msg.text && (
                  <p className="mt-0.5 break-words text-[13px] leading-relaxed text-slate-200">{msg.text}</p>
                )}
                {msg.imageUrl && (
                  <button
                    type="button"
                    onClick={() => setLightboxImage(msg.imageUrl || null)}
                    className="mt-1.5 block overflow-hidden rounded-xl border border-white/10 bg-black/40 transition hover:border-emerald-400/50"
                  >
                    <img
                      src={msg.imageUrl}
                      alt="Shared in chat"
                      className="max-h-48 max-w-full object-contain"
                    />
                  </button>
                )}
              </div>
            </div>
          );
        })}
        <div ref={bottomRef} />
      </div>

      {!autoScroll && (
        <div className="flex justify-center pb-2">
          <button
            type="button"
            onClick={() => {
              setAutoScroll(true);
              bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
            }}
            className="inline-flex items-center gap-1 rounded-full bg-emerald-500 px-3 py-1 text-[11px] font-semibold text-slate-950 shadow-lg"
          >
            <ArrowDown className="h-3 w-3" />
            Latest messages
          </button>
        </div>
      )}

      {/* Message Composer */}
      <div className="relative border-t border-white/10 p-3">
        {emojiOpen && (
          <div className="absolute bottom-full left-3 right-3 z-20 mb-2 grid grid-cols-8 gap-1 rounded-xl border border-white/10 bg-[#11192b] p-2.5 shadow-2xl">
            {EMOJI_LIST.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => insertEmoji(emoji)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-lg transition hover:scale-110 hover:bg-white/10"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}

        {pendingImage && (
          <div className="mb-2 flex items-center justify-between gap-2 rounded-xl border border-white/10 bg-[#070b12] p-2">
            <div className="flex items-center gap-2">
              <img
                src={pendingImage}
                alt="Attachment preview"
                className="h-12 w-12 rounded-lg object-cover ring-1 ring-white/10"
              />
              <span className="text-xs text-slate-300">Image ready to send</span>
            </div>
            <button
              type="button"
              onClick={() => setPendingImage(null)}
              className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-rose-400"
              title="Remove image"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        )}

        <input
          ref={fileInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            handleFileSelect(e.target.files?.[0]);
            e.target.value = '';
          }}
        />

        <form onSubmit={handleSubmit} className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#070b12] px-2.5 py-1.5 focus-within:border-emerald-500/60">
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="rounded-lg p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-emerald-300"
            title="Send an image"
          >
            <ImagePlus className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={() => setEmojiOpen((o) => !o)}
            className={`rounded-lg p-1.5 transition ${
              emojiOpen ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:bg-white/10 hover:text-white'
            }`}
            title="Insert emoji"
          >
            <Smile className="h-4 w-4" />
          </button>

          <input
            type="text"
            value={text}
            onChange={(e) => setText(e.target.value)}
            onPaste={handlePaste}
            maxLength={1000}
            placeholder="Message or paste image..."
            className="min-w-0 flex-1 bg-transparent py-1 text-xs text-white placeholder-slate-500 outline-none sm:text-sm"
          />

          <button
            type="submit"
            disabled={!text.trim() && !pendingImage}
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500 text-slate-950 transition hover:bg-emerald-400 disabled:opacity-40"
            title="Send message"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        </form>
      </div>

      {/* Fullscreen Image Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4 backdrop-blur-sm"
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            className="absolute right-4 top-4 rounded-xl bg-white/10 p-2 text-white hover:bg-white/20"
            aria-label="Close image preview"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxImage}
            alt="Chat attachment"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[90vh] max-w-[92vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}
    </div>
  );
}
