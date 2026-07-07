import React, { useEffect, useRef } from 'react';
import styles from './VideoTile.module.css';

export default function VideoTile({
  name,
  isLocal,
  videoRef,
  videoStream,
  audioStream,
  micOn = true,
  camOn = true,
  handRaised = false,
  isHost = false,
  role = 'participant',
  isSpotlighted = false,
  onClick,
  label = '',
  fit = 'cover',
  mirror = false,
  showMicStatus = true
}) {
  const internalVideoRef = useRef(null);
  const audioRef = useRef(null);
  const resolvedVideoRef = videoRef || internalVideoRef;

  useEffect(() => {
    if (!resolvedVideoRef.current) {
      return;
    }

    resolvedVideoRef.current.srcObject = videoStream || null;
    if (!videoStream) {
      return;
    }

    const playPromise = resolvedVideoRef.current.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  }, [resolvedVideoRef, videoStream]);

  useEffect(() => {
    if (!audioRef.current || isLocal) {
      return;
    }

    audioRef.current.srcObject = audioStream || null;
    if (!audioStream) {
      return;
    }

    const playPromise = audioRef.current.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {});
    }
  }, [audioStream, isLocal]);

  useEffect(() => {
    if (!isLocal && audioRef.current) {
      audioRef.current.muted = !micOn;
    }
  }, [isLocal, micOn]);

  const initials = name
    .split(' ')
    .slice(0, 2)
    .map((word) => word[0])
    .join('')
    .toUpperCase();

  const hue = name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) % 360;
  const avatarColor = `hsl(${hue}, 65%, 55%)`;

  return (
    <div className={`${styles.tile} ${isSpotlighted ? styles.spotlighted : ''}`} onClick={onClick}>
      <video
        ref={resolvedVideoRef}
        className={`${styles.video} ${fit === 'contain' ? styles.contain : styles.cover} ${mirror ? styles.mirror : ''} ${!camOn ? styles.hidden : ''}`}
        autoPlay
        playsInline
        muted={isLocal}
      />

      {!isLocal && <audio ref={audioRef} autoPlay playsInline />}

      {!camOn && (
        <div className={styles.avatar} style={{ background: `linear-gradient(135deg, ${avatarColor}, ${avatarColor}88)` }}>
          <span className={styles.initials}>{initials}</span>
        </div>
      )}

      <div className={styles.nameTag}>
        {label && <span className={styles.metaBadge}>{label}</span>}
        {isHost && <span className={styles.hostBadge}>Host</span>}
        {role === 'cohost' && <span className={styles.coHostBadge}>Co-host</span>}
        <span className={styles.nameText}>{name}</span>
        {showMicStatus && !micOn && (
          <span className={styles.mutedIcon} title="Muted">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
              <path d="M19 11a7 7 0 0 1-.149 1.451L17.5 11.1A5.5 5.5 0 0 0 17.5 11V7a5.5 5.5 0 0 0-11 0v4.1L4.851 12.451A7 7 0 0 1 5 11V7a7 7 0 0 1 14 0v4zM3 3l18 18-1.414 1.414-2.137-2.137A6.995 6.995 0 0 1 12 22a7 7 0 0 1-7-7v-1h2v1a5 5 0 0 0 9.071 2.929L4.586 5.414 3 3z" />
            </svg>
          </span>
        )}
      </div>

      {handRaised && <div className={styles.handRaised}>Hand raised</div>}
      {showMicStatus && micOn && <div className={styles.speakingRing} />}
    </div>
  );
}
