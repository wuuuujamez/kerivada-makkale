import { useCallback, useEffect, useRef, useState } from 'react';
import { Socket } from 'socket.io-client';
import { Participant, ScreenShareState } from '../types/watchParty';
import { createNoiseSuppressionPipeline, NoiseSuppressionPipeline } from '../utils/noiseSuppression';
import {
  startBackgroundAudioKeepAlive,
  stopBackgroundAudioKeepAlive,
  syncWebCallNotification,
  updateBackgroundMediaSession,
} from '../utils/backgroundAudio';

const ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
];

function isSlowNetwork(): boolean {
  const conn = (navigator as any).connection;
  if (!conn) return false;
  if (conn.saveData) return true;
  return conn.effectiveType === 'slow-2g' || conn.effectiveType === '2g' || conn.effectiveType === '3g';
}

function getAdaptiveVideoConstraints(): MediaTrackConstraints {
  const slow = isSlowNetwork();
  return {
    width: { ideal: slow ? 320 : 480 },
    height: { ideal: slow ? 180 : 270 },
    frameRate: { ideal: slow ? 12 : 18, max: 24 },
  };
}

function applySenderBitrateCaps(pc: RTCPeerConnection) {
  const slow = isSlowNetwork();
  const maxVideoBitrate = slow ? 160_000 : 380_000;
  const maxAudioBitrate = slow ? 32_000 : 48_000;
  for (const sender of pc.getSenders()) {
    if (!sender.track) continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (sender.track.kind === 'video') {
        params.degradationPreference = 'maintain-framerate';
        params.encodings[0].maxBitrate = maxVideoBitrate;
        if (slow) params.encodings[0].maxFramerate = 12;
      } else if (sender.track.kind === 'audio') {
        params.encodings[0].maxBitrate = maxAudioBitrate;
      }
      sender.setParameters(params).catch(() => {});
    } catch {
      // Ignore browsers that disallow setParameters on certain senders
    }
  }
}

export type CallStatus = 'idle' | 'connecting' | 'connected' | 'reconnecting';

interface StreamMeta {
  cameraStreamId?: string;
  screenStreamId?: string;
  musicStreamId?: string;
}

interface UseWebRTCParams {
  socket: Socket | null;
  roomId: string;
  roomName?: string;
  selfUserId: string;
  participants: Participant[];
  screenShare: ScreenShareState;
  musicAudioActive?: boolean;
  onSystemToast?: (message: string) => void;
}

