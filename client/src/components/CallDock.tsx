import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AudioLines,
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  MonitorOff,
  MonitorUp,
  PhoneCall,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { LocalAudioPref, Participant } from '../types/watchParty';
import { CallStatus } from '../hooks/useWebRTC';
import Avatar from './Avatar';
import VolumeHoverSlider from './VolumeHoverSlider';
import { unlockAudioElement } from '../utils/backgroundAudio';

const QUICK_REACTIONS = ['⚽', '🔥', '👏', '😱', '🏆', '🎉'];

interface VideoTileProps {
  participant: Participant;
  stream: MediaStream | null;
  isSelf: boolean;
  isSpeaking: boolean;
  deafened: boolean;
  connectionState?: string;
  localAudioPref: LocalAudioPref;
  fillCell?: boolean;
  onToggleLocalMute: () => void;
  onChangeLocalVolume: (volume: number) => void;
}

function VideoTile({
  participant,
  stream,
  isSelf,
  isSpeaking,
  deafened,
  connectionState,
  localAudioPref,
  fillCell = false,
  onToggleLocalMute,
  onChangeLocalVolume,
}: VideoTileProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const audioUnlockedRef = useRef(false);

  const hasVideo = Boolean(stream && participant.camOn && stream.getVideoTracks().some((t) => t.enabled));
  const isLocallyMuted = deafened || localAudioPref.muted || localAudioPref.volume === 0;

  // Prime remote audio element on first user gesture so background tracks auto-play without NotAllowedError
  useEffect(() => {
    if (isSelf) return;
    const handleUnlock = () => {
      const audioEl = audioRef.current;
      if (!audioEl || audioUnlockedRef.current || audioEl.srcObject) return;
      unlockAudioElement(audioEl).then((ok) => {
        if (ok) audioUnlockedRef.current = true;
      });
    };
    window.addEventListener('pointerdown', handleUnlock, { passive: true });
    window.addEventListener('touchstart', handleUnlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', handleUnlock);
      window.removeEventListener('touchstart', handleUnlock);
    };
  }, [isSelf]);

  // Dedicated audio element for remote participants — never unmounted or resized when camera turns off
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl || isSelf) return;

    if (!stream) {
      audioEl.srcObject = null;
      return;
    }

    const audioTracks = stream.getAudioTracks();
    if (audioTracks.length > 0) {
      audioEl.removeAttribute('src');
      audioEl.srcObject = new MediaStream(audioTracks);
      audioEl.volume = Math.max(0, Math.min(1, localAudioPref.volume));
      audioEl.muted = isLocallyMuted;
      audioEl.play().catch(() => {});
    } else {
      audioEl.srcObject = null;
    }

    const handleAddTrack = () => {
      const tracks = stream.getAudioTracks();
      if (tracks.length > 0 && audioRef.current) {
        audioRef.current.removeAttribute('src');
        audioRef.current.srcObject = new MediaStream(tracks);
        audioRef.current.volume = Math.max(0, Math.min(1, localAudioPref.volume));
        audioRef.current.muted = isLocallyMuted;
        audioRef.current.play().catch(() => {});
      }
    };

    const resumeAudioIfNeeded = () => {
      const el = audioRef.current;
      if (!el || isLocallyMuted || stream.getAudioTracks().length === 0) return;
      if (el.paused) {
        el.play().catch(() => {});
      }
    };

    let visibilityTimer: ReturnType<typeof setTimeout> | null = null;
    const handleVisibility = () => {
      resumeAudioIfNeeded();
      if (visibilityTimer) clearTimeout(visibilityTimer);
      visibilityTimer = setTimeout(resumeAudioIfNeeded, 250);
    };

    const handleAudioPause = () => {
      resumeAudioIfNeeded();
    };

    stream.addEventListener('addtrack', handleAddTrack);
    document.addEventListener('visibilitychange', handleVisibility);
    audioEl.addEventListener('pause', handleAudioPause);
    window.addEventListener('pointerdown', resumeAudioIfNeeded, { passive: true });
    window.addEventListener('android-keep-alive-resume', handleVisibility);
    return () => {
      if (visibilityTimer) clearTimeout(visibilityTimer);
      stream.removeEventListener('addtrack', handleAddTrack);
      document.removeEventListener('visibilitychange', handleVisibility);
      audioEl.removeEventListener('pause', handleAudioPause);
      window.removeEventListener('pointerdown', resumeAudioIfNeeded);
      window.removeEventListener('android-keep-alive-resume', handleVisibility);
    };
  }, [stream, isSelf, participant.micOn, isLocallyMuted, localAudioPref.volume]);

  // Apply per-user local volume and local mute without touching srcObject
  useEffect(() => {
    const audioEl = audioRef.current;
    if (!audioEl || isSelf) return;
    audioEl.volume = Math.max(0, Math.min(1, localAudioPref.volume));
    audioEl.muted = isLocallyMuted;
    if (!isLocallyMuted && audioEl.srcObject && audioEl.paused) {
      audioEl.play().catch(() => {});
    }
  }, [isSelf, localAudioPref.volume, isLocallyMuted]);

  // Dedicated muted video element (only renders video)
  useEffect(() => {
    const videoEl = videoRef.current;
    if (!videoEl) return;
    if (stream && hasVideo) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      videoEl.play().catch(() => {});
    } else {
      videoEl.srcObject = null;
    }
  }, [stream, hasVideo]);

  return (
    <div
      className={`relative flex w-full flex-col items-center justify-center overflow-hidden rounded-xl border bg-[#090f1b] transition-all duration-200 ${
        fillCell ? 'h-full min-h-[140px]' : 'aspect-video'
      } ${
        isSpeaking
          ? 'border-emerald-400 shadow-lg shadow-emerald-500/20 ring-2 ring-emerald-400/50'
          : 'border-white/10'
      }`}
    >
      {/* Always-mounted audio element for remote peers, independent of camera state */}
      {!isSelf && <audio ref={audioRef} autoPlay playsInline />}

      {hasVideo ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          muted
          className={`h-full w-full object-cover ${isSelf ? '-scale-x-100' : ''}`}
        />
      ) : (
        <div className="flex flex-col items-center justify-center p-3">
          <Avatar
            name={participant.name}
            color={participant.avatarColor}
            avatarUrl={participant.avatarUrl}
            size="md"
            isHost={participant.isHost}
            isSpeaking={isSpeaking}
          />
        </div>
      )}

      {/* Bottom Name & Status Pill */}
      <div className="absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/40 to-transparent px-2.5 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {!isSelf && connectionState && (
            <span
              title={`WebRTC: ${connectionState}`}
              className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                connectionState === 'connected' || connectionState === 'completed'
                  ? 'bg-emerald-400'
                  : connectionState === 'failed'
                    ? 'bg-rose-500'
                    : 'bg-amber-400 animate-pulse'
              }`}
            />
          )}
          <span className="truncate text-[11px] font-semibold text-white">
            {participant.name}
            {isSelf ? ' (You)' : ''}
          </span>
        </div>

        <div className="flex items-center gap-1">
          {participant.micOn ? (
            <Mic className={`h-3 w-3 ${isSpeaking ? 'text-emerald-400' : 'text-slate-200'}`} />
          ) : (
            <MicOff className="h-3 w-3 text-rose-400" />
          )}
        </div>
      </div>

      {isSpeaking && !isLocallyMuted && (
        <div className="absolute left-2 top-2 rounded-full bg-emerald-500/90 px-1.5 py-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-950">
          Speaking
        </div>
      )}

      {isSelf && deafened && (
        <div className="absolute right-2 top-2 rounded-full bg-rose-500/85 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
          Deafened
        </div>
      )}

      {!isSelf && isLocallyMuted && (
        <div className="absolute left-2 top-2 rounded-full bg-rose-500/85 px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider text-white">
          {deafened ? 'Deafened' : 'Muted for you'}
        </div>
      )}

      {/* Per-user local mute & hover/tap volume adjuster (only affects your audio) */}
      {!isSelf && (
        <VolumeHoverSlider
          volume={deafened ? 0 : localAudioPref.volume}
          muted={isLocallyMuted}
          onToggleMute={onToggleLocalMute}
          onChangeVolume={onChangeLocalVolume}
          title={
            isLocallyMuted
              ? `Unmute ${participant.name} for you`
              : `Adjust ${participant.name}'s volume for you`
          }
          ariaLabel={`Volume for ${participant.name}`}
          className="absolute right-1.5 top-1.5 z-20 rounded-lg bg-black/70 px-1.5 py-1 backdrop-blur-md"
          buttonClassName={
            isLocallyMuted
              ? 'rounded p-0.5 bg-rose-500 text-white hover:bg-rose-400'
              : 'rounded p-0.5 text-emerald-400 hover:bg-white/10'
          }
          sliderWidthClass="w-16"
          expandedWidthClass="group-hover/vol:w-24"
          iconSize="sm"
        />
      )}
    </div>
  );
}

