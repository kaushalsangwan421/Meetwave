import React from 'react';
import styles from './ParticipantPanel.module.css';

export default function ParticipantPanel({
  participants,
  pendingRequests = [],
  canModerate,
  isHost,
  roomLocked,
  onToggleLock,
  onMuteAll,
  onParticipantAction,
  onReviewJoinRequest,
  onClose
}) {
  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.title}>Participants ({participants.length})</span>
        <button className={styles.closeBtn} onClick={onClose}>x</button>
      </div>

      {canModerate && (
        <>
          <div className={styles.hostActions}>
            {isHost && (
              <button className={styles.primaryAction} onClick={onToggleLock}>
                {roomLocked ? 'Unlock Meeting' : 'Lock Meeting'}
              </button>
            )}
            <button className={styles.secondaryAction} onClick={onMuteAll}>
              Mute All
            </button>
          </div>

          <div className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Waiting Room</span>
              <span className={styles.sectionCount}>{pendingRequests.length}</span>
            </div>

            {pendingRequests.length === 0 ? (
              <div className={styles.emptyState}>No pending join requests.</div>
            ) : (
              <div className={styles.requestList}>
                {pendingRequests.map((request) => (
                  <div key={request.socketId} className={styles.requestCard}>
                    <div className={styles.requestTop}>
                      <span className={styles.requestName}>{request.name}</span>
                      <span className={styles.requestTime}>{formatTimestamp(request.requestedAt)}</span>
                    </div>
                    <div className={styles.requestMeta}>{formatDeviceInfo(request.deviceInfo)}</div>
                    <div className={styles.requestActions}>
                      <button
                        className={`${styles.requestBtn} ${styles.approveBtn}`}
                        onClick={() => onReviewJoinRequest(request.socketId, true)}
                      >
                        Approve
                      </button>
                      <button
                        className={`${styles.requestBtn} ${styles.denyBtn}`}
                        onClick={() => onReviewJoinRequest(request.socketId, false)}
                      >
                        Deny
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      <div className={styles.section}>
        <div className={styles.sectionHeader}>
          <span className={styles.sectionTitle}>In Meeting</span>
          <span className={styles.sectionCount}>{participants.length}</span>
        </div>

        <div className={styles.list}>
          {participants.map((participant) => {
            const initials = participant.name
              .split(' ')
              .slice(0, 2)
              .map((word) => word[0])
              .join('')
              .toUpperCase();
            const hue = participant.name.split('').reduce((acc, char) => acc + char.charCodeAt(0), 0) % 360;
            const permissions = participant.permissions || {};

            return (
              <div key={participant.id} className={styles.item}>
                <div
                  className={styles.avatar}
                  style={{ background: `linear-gradient(135deg, hsl(${hue}, 60%, 55%), hsl(${hue}, 60%, 45%))` }}
                >
                  {initials}
                </div>

                <div className={styles.info}>
                  <div className={styles.nameRow}>
                    <span className={styles.name}>{participant.name}</span>
                    {participant.handRaised && <span className={styles.hand}>Hand up</span>}
                  </div>

                  <div className={styles.statusRow}>
                    <span className={styles.statusBadge}>{participant.audioMuted ? 'Mic off' : 'Mic on'}</span>
                    <span className={styles.statusBadge}>{participant.videoMuted ? 'Cam off' : 'Cam on'}</span>
                    {participant.screenSharing && <span className={styles.statusBadge}>Sharing</span>}
                    {participant.screenRequested && <span className={styles.statusWarning}>Share request</span>}
                    {permissions.audioAllowed === false && <span className={styles.statusWarning}>Mic locked</span>}
                    {permissions.videoAllowed === false && <span className={styles.statusWarning}>Cam locked</span>}
                    {permissions.screenAllowed && !participant.isHost && <span className={styles.statusBadge}>Share allowed</span>}
                    {participant.networkLabel && <span className={styles.statusBadge}>{participant.networkLabel}</span>}
                  </div>
                </div>

                <div className={styles.badges}>
                  {participant.isLocal && <span className={styles.badge}>You</span>}
                  {participant.isHost && <span className={`${styles.badge} ${styles.hostBadge}`}>Host</span>}
                  {participant.isCoHost && <span className={`${styles.badge} ${styles.coHostBadge}`}>Co-host</span>}
                </div>

                {canModerate && !participant.isLocal && !participant.isHost && (!participant.isCoHost || isHost) && (
                  <div className={styles.controls}>
                    {isHost && (
                      <button
                        className={styles.controlBtn}
                        onClick={() => onParticipantAction(participant.id, participant.isCoHost ? 'demote-cohost' : 'promote-cohost')}
                      >
                        {participant.isCoHost ? 'Remove Co-host' : 'Make Co-host'}
                      </button>
                    )}
                    <button
                      className={styles.controlBtn}
                      onClick={() => onParticipantAction(participant.id, permissions.audioAllowed ? 'lock-audio' : 'unlock-audio')}
                    >
                      {permissions.audioAllowed ? 'Block Mic' : 'Allow Mic'}
                    </button>
                    <button
                      className={styles.controlBtn}
                      onClick={() => onParticipantAction(participant.id, permissions.videoAllowed ? 'lock-video' : 'unlock-video')}
                    >
                      {permissions.videoAllowed ? 'Block Cam' : 'Allow Cam'}
                    </button>
                    <button
                      className={styles.controlBtn}
                      onClick={() => onParticipantAction(participant.id, permissions.screenAllowed ? 'revoke-screen' : 'allow-screen')}
                    >
                      {permissions.screenAllowed ? 'Revoke Share' : 'Allow Share'}
                    </button>
                    {participant.screenSharing && (
                      <button
                        className={styles.controlBtn}
                        onClick={() => onParticipantAction(participant.id, 'stop-screen-share')}
                      >
                        Stop Share
                      </button>
                    )}
                    <button
                      className={styles.controlBtn}
                      onClick={() => onParticipantAction(participant.id, 'request-camera-on')}
                    >
                      Ask Camera On
                    </button>
                    <button className={styles.removeBtn} onClick={() => onParticipantAction(participant.id, 'remove')}>
                      Remove
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function formatDeviceInfo(deviceInfo = {}) {
  const parts = [
    deviceInfo.platform,
    deviceInfo.language,
    deviceInfo.screen,
    deviceInfo.timezone
  ].filter(Boolean);

  return parts.length > 0 ? parts.join(' | ') : 'Device details unavailable';
}

function formatTimestamp(timestamp) {
  if (!timestamp) return 'Pending';
  const value = new Date(timestamp);
  if (Number.isNaN(value.getTime())) return 'Pending';
  return value.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