export function useWebRTC({
  socket,
  roomId,
  roomName,
  selfUserId,
  participants,
  screenShare,
  musicAudioActive = false,
  onSystemToast,
}: UseWebRTCParams) {
  const [inCall, setInCall] = useState(false);
  const [callStatus, setCallStatus] = useState<CallStatus>('idle');
  const [micOn, setMicOn] = useState(false);
  const [camOn, setCamOn] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [noiseCancellation, setNoiseCancellation] = useState(true);
  const [aiNoiseActive, setAiNoiseActive] = useState(false);
  const [permissionNotice, setPermissionNotice] = useState<string | null>(null);
  const [localMediaStream, setLocalMediaStream] = useState<MediaStream | null>(null);
  const [localScreenStream, setLocalScreenStream] = useState<MediaStream | null>(null);
  const [localMusicStream, setLocalMusicStream] = useState<MediaStream | null>(null);
  const [remoteCameraStreams, setRemoteCameraStreams] = useState<Record<string, MediaStream>>({});
  const [remoteScreenStream, setRemoteScreenStream] = useState<MediaStream | null>(null);
  const [remoteMusicStream, setRemoteMusicStream] = useState<MediaStream | null>(null);
  const [peerStatuses, setPeerStatuses] = useState<Record<string, string>>({});
  const [activeSpeakers, setActiveSpeakers] = useState<Set<string>>(new Set());

  const pcsRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const makingOfferRef = useRef<Map<string, boolean>>(new Map());
  const ignoreOfferRef = useRef<Map<string, boolean>>(new Map());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const peerMetaRef = useRef<Map<string, StreamMeta>>(new Map());
  const peerUserMapRef = useRef<Map<string, string>>(new Map()); // socketId -> userId

  const localMediaRef = useRef<MediaStream | null>(null);
  const rawMediaRef = useRef<MediaStream | null>(null);
  const noisePipelineRef = useRef<NoiseSuppressionPipeline | null>(null);
  const noiseCancellationRef = useRef(true);
  noiseCancellationRef.current = noiseCancellation;
  const deafenedRef = useRef(false);
  deafenedRef.current = deafened;
  const wasMicOnBeforeDeafenRef = useRef(false);
  const wasCamOnBeforeDeafenRef = useRef(false);
  const localScreenRef = useRef<MediaStream | null>(null);
  const localMusicRef = useRef<MediaStream | null>(null);
  const inCallRef = useRef(false);
  const participantsRef = useRef<Participant[]>(participants);
  participantsRef.current = participants;

  // Keep socketId -> userId mapping fresh
  useEffect(() => {
    const map = new Map<string, string>();
    participants.forEach((p) => map.set(p.socketId, p.id));
    peerUserMapRef.current = map;
  }, [participants]);

  const getLocalStreamMeta = useCallback((): StreamMeta => {
    return {
      cameraStreamId: localMediaRef.current?.id,
      screenStreamId: localScreenRef.current?.id,
      musicStreamId: localMusicRef.current?.id,
    };
  }, []);

  const syncTracksToPeer = useCallback((pc: RTCPeerConnection) => {
    const desiredTracks = new Map<MediaStreamTrack, MediaStream>();
    if (localMediaRef.current) {
      localMediaRef.current.getTracks().forEach((t) => desiredTracks.set(t, localMediaRef.current!));
    }
    if (localScreenRef.current) {
      localScreenRef.current.getTracks().forEach((t) => desiredTracks.set(t, localScreenRef.current!));
    }
    if (localMusicRef.current) {
      localMusicRef.current.getTracks().forEach((t) => desiredTracks.set(t, localMusicRef.current!));
    }

    const senders = pc.getSenders();
    // Remove senders whose track is no longer active
    for (const sender of senders) {
      if (sender.track && !desiredTracks.has(sender.track)) {
        try {
          pc.removeTrack(sender);
        } catch { }
      }
    }
    // Add missing tracks
    const existingTracks = new Set(senders.map((s) => s.track).filter(Boolean));
    for (const [track, stream] of desiredTracks.entries()) {
      if (!existingTracks.has(track)) {
        pc.addTrack(track, stream);
      }
    }
  }, []);

  const closePeer = useCallback((remoteSocketId: string) => {
    const pc = pcsRef.current.get(remoteSocketId);
    if (pc) {
      pc.onicecandidate = null;
      pc.ontrack = null;
      pc.onnegotiationneeded = null;
      pc.oniceconnectionstatechange = null;
      pc.close();
      pcsRef.current.delete(remoteSocketId);
    }
    makingOfferRef.current.delete(remoteSocketId);
    ignoreOfferRef.current.delete(remoteSocketId);
    pendingIceRef.current.delete(remoteSocketId);
    peerMetaRef.current.delete(remoteSocketId);

    setRemoteCameraStreams((prev) => {
      if (!prev[remoteSocketId]) return prev;
      const next = { ...prev };
      delete next[remoteSocketId];
      return next;
    });
    setPeerStatuses((prev) => {
      if (!prev[remoteSocketId]) return prev;
      const next = { ...prev };
      delete next[remoteSocketId];
      return next;
    });
  }, []);

  const sendOfferToPeer = useCallback(
    async (remoteSocketId: string, pc: RTCPeerConnection, iceRestart = false) => {
      if (!socket) return;
      try {
        makingOfferRef.current.set(remoteSocketId, true);
        const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined);
        if (pc.signalingState !== 'stable') return;
        await pc.setLocalDescription(offer);
        applySenderBitrateCaps(pc);
        socket.emit('webrtc-offer', {
          roomId,
          targetSocketId: remoteSocketId,
          offer: pc.localDescription,
          streamMeta: getLocalStreamMeta(),
        });
      } catch {
        // Ignore transient signaling race
      } finally {
        makingOfferRef.current.set(remoteSocketId, false);
      }
    },
    [socket, roomId, getLocalStreamMeta]
  );

  const getOrCreatePeer = useCallback(
    (remoteSocketId: string): RTCPeerConnection => {
      const existing = pcsRef.current.get(remoteSocketId);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });
      pcsRef.current.set(remoteSocketId, pc);
      syncTracksToPeer(pc);

      pc.onicecandidate = (event) => {
        if (event.candidate && socket) {
          socket.emit('webrtc-ice-candidate', {
            roomId,
            targetSocketId: remoteSocketId,
            candidate: event.candidate,
          });
        }
      };

      pc.ontrack = (event) => {
        const stream = event.streams?.[0];
        const track = event.track;
        if (!track) return;
        const meta = peerMetaRef.current.get(remoteSocketId);

        if (stream && meta?.screenStreamId && stream.id === meta.screenStreamId) {
          setRemoteScreenStream(stream);
          stream.onremovetrack = () => {
            if (stream.getTracks().length === 0) {
              setRemoteScreenStream((cur) => (cur?.id === stream.id ? null : cur));
            }
          };
        } else if (stream && meta?.musicStreamId && stream.id === meta.musicStreamId) {
          setRemoteMusicStream(new MediaStream(stream.getAudioTracks()));
          stream.onremovetrack = () => {
            if (stream.getAudioTracks().length === 0) {
              setRemoteMusicStream(null);
            }
          };
        } else {
          setRemoteCameraStreams((prev) => {
            const existing = prev[remoteSocketId];
            const keptTracks = existing
              ? existing.getTracks().filter((t) => t.readyState !== 'ended' && t.id !== track.id && t.kind !== track.kind)
              : [];
            if (track.readyState !== 'ended') {
              keptTracks.push(track);
            }
            return {
              ...prev,
              [remoteSocketId]: new MediaStream(keptTracks),
            };
          });
          track.onended = () => {
            setRemoteCameraStreams((prev) => {
              const existing = prev[remoteSocketId];
              if (!existing) return prev;
              const live = existing.getTracks().filter((t) => t.readyState !== 'ended' && t.id !== track.id);
              return { ...prev, [remoteSocketId]: new MediaStream(live) };
            });
          };
          if (stream) {
            stream.onremovetrack = (ev) => {
              setRemoteCameraStreams((prev) => {
                const existing = prev[remoteSocketId];
                if (!existing) return prev;
                const live = existing.getTracks().filter((t) => t.readyState !== 'ended' && t.id !== ev.track.id);
                return { ...prev, [remoteSocketId]: new MediaStream(live) };
              });
            };
          }
        }
      };

      let disconnectTimer: ReturnType<typeof setTimeout> | null = null;
      pc.oniceconnectionstatechange = () => {
        const state = pc.iceConnectionState;
        setPeerStatuses((prev) => ({ ...prev, [remoteSocketId]: state }));

        if (disconnectTimer) {
          clearTimeout(disconnectTimer);
          disconnectTimer = null;
        }

        if (state === 'disconnected' || state === 'failed') {
          setCallStatus((prev) => (inCallRef.current ? 'reconnecting' : prev));
          if (state === 'failed') {
            pc.restartIce();
            sendOfferToPeer(remoteSocketId, pc, true);
          } else {
            // Auto-recover if stuck in 'disconnected' (yellow dot) on mobile network transitions
            disconnectTimer = setTimeout(() => {
              if (pc.iceConnectionState === 'disconnected') {
                pc.restartIce();
                sendOfferToPeer(remoteSocketId, pc, true);
              }
            }, 3000);
          }
        } else if (state === 'connected' || state === 'completed') {
          setCallStatus((prev) => (inCallRef.current ? 'connected' : prev));
        }
      };

      pc.onnegotiationneeded = async () => {
        await sendOfferToPeer(remoteSocketId, pc);
      };

      return pc;
    },
    [roomId, socket, syncTracksToPeer, sendOfferToPeer]
  );

  const renegotiateAllPeers = useCallback(
    async (targetSocketIds: string[]) => {
      for (const sid of targetSocketIds) {
        if (!sid || sid === socket?.id) continue;
        const pc = getOrCreatePeer(sid);
        syncTracksToPeer(pc);
        await sendOfferToPeer(sid, pc);
      }
    },
    [socket, getOrCreatePeer, syncTracksToPeer, sendOfferToPeer]
  );

  // Clear remoteScreenStream / remoteMusicStream if room share stops
  useEffect(() => {
    if (!screenShare.active) {
      setRemoteScreenStream(null);
    }
  }, [screenShare.active]);

  useEffect(() => {
    if (!musicAudioActive) {
      setRemoteMusicStream(null);
    }
  }, [musicAudioActive]);

  // Socket signaling handlers
  useEffect(() => {
    if (!socket) return;

    const handlePeerJoinedCall = async ({ socketId }: { socketId: string }) => {
      if (!socketId || socketId === socket.id) return;
      if (localMediaRef.current || localScreenRef.current || localMusicRef.current) {
        const pc = getOrCreatePeer(socketId);
        syncTracksToPeer(pc);
        await sendOfferToPeer(socketId, pc);
      }
    };

    const handlePeerLeftCall = ({ socketId }: { socketId: string }) => {
      if (!socketId) return;
      setRemoteCameraStreams((prev) => {
        if (!prev[socketId]) return prev;
        const next = { ...prev };
        delete next[socketId];
        return next;
      });
      // Only close PC completely if nobody is screen sharing on it
      if (!localScreenRef.current) {
        closePeer(socketId);
      }
    };

    const handleOffer = async ({
      fromSocketId,
      offer,
      streamMeta,
    }: {
      fromSocketId: string;
      offer: RTCSessionDescriptionInit;
      streamMeta?: StreamMeta;
    }) => {
      if (!fromSocketId || !offer) return;
      if (streamMeta) {
        peerMetaRef.current.set(fromSocketId, streamMeta);
      }

      const pc = getOrCreatePeer(fromSocketId);
      const polite = (socket.id || '') < fromSocketId;
      const offerCollision = makingOfferRef.current.get(fromSocketId) || pc.signalingState !== 'stable';

      const ignoreOffer = !polite && offerCollision;
      ignoreOfferRef.current.set(fromSocketId, ignoreOffer);
      if (ignoreOffer) return;

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(offer));
        const queued = pendingIceRef.current.get(fromSocketId) || [];
        for (const cand of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => { });
        }
        pendingIceRef.current.delete(fromSocketId);

        syncTracksToPeer(pc);
        applySenderBitrateCaps(pc);
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);

        socket.emit('webrtc-answer', {
          roomId,
          targetSocketId: fromSocketId,
          answer: pc.localDescription,
          streamMeta: getLocalStreamMeta(),
        });
      } catch {
        // Ignore transient SDP race
      }
    };

    const handleAnswer = async ({
      fromSocketId,
      answer,
      streamMeta,
    }: {
      fromSocketId: string;
      answer: RTCSessionDescriptionInit;
      streamMeta?: StreamMeta;
    }) => {
      if (!fromSocketId || !answer) return;
      if (streamMeta) {
        peerMetaRef.current.set(fromSocketId, streamMeta);
      }
      const pc = pcsRef.current.get(fromSocketId);
      if (!pc) return;
      try {
        await pc.setRemoteDescription(new RTCSessionDescription(answer));
        const queued = pendingIceRef.current.get(fromSocketId) || [];
        for (const cand of queued) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => { });
        }
        pendingIceRef.current.delete(fromSocketId);
      } catch {
        // Ignore stale answer
      }
    };

    const handleIceCandidate = async ({
      fromSocketId,
      candidate,
    }: {
      fromSocketId: string;
      candidate: RTCIceCandidateInit;
    }) => {
      if (!fromSocketId || !candidate) return;
      const pc = pcsRef.current.get(fromSocketId);
      if (!pc || !pc.remoteDescription) {
        const list = pendingIceRef.current.get(fromSocketId) || [];
        list.push(candidate);
        pendingIceRef.current.set(fromSocketId, list);
        return;
      }
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // Ignore invalid candidate
      }
    };

    const handleForceStopScreenShare = ({ reason }: { reason?: string }) => {
      if (localScreenRef.current) {
        localScreenRef.current.getTracks().forEach((t) => t.stop());
        localScreenRef.current = null;
        setLocalScreenStream(null);
        for (const pc of pcsRef.current.values()) {
          syncTracksToPeer(pc);
        }
      }
      if (reason) onSystemToast?.(reason);
    };

    const handleForceStopMusicAudio = () => {
      if (localMusicRef.current) {
        localMusicRef.current.getTracks().forEach((t) => t.stop());
        localMusicRef.current = null;
        setLocalMusicStream(null);
        for (const pc of pcsRef.current.values()) {
          syncTracksToPeer(pc);
        }
      }
    };

    socket.on('peer-joined-call', handlePeerJoinedCall);
    socket.on('peer-left-call', handlePeerLeftCall);
    socket.on('webrtc-offer', handleOffer);
    socket.on('webrtc-answer', handleAnswer);
    socket.on('webrtc-ice-candidate', handleIceCandidate);
    socket.on('force-stop-screen-share', handleForceStopScreenShare);
    socket.on('force-stop-music-audio', handleForceStopMusicAudio);

    return () => {
      socket.off('peer-joined-call', handlePeerJoinedCall);
      socket.off('peer-left-call', handlePeerLeftCall);
      socket.off('webrtc-offer', handleOffer);
      socket.off('webrtc-answer', handleAnswer);
      socket.off('webrtc-ice-candidate', handleIceCandidate);
      socket.off('force-stop-screen-share', handleForceStopScreenShare);
      socket.off('force-stop-music-audio', handleForceStopMusicAudio);
    };
  }, [
    socket,
    roomId,
    getOrCreatePeer,
    syncTracksToPeer,
    sendOfferToPeer,
    closePeer,
    getLocalStreamMeta,
    onSystemToast,
  ]);

  // Re-sync inCall status after brief socket reconnect (within 30s server grace window)
  useEffect(() => {
    if (!socket || !inCall) return;
    const self = participants.find((p) => p.id === selfUserId);
    if (self && self.online && self.socketId === socket.id && !self.inCall) {
      socket.emit('call-join', { micOn, camOn });
      const targetSockets = participants
        .filter((p) => p.online && p.inCall && p.socketId !== socket.id)
        .map((p) => p.socketId);
      if (targetSockets.length > 0 && (localMediaRef.current || localScreenRef.current || localMusicRef.current)) {
        renegotiateAllPeers(targetSockets);
      }
    }
  }, [socket, inCall, micOn, camOn, participants, selfUserId, renegotiateAllPeers]);

  // If local user is sharing screen or music audio and a new participant joins, offer stream to them
  useEffect(() => {
    if ((!localScreenRef.current && !localMusicRef.current) || !socket) return;
    const targets = participants
      .filter((p) => p.online && p.socketId !== socket.id && !pcsRef.current.has(p.socketId))
      .map((p) => p.socketId);
    if (targets.length > 0) {
      renegotiateAllPeers(targets);
    }
  }, [participants, socket, renegotiateAllPeers]);

  // Join voice & video call
  const joinCall = useCallback(async (options?: { startMuted?: boolean }) => {
    if (!socket || inCallRef.current) return;
    startBackgroundAudioKeepAlive();
    setCallStatus('connecting');
    setPermissionNotice(null);

    const startMuted = options?.startMuted !== false;
    if (startMuted) {
      localMediaRef.current = null;
      setLocalMediaStream(null);
      inCallRef.current = true;
      setInCall(true);
      setMicOn(false);
      setCamOn(false);
      setCallStatus('connected');

      socket.emit('call-join', { micOn: false, camOn: false });

      if (localScreenRef.current || localMusicRef.current) {
        const targetSockets = participantsRef.current
          .filter((p) => p.online && p.inCall && p.socketId !== socket.id)
          .map((p) => p.socketId);
        if (targetSockets.length > 0) {
          await renegotiateAllPeers(targetSockets);
        }
      }
      return;
    }

    let rawStream: MediaStream | null = null;
    let stream: MediaStream | null = null;
    let hasAudio = false;
    let hasVideo = false;

    if (navigator.mediaDevices?.getUserMedia) {
      try {
          rawStream = await navigator.mediaDevices.getUserMedia({
            audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
            video: getAdaptiveVideoConstraints(),
          });
          hasAudio = rawStream.getAudioTracks().length > 0;
          hasVideo = rawStream.getVideoTracks().length > 0;
        } catch {
          // Fallback to audio-only
          try {
            rawStream = await navigator.mediaDevices.getUserMedia({
              audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
              video: false,
            });
            hasAudio = rawStream.getAudioTracks().length > 0;
            setPermissionNotice('Camera unavailable or denied — joined with microphone only.');
          } catch {
            setPermissionNotice(
              'Camera & microphone permissions denied or no devices found — joined in listen-only mode.'
            );
          }
        }
      } else {
        setPermissionNotice('Media devices require HTTPS or localhost — joined in listen-only mode.');
      }

      rawMediaRef.current = rawStream;
      if (rawStream && hasAudio) {
        const pipeline = await createNoiseSuppressionPipeline(rawStream, noiseCancellationRef.current);
        noisePipelineRef.current = pipeline;
        stream = pipeline.processedStream;
        setAiNoiseActive(pipeline.isAiActive);
      } else {
        stream = rawStream;
        setAiNoiseActive(false);
      }

      localMediaRef.current = stream;
      setLocalMediaStream(stream);
      inCallRef.current = true;
      setInCall(true);
      setMicOn(hasAudio);
      setCamOn(hasVideo);
      setCallStatus('connected');

      socket.emit('call-join', { micOn: hasAudio, camOn: hasVideo });

      // Connect to all existing peers currently in call
      const targetSockets = participantsRef.current
        .filter((p) => p.online && p.inCall && p.socketId !== socket.id)
        .map((p) => p.socketId);
      if (targetSockets.length > 0) {
        await renegotiateAllPeers(targetSockets);
      }
    }, [socket, renegotiateAllPeers]);

  const leaveCall = useCallback(() => {
    if (!socket) return;
    inCallRef.current = false;
    setInCall(false);
    setCallStatus('idle');
    setMicOn(false);
    setCamOn(false);
    wasMicOnBeforeDeafenRef.current = false;
    wasCamOnBeforeDeafenRef.current = false;

    noisePipelineRef.current?.destroy();
    noisePipelineRef.current = null;
    setAiNoiseActive(false);

    if (rawMediaRef.current) {
      rawMediaRef.current.getTracks().forEach((t) => t.stop());
      rawMediaRef.current = null;
    }
    if (localMediaRef.current) {
      localMediaRef.current.getTracks().forEach((t) => t.stop());
      localMediaRef.current = null;
      setLocalMediaStream(null);
    }

    socket.emit('call-leave');

    // Close peer connections unless screen share is still active
    for (const sid of Array.from(pcsRef.current.keys())) {
      if (!localScreenRef.current) {
        closePeer(sid);
      } else {
        const pc = pcsRef.current.get(sid);
        if (pc) syncTracksToPeer(pc);
      }
    }
    setRemoteCameraStreams({});
  }, [socket, closePeer, syncTracksToPeer]);

  const toggleMic = useCallback(async () => {
    startBackgroundAudioKeepAlive();
    try {
      (window as any).AndroidBackground?.ensureAudioPermissions?.();
    } catch {}
    if (!inCallRef.current) {
      await joinCall({ startMuted: true });
    }
    const stream = localMediaRef.current;
    if (!stream || stream.getAudioTracks().length === 0) {
      // Attempt to acquire mic track with echo cancellation & AI noise cancellation
      try {
        const audioStream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const rawTrack = audioStream.getAudioTracks()[0];
        if (!rawTrack) return;

        if (!rawMediaRef.current) {
          rawMediaRef.current = new MediaStream([rawTrack]);
        } else {
          rawMediaRef.current.addTrack(rawTrack);
        }

        const pipeline = await createNoiseSuppressionPipeline(audioStream, noiseCancellationRef.current);
        noisePipelineRef.current?.destroy();
        noisePipelineRef.current = pipeline;
        setAiNoiseActive(pipeline.isAiActive);

        const processedTrack = pipeline.processedStream.getAudioTracks()[0] || rawTrack;
        const streamTarget = localMediaRef.current || new MediaStream();
        streamTarget.getAudioTracks().forEach((t) => streamTarget.removeTrack(t));
        streamTarget.addTrack(processedTrack);
        localMediaRef.current = streamTarget;
        setLocalMediaStream(new MediaStream(streamTarget.getTracks()));

        if (deafenedRef.current) setDeafened(false);
        setMicOn(true);
        setPermissionNotice(null);
        socket?.emit('media-status', { micOn: true, camOn });
        const targets = participantsRef.current
          .filter((p) => p.online && p.inCall && p.socketId !== socket?.id)
          .map((p) => p.socketId);
        await renegotiateAllPeers(targets);
      } catch {
        setPermissionNotice('Microphone access is blocked by your browser.');
      }
      return;
    }

    const next = !micOn;
    if (next && deafenedRef.current) {
      setDeafened(false);
    }
    noisePipelineRef.current?.setMuted(!next);
    stream.getAudioTracks().forEach((t) => {
      t.enabled = next;
    });
    setMicOn(next);
    socket?.emit('media-status', { micOn: next, camOn });
  }, [joinCall, micOn, camOn, socket, renegotiateAllPeers]);

  const disableCameraHardware = useCallback(async () => {
    const stream = localMediaRef.current;
    if (stream) {
      stream.getVideoTracks().forEach((t) => {
        t.stop();
        stream.removeTrack(t);
      });
      setLocalMediaStream(new MediaStream(stream.getTracks()));
    }
    if (rawMediaRef.current) {
      rawMediaRef.current.getVideoTracks().forEach((t) => {
        t.stop();
        rawMediaRef.current?.removeTrack(t);
      });
    }
    setCamOn(false);

    const targets = participantsRef.current
      .filter((p) => p.online && p.inCall && p.socketId !== socket?.id)
      .map((p) => p.socketId);
    if (targets.length > 0) {
      await renegotiateAllPeers(targets);
    }
  }, [socket, renegotiateAllPeers]);

  const enableCameraHardware = useCallback(async (): Promise<boolean> => {
    try {
      const videoStream = await navigator.mediaDevices.getUserMedia({
        video: getAdaptiveVideoConstraints(),
      });
      const track = videoStream.getVideoTracks()[0];
      if (!track) return false;

      if (rawMediaRef.current) {
        rawMediaRef.current.addTrack(track);
      }
      const streamTarget = localMediaRef.current || new MediaStream();
      streamTarget.getVideoTracks().forEach((t) => {
        t.stop();
        streamTarget.removeTrack(t);
      });
      streamTarget.addTrack(track);
      localMediaRef.current = streamTarget;
      setLocalMediaStream(new MediaStream(streamTarget.getTracks()));
      setCamOn(true);
      setPermissionNotice(null);

      const targets = participantsRef.current
        .filter((p) => p.online && p.inCall && p.socketId !== socket?.id)
        .map((p) => p.socketId);
      if (targets.length > 0) {
        await renegotiateAllPeers(targets);
      }
      return true;
    } catch {
      setPermissionNotice('Camera access is blocked or no camera detected.');
      return false;
    }
  }, [socket, renegotiateAllPeers]);

  const toggleDeafen = useCallback(async () => {
    const nextDeafened = !deafenedRef.current;
    setDeafened(nextDeafened);

    const stream = localMediaRef.current;
    if (nextDeafened) {
      wasMicOnBeforeDeafenRef.current = micOn;
      wasCamOnBeforeDeafenRef.current = camOn;

      if (inCallRef.current && stream) {
        if (micOn) {
          noisePipelineRef.current?.setMuted(true);
          stream.getAudioTracks().forEach((t) => {
            t.enabled = false;
          });
          setMicOn(false);
        }
        if (camOn) {
          await disableCameraHardware();
        }
        if (micOn || camOn) {
          socket?.emit('media-status', { micOn: false, camOn: false });
        }
      }
      onSystemToast?.('Deafened — audio muted and camera hardware released.');
    } else {
      const restoreMic = wasMicOnBeforeDeafenRef.current;
      const restoreCam = wasCamOnBeforeDeafenRef.current;
      let restoredCam = camOn;
      if (inCallRef.current) {
        if (restoreMic && stream) {
          noisePipelineRef.current?.setMuted(false);
          stream.getAudioTracks().forEach((t) => {
            t.enabled = true;
          });
          setMicOn(true);
        }
        if (restoreCam) {
          restoredCam = await enableCameraHardware();
        }
        if (restoreMic || restoreCam) {
          socket?.emit('media-status', {
            micOn: restoreMic || micOn,
            camOn: restoredCam,
          });
        }
      }
      wasMicOnBeforeDeafenRef.current = false;
      wasCamOnBeforeDeafenRef.current = false;
      onSystemToast?.('Undeafened — audio and media restored.');
    }
  }, [micOn, camOn, socket, onSystemToast, disableCameraHardware, enableCameraHardware]);

  const toggleNoiseCancellation = useCallback(() => {
    const next = !noiseCancellationRef.current;
    setNoiseCancellation(next);
    noisePipelineRef.current?.setEnabled(next);
    onSystemToast?.(next ? 'AI background noise cancellation enabled.' : 'Background noise cancellation turned off.');
  }, [onSystemToast]);

  const toggleCam = useCallback(async () => {
    startBackgroundAudioKeepAlive();
    try {
      (window as any).AndroidBackground?.ensureAudioPermissions?.();
    } catch {}
    if (!inCallRef.current) {
      await joinCall({ startMuted: true });
      const enabled = await enableCameraHardware();
      if (enabled) {
        socket?.emit('media-status', { micOn: false, camOn: true });
      }
      return;
    }

    if (camOn) {
      await disableCameraHardware();
      socket?.emit('media-status', { micOn, camOn: false });
    } else {
      const enabled = await enableCameraHardware();
      if (enabled) {
        socket?.emit('media-status', { micOn, camOn: true });
      }
    }
  }, [joinCall, micOn, camOn, socket, disableCameraHardware, enableCameraHardware]);

  const stopScreenShare = useCallback(() => {
    if (localScreenRef.current) {
      localScreenRef.current.getTracks().forEach((t) => t.stop());
      localScreenRef.current = null;
      setLocalScreenStream(null);
    }
    socket?.emit('screen-share-stop');

    const targets = Array.from(pcsRef.current.keys());
    if (inCallRef.current) {
      renegotiateAllPeers(targets);
    } else {
      targets.forEach((sid) => closePeer(sid));
    }
  }, [socket, renegotiateAllPeers, closePeer]);

  const startScreenShare = useCallback(async () => {
    if (!socket) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onSystemToast?.('Screen sharing is not supported in this browser.');
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 60, max: 60 } },
        audio: true,
      });

      socket.emit('screen-share-start', {}, async (ack: { ok: boolean; error?: string }) => {
        if (!ack?.ok) {
          displayStream.getTracks().forEach((t) => t.stop());
          onSystemToast?.(ack?.error || 'Could not start screen sharing.');
          return;
        }

        localScreenRef.current = displayStream;
        setLocalScreenStream(displayStream);

        const videoTrack = displayStream.getVideoTracks()[0];
        if (videoTrack) {
          videoTrack.onended = () => {
            stopScreenShare();
          };
        }

        // Send screen share WebRTC offers to all online participants in the room
        const targets = participantsRef.current
          .filter((p) => p.online && p.socketId !== socket.id)
          .map((p) => p.socketId);
        await renegotiateAllPeers(targets);
      });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError' && (err as Error)?.name !== 'NotAllowedError') {
        onSystemToast?.('Failed to start screen share.');
      }
    }
  }, [socket, onSystemToast, stopScreenShare, renegotiateAllPeers]);

  // Active speaker audio level analyzer
  useEffect(() => {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;

    const streamsToMonitor: Array<{ userId: string; stream: MediaStream }> = [];
    if (localMediaStream && micOn) {
      streamsToMonitor.push({ userId: selfUserId, stream: localMediaStream });
    }
    for (const [sid, stream] of Object.entries(remoteCameraStreams)) {
      const uid = peerUserMapRef.current.get(sid);
      if (uid && stream.getAudioTracks().length > 0) {
        streamsToMonitor.push({ userId: uid, stream });
      }
    }

    if (streamsToMonitor.length === 0) {
      setActiveSpeakers(new Set());
      return;
    }

    let ctx: AudioContext | null = null;
    try {
      ctx = new AudioCtx();
    } catch {
      return;
    }

    const analysers = streamsToMonitor
      .map(({ userId, stream }) => {
        try {
          if (stream.getAudioTracks().length === 0) return null;
          const src = ctx!.createMediaStreamSource(stream);
          const analyser = ctx!.createAnalyser();
          analyser.fftSize = 256;
          src.connect(analyser);
          return { userId, analyser, data: new Uint8Array(analyser.frequencyBinCount) };
        } catch {
          return null;
        }
      })
      .filter(Boolean) as Array<{ userId: string; analyser: AnalyserNode; data: Uint8Array<ArrayBuffer> }>;

    const resumeCtx = () => {
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
    };
    window.addEventListener('pointerdown', resumeCtx, { passive: true });
    window.addEventListener('android-keep-alive-resume', resumeCtx);

    const timer = setInterval(() => {
      if (ctx && ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      const speaking = new Set<string>();
      for (const item of analysers) {
        item.analyser.getByteFrequencyData(item.data);
        let sum = 0;
        for (let i = 0; i < item.data.length; i++) sum += item.data[i];
        const avg = sum / item.data.length;
        if (avg > 18) {
          speaking.add(item.userId);
        }
      }
      setActiveSpeakers(speaking);
    }, 180);

    return () => {
      clearInterval(timer);
      window.removeEventListener('pointerdown', resumeCtx);
      window.removeEventListener('android-keep-alive-resume', resumeCtx);
      ctx?.close().catch(() => { });
    };
  }, [localMediaStream, remoteCameraStreams, micOn, selfUserId]);

  const stopMusicAudioShare = useCallback(() => {
    if (localMusicRef.current) {
      localMusicRef.current.getTracks().forEach((t) => t.stop());
      localMusicRef.current = null;
      setLocalMusicStream(null);
    }
    socket?.emit('music-audio-stop');

    const targets = Array.from(pcsRef.current.keys());
    if (inCallRef.current || localScreenRef.current) {
      renegotiateAllPeers(targets);
    } else {
      targets.forEach((sid) => closePeer(sid));
    }
  }, [socket, renegotiateAllPeers, closePeer]);

  const startMusicAudioShare = useCallback(async () => {
    if (!socket) return;
    if (!navigator.mediaDevices?.getDisplayMedia) {
      onSystemToast?.('Tab audio sharing is not supported in this browser.');
      return;
    }

    try {
      const captured = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        } as MediaTrackConstraints,
      });

      // Stop video track immediately — we only broadcast audio for Spotify music
      captured.getVideoTracks().forEach((t) => t.stop());
      const audioTracks = captured.getAudioTracks();
      if (audioTracks.length === 0) {
        onSystemToast?.('No audio track shared. Select a browser tab and check "Share tab audio"!');
        return;
      }

      const audioOnlyStream = new MediaStream(audioTracks);
      socket.emit('music-audio-start', {}, async (ack: { ok: boolean }) => {
        if (!ack?.ok) {
          audioOnlyStream.getTracks().forEach((t) => t.stop());
          return;
        }
        localMusicRef.current = audioOnlyStream;
        setLocalMusicStream(audioOnlyStream);

        audioTracks[0].onended = () => {
          stopMusicAudioShare();
        };

        const targets = participantsRef.current
          .filter((p) => p.online && p.socketId !== socket.id)
          .map((p) => p.socketId);
        await renegotiateAllPeers(targets);
      });
    } catch (err) {
      if ((err as Error)?.name !== 'AbortError' && (err as Error)?.name !== 'NotAllowedError') {
        onSystemToast?.('Could not share music audio.');
      }
    }
  }, [socket, onSystemToast, stopMusicAudioShare, renegotiateAllPeers]);

  // Keep audio & mic alive in mobile background via silent keepalive + Android notification bar + MediaSession
  useEffect(() => {
    const label = roomName || roomId;
    if (inCall) {
      startBackgroundAudioKeepAlive();
    } else {
      stopBackgroundAudioKeepAlive();
    }

    updateBackgroundMediaSession({
      active: inCall,
      roomName: label,
      micOn,
      deafened,
      onToggleMic: toggleMic,
      onLeaveCall: leaveCall,
    });
    syncWebCallNotification({
      active: inCall,
      roomName: label,
      roomId,
      micOn,
      deafened,
    });

    const handleAndroidCallAction = (e: Event) => {
      const action = (e as CustomEvent<string>).detail;
      if (action === 'toggle-mic') {
        toggleMic();
      } else if (action === 'disconnect') {
        leaveCall();
      }
    };

    const handleVisibility = () => {
      if (inCall) {
        startBackgroundAudioKeepAlive();
      }
      syncWebCallNotification({
        active: inCall,
        roomName: label,
        roomId,
        micOn,
        deafened,
      });
      noisePipelineRef.current?.resume();
      if (document.visibilityState === 'visible') {
        if (socket && !socket.connected) {
          socket.connect();
        }
        // Recover any peer connection that stalled while minimized
        pcsRef.current.forEach((pc, sid) => {
          if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
            pc.restartIce();
            sendOfferToPeer(sid, pc, true);
          }
        });
      }
    };
    const handleKeepAliveWake = () => {
      if (inCall) {
        startBackgroundAudioKeepAlive();
      }
      noisePipelineRef.current?.resume();
      pcsRef.current.forEach((pc, sid) => {
        if (pc.iceConnectionState === 'failed') {
          pc.restartIce();
          sendOfferToPeer(sid, pc, true);
        }
      });
    };
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('android-call-action', handleAndroidCallAction);
    window.addEventListener('android-keep-alive-resume', handleKeepAliveWake);

    // Heartbeat while in call so mobile OS doesn't suspend WebAudio / Mic in background
    const keepAliveInterval = inCall
      ? setInterval(() => {
          startBackgroundAudioKeepAlive();
          noisePipelineRef.current?.resume();
        }, 2500)
      : null;

    return () => {
      if (keepAliveInterval) clearInterval(keepAliveInterval);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('android-call-action', handleAndroidCallAction);
      window.removeEventListener('android-keep-alive-resume', handleKeepAliveWake);
      if (!inCall) {
        stopBackgroundAudioKeepAlive();
        updateBackgroundMediaSession({ active: false, roomName: label, micOn: false });
      }
    };
  }, [inCall, micOn, deafened, roomId, roomName, socket, toggleMic, leaveCall, sendOfferToPeer]);

  // Cleanup all streams & connections on unmount
  useEffect(() => {
    return () => {
      stopBackgroundAudioKeepAlive();
      updateBackgroundMediaSession({ active: false, roomName: '', micOn: false });
      noisePipelineRef.current?.destroy();
      rawMediaRef.current?.getTracks().forEach((t) => t.stop());
      localMediaRef.current?.getTracks().forEach((t) => t.stop());
      localScreenRef.current?.getTracks().forEach((t) => t.stop());
      localMusicRef.current?.getTracks().forEach((t) => t.stop());
      pcsRef.current.forEach((pc) => pc.close());
      pcsRef.current.clear();
    };
  }, []);

  return {
    inCall,
    callStatus,
    micOn,
    camOn,
    deafened,
    noiseCancellation,
    aiNoiseActive,
    permissionNotice,
    localMediaStream,
    localScreenStream,
    localMusicStream,
    remoteCameraStreams,
    remoteScreenStream,
    remoteMusicStream,
    peerStatuses,
    activeSpeakers,
    joinCall,
    leaveCall,
    toggleMic,
    toggleCam,
    toggleDeafen,
    toggleNoiseCancellation,
    startScreenShare,
    stopScreenShare,
    startMusicAudioShare,
    stopMusicAudioShare,
  };
}