interface VideoTilesGridProps {
  participants: Participant[];
  selfUserId: string;
  inCall: boolean;
  deafened: boolean;
  compact?: boolean;
  wide?: boolean;
  localMediaStream: MediaStream | null;
  remoteCameraStreams: Record<string, MediaStream>;
  peerStatuses: Record<string, string>;
  activeSpeakers: Set<string>;
  localAudioPrefs: Record<string, LocalAudioPref>;
  onToggleLocalMute: (userId: string) => void;
  onChangeLocalVolume: (userId: string, volume: number) => void;
  onJoinCall: () => void;
}

export function VideoTilesGrid({
  participants,
  selfUserId,
  inCall,
  deafened,
  compact = false,
  wide = false,
  localMediaStream,
  remoteCameraStreams,
  peerStatuses,
  activeSpeakers,
  localAudioPrefs,
  onToggleLocalMute,
  onChangeLocalVolume,
  onJoinCall,
}: VideoTilesGridProps) {
  const callParticipants = participants.filter((p) => p.online && p.inCall);

  if (callParticipants.length === 0) {
    if (compact) return null;
    return (
      <div className="flex h-full flex-col items-center justify-center p-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-2xl border border-emerald-500/25 bg-emerald-500/10 text-emerald-400">
          <Video className="h-6 w-6" />
        </div>
        <h3 className="mt-4 text-sm font-bold text-white">Voice & Video Grid</h3>
        <p className="mt-1.5 max-w-[230px] text-xs leading-relaxed text-slate-400">
          {inCall
            ? 'Connecting your call...'
            : 'Join the call to see friends here while watching together.'}
        </p>
        {!inCall && (
          <button
            type="button"
            onClick={onJoinCall}
            className="mt-4 inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400"
          >
            <PhoneCall className="h-3.5 w-3.5" />
            Join Voice & Video
          </button>
        )}
      </div>
    );
  }

  const count = callParticipants.length;
  const wideGridClass =
    count === 1
      ? 'grid-cols-1 grid-rows-1'
      : count === 2
        ? 'grid-cols-1 grid-rows-2 sm:grid-cols-2 sm:grid-rows-1'
        : count <= 4
          ? 'grid-cols-2 grid-rows-2'
          : count <= 6
            ? 'grid-cols-2 grid-rows-3 sm:grid-cols-3 sm:grid-rows-2'
            : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 auto-rows-fr';

  return (
    <div
      className={
        compact
          ? 'max-h-[205px] shrink-0 overflow-y-auto border-b border-white/10 bg-[#080d17] p-2.5'
          : wide
            ? 'h-full min-h-0 flex-1 overflow-y-auto p-3'
            : 'flex-1 overflow-y-auto p-3'
      }
    >
      <div
        className={`grid gap-2.5 ${
          compact
            ? 'grid-cols-2'
            : wide
              ? `h-full w-full ${wideGridClass}`
              : 'grid-cols-2'
        }`}
      >
        {callParticipants.map((participant) => {
          const isSelf = participant.id === selfUserId;
          const stream = isSelf ? localMediaStream : remoteCameraStreams[participant.socketId] || null;
          const localPref = localAudioPrefs[participant.id] ?? { muted: false, volume: 1 };
          return (
            <div key={participant.id} className={wide ? 'h-full min-h-0 w-full' : 'w-full'}>
              <VideoTile
                participant={participant}
                stream={stream}
                isSelf={isSelf}
                isSpeaking={activeSpeakers.has(participant.id)}
                deafened={deafened}
                fillCell={wide}
                connectionState={isSelf ? undefined : peerStatuses[participant.socketId]}
                localAudioPref={localPref}
                onToggleLocalMute={() => onToggleLocalMute(participant.id)}
                onChangeLocalVolume={(vol) => onChangeLocalVolume(participant.id, vol)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface CallDockProps {
  inCall: boolean;
  callStatus: CallStatus;
  micOn: boolean;
  camOn: boolean;
  deafened: boolean;
  noiseCancellation: boolean;
  aiNoiseActive: boolean;
  isScreenSharing: boolean;
  canShareScreen: boolean;
  permissionNotice: string | null;
  onJoinCall: () => void;
  onLeaveCall: () => void;
  onToggleMic: () => void;
  onToggleCam: () => void;
  onToggleDeafen: () => void;
  onToggleNoiseCancellation: () => void;
  onStartScreenShare: () => void;
  onStopScreenShare: () => void;
  onSendReaction: (emoji: string) => void;
}

export default function CallDock({
  inCall,
  callStatus,
  micOn,
  camOn,
  deafened,
  noiseCancellation,
  aiNoiseActive,
  isScreenSharing,
  canShareScreen,
  permissionNotice,
  onJoinCall,
  onLeaveCall,
  onToggleMic,
  onToggleCam,
  onToggleDeafen,
  onToggleNoiseCancellation,
  onStartScreenShare,
  onStopScreenShare,
  onSendReaction,
}: CallDockProps) {
  return (
    <div className="flex flex-col gap-3">
      {/* Control Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-[#0c1320]/90 px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {!inCall ? (
            <button
              type="button"
              onClick={onJoinCall}
              className="inline-flex items-center gap-2 rounded-xl bg-emerald-500 px-4 py-2 text-xs font-bold text-slate-950 shadow-lg shadow-emerald-500/20 transition hover:bg-emerald-400 sm:text-sm"
            >
              <PhoneCall className="h-4 w-4" />
              Join Voice & Video
            </button>
          ) : (
            <>
              <button
                type="button"
                onClick={onToggleMic}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                  micOn
                    ? 'bg-white/10 text-white hover:bg-white/15'
                    : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40 hover:bg-rose-500/30'
                }`}
              >
                {micOn ? <Mic className="h-4 w-4 text-emerald-400" /> : <MicOff className="h-4 w-4" />}
                {micOn ? 'Mute' : 'Unmute'}
              </button>

              <button
                type="button"
                onClick={onToggleCam}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                  camOn
                    ? 'bg-white/10 text-white hover:bg-white/15'
                    : 'bg-rose-500/20 text-rose-300 ring-1 ring-rose-500/40 hover:bg-rose-500/30'
                }`}
              >
                {camOn ? <Video className="h-4 w-4 text-emerald-400" /> : <VideoOff className="h-4 w-4" />}
                {camOn ? 'Cam Off' : 'Cam On'}
              </button>

              <button
                type="button"
                onClick={onToggleNoiseCancellation}
                title={
                  aiNoiseActive
                    ? 'AI RNNoise background noise cancellation'
                    : 'Browser noise cancellation'
                }
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
                  noiseCancellation
                    ? 'border border-emerald-500/35 bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                    : 'border border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-slate-200'
                }`}
              >
                <AudioLines className="h-4 w-4" />
                {noiseCancellation ? 'Noise Cancel' : 'NC Off'}
              </button>

              <button
                type="button"
                onClick={onLeaveCall}
                className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500 px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-rose-400 sm:text-sm"
              >
                <PhoneOff className="h-4 w-4" />
                Leave Call
              </button>
            </>
          )}

          <button
            type="button"
            onClick={onToggleDeafen}
            title={
              deafened
                ? 'Undeafen (restore all audio, mic & camera)'
                : 'Deafen (mute all sound, mic & turn off camera)'
            }
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition sm:text-sm ${
              deafened
                ? 'bg-rose-500/25 text-rose-200 ring-1 ring-rose-500/50 hover:bg-rose-500/35'
                : 'border border-white/10 bg-white/5 text-slate-200 hover:bg-white/10'
            }`}
          >
            {deafened ? <HeadphoneOff className="h-4 w-4 text-rose-400" /> : <Headphones className="h-4 w-4 text-slate-300" />}
            {deafened ? 'Deafened' : 'Deafen'}
          </button>

          {isScreenSharing ? (
            <button
              type="button"
              onClick={onStopScreenShare}
              className="inline-flex items-center gap-1.5 rounded-xl bg-rose-500/20 px-3.5 py-2 text-xs font-semibold text-rose-300 ring-1 ring-rose-500/40 transition hover:bg-rose-500 hover:text-white sm:text-sm"
            >
              <MonitorOff className="h-4 w-4" />
              Stop Screen
            </button>
          ) : (
            <button
              type="button"
              disabled={!canShareScreen}
              onClick={onStartScreenShare}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-white/5 px-3.5 py-2 text-xs font-semibold text-slate-200 transition hover:border-cyan-500/40 hover:bg-cyan-500/15 hover:text-cyan-300 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              <MonitorUp className="h-4 w-4 text-cyan-400" />
              Share Screen
            </button>
          )}
        </div>

        {/* Right: Quick Stadium Reactions & Call Status */}
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-1 rounded-xl border border-white/10 bg-[#070b12] px-2 py-1">
            {QUICK_REACTIONS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => onSendReaction(emoji)}
                className="rounded-lg px-1.5 py-1 text-sm transition hover:scale-125 hover:bg-white/10"
                title={`React ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>

          {inCall && (
            <div className="flex items-center gap-1.5 rounded-full border border-white/10 bg-[#070b12] px-3 py-1 text-[11px] font-medium">
              <Wifi
                className={`h-3.5 w-3.5 ${
                  callStatus === 'connected'
                    ? 'text-emerald-400'
                    : callStatus === 'reconnecting'
                      ? 'text-amber-400 animate-pulse'
                      : 'text-cyan-400 animate-pulse'
                }`}
              />
              <span className="capitalize text-slate-300">{callStatus}</span>
            </div>
          )}
        </div>
      </div>

      {permissionNotice && (
        <div className="flex items-center gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3.5 py-2 text-xs text-amber-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-amber-400" />
          <span>{permissionNotice}</span>
        </div>
      )}
    </div>
  );
}
