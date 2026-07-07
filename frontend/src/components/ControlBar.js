import React from 'react';
import styles from './ControlBar.module.css';

export default function ControlBar({
  micOn,
  camOn,
  screenSharing,
  handRaised,
  chatOpen,
  participantsOpen,
  toolsOpen,
  unreadCount,
  micAvailable,
  camAvailable,
  micBlocked = false,
  camBlocked = false,
  recordingActive = false,
  onToggleMic,
  onToggleCam,
  onToggleScreen,
  onToggleHand,
  onToggleChat,
  onToggleParticipants,
  onToggleTools,
  onLeave,
  isHost
}) {
  return (
    <div className={styles.bar}>
      <div className={styles.group}>
        <ControlBtn
          icon={micOn ? <MicOnIcon /> : <MicOffIcon />}
          label={micBlocked ? 'Mic Locked' : micOn ? 'Mute' : 'Unmute'}
          onClick={onToggleMic}
          danger={!micOn}
          disabled={!micAvailable || micBlocked}
        />

        <ControlBtn
          icon={camOn ? <CamOnIcon /> : <CamOffIcon />}
          label={camBlocked ? 'Cam Locked' : camOn ? 'Stop Video' : 'Start Video'}
          onClick={onToggleCam}
          danger={!camOn}
          disabled={!camAvailable || camBlocked}
        />

        <ControlBtn
          icon={<ScreenIcon />}
          label={screenSharing ? 'Stop Share' : 'Share Screen'}
          onClick={onToggleScreen}
          accent={screenSharing}
        />
      </div>

      <div className={styles.group}>
        <ControlBtn
          icon={<ChatIcon />}
          label="Chat"
          onClick={onToggleChat}
          accent={chatOpen}
          badge={unreadCount > 0 ? unreadCount : null}
        />

        <ControlBtn
          icon={<PeopleIcon />}
          label="Participants"
          onClick={onToggleParticipants}
          accent={participantsOpen}
        />

        <ControlBtn
          icon={<ToolsIcon />}
          label={recordingActive ? 'Tools Live' : 'Tools'}
          onClick={onToggleTools}
          accent={toolsOpen || recordingActive}
        />

        <ControlBtn
          icon={<span className={styles.handIcon}>Hi</span>}
          label={handRaised ? 'Lower Hand' : 'Raise Hand'}
          onClick={onToggleHand}
          accent={handRaised}
        />
      </div>

      <button className={styles.leaveBtn} onClick={onLeave}>
        <PhoneIcon />
        <span>{isHost ? 'End For All' : 'Leave'}</span>
      </button>
    </div>
  );
}

function ControlBtn({ icon, label, onClick, danger = false, accent = false, badge = null, disabled = false }) {
  return (
    <div className={styles.btnWrap}>
      <button
        className={`${styles.ctrlBtn} ${danger ? styles.danger : ''} ${accent ? styles.accent : ''} ${disabled ? styles.disabled : ''}`}
        onClick={onClick}
        title={label}
        disabled={disabled}
      >
        {icon}
        {badge && <span className={styles.badge}>{badge}</span>}
      </button>
      <span className={styles.label}>{label}</span>
    </div>
  );
}

function MicOnIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 1a4 4 0 0 1 4 4v6a4 4 0 0 1-8 0V5a4 4 0 0 1 4-4zm0 2a2 2 0 0 0-2 2v6a2 2 0 1 0 4 0V5a2 2 0 0 0-2-2zm6.364 4.636a7 7 0 0 1-12.728 0l1.732-1a5 5 0 0 0 9.264 0l1.732 1zM11 20.9V23h2v-2.1A8.001 8.001 0 0 0 20 13h-2a6 6 0 0 1-12 0H4a8.001 8.001 0 0 0 7 7.9z" />
    </svg>
  );
}

function MicOffIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M3.41 2L2 3.41l6.56 6.56a4 4 0 0 0 7.44 1.95V11l3.59 3.59A7.95 7.95 0 0 1 20 13h-2a6 6 0 0 1-6 6 5.97 5.97 0 0 1-4.22-1.77l-1.43 1.43A7.97 7.97 0 0 0 11 20.9V23h2v-2.1A8 8 0 0 0 20 13h0a8 8 0 0 0-.54-2.89L22 7.59 20.59 6l-3.18 3.18A4 4 0 0 0 8 5v1.18L3.41 2zM12 3a4 4 0 0 1 4 4v.73l-4-4V3z" />
    </svg>
  );
}

function CamOnIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M15 8v8H5V8h10zm1-2H4a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-3.5l4 4V6.5l-4 4V7a1 1 0 0 0-1-1z" />
    </svg>
  );
}

function CamOffIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M3.41 2L2 3.41l4.59 4.59L4 10v4a1 1 0 0 0 1 1h7.18l1 1H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h.18L2 6l1.41-1.41 15.17 15.17-1.41 1.41-3.77-3.77a1 1 0 0 1-.4.1H5a1 1 0 0 0 1-1v-3.82L10.59 18H5a2 2 0 0 0 2 2h12a2 2 0 0 0 1-3.74V9.41l4 4V7.59l-4 4V7a2 2 0 0 0-2-2H7.41L5.83 3.41 3.41 2zM17 8v2.18L8.6 2.4A2 2 0 0 1 10 2h7a2 2 0 0 1 2 2v3.59L17 8z" />
    </svg>
  );
}

function ScreenIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20 3H4c-1.1 0-2 .9-2 2v11c0 1.1.9 2 2 2h3l-1 1v2h12v-2l-1-1h3c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 13H4V5h16v11z" />
    </svg>
  );
}

function ChatIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm0 14H6l-2 2V4h16v12z" />
    </svg>
  );
}

function PeopleIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M16 11c1.66 0 2.99-1.34 2.99-3S17.66 5 16 5c-1.66 0-3 1.34-3 3s1.34 3 3 3zm-8 0c1.66 0 2.99-1.34 2.99-3S9.66 5 8 5C6.34 5 5 6.34 5 8s1.34 3 3 3zm0 2c-2.33 0-7 1.17-7 3.5V19h14v-2.5c0-2.33-4.67-3.5-7-3.5zm8 0c-.29 0-.62.02-.97.05 1.16.84 1.97 1.97 1.97 3.45V19h6v-2.5c0-2.33-4.67-3.5-7-3.5z" />
    </svg>
  );
}

function PhoneIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor">
      <path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8z" transform="rotate(135 12 12)" />
    </svg>
  );
}

function ToolsIcon() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor">
      <path d="M14.59 2.59 10 7.17V4H8v6h6V8h-3.17l4.59-4.59-1.41-1.41zM6 14H4v6h6v-2H7.41l3.3-3.29-1.42-1.42L6 16.59V14zm12 0v2.59l-3.29-3.3-1.42 1.42L16.59 18H14v2h6v-6h-2z" />
    </svg>
  );
}
