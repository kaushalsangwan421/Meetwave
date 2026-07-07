import React, { useState } from 'react';
import styles from './MeetingInfo.module.css';

export default function MeetingInfo({
  meetingCode,
  meetingData,
  roomLocked,
  isHost,
  participantCount,
  onToggleLock,
  onClose
}) {
  const [copiedText, setCopiedText] = useState('');

  const copyValue = async (value, label) => {
    await navigator.clipboard.writeText(value);
    setCopiedText(label);
    setTimeout(() => setCopiedText(''), 2000);
  };

  const link = `${window.location.origin}/room/${meetingCode}`;

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <span className={styles.title}>Meeting Info</span>
        <button className={styles.closeBtn} onClick={onClose}>x</button>
      </div>

      <div className={styles.body}>
        <div className={styles.section}>
          <div className={styles.label}>Meeting Title</div>
          <div className={styles.value}>{meetingData?.title || 'Meeting'}</div>
        </div>

        <div className={styles.section}>
          <div className={styles.label}>Host</div>
          <div className={styles.value}>{meetingData?.hostName || '-'}</div>
        </div>

        <div className={styles.section}>
          <div className={styles.label}>Participants</div>
          <div className={styles.value}>{participantCount}</div>
        </div>

        <div className={styles.section}>
          <div className={styles.label}>Access</div>
          <div className={styles.value}>
            {roomLocked ? 'Locked. New join requests are blocked.' : 'Host approval is required for every participant.'}
          </div>
        </div>

        <div className={styles.codeSection}>
          <div className={styles.label}>Meeting Code</div>
          <div className={styles.codeDisplay}>{meetingCode}</div>
          <p className={styles.codeHint}>Share the code or room link while the meeting is unlocked.</p>
        </div>

        <div className={styles.actions}>
          <button className={styles.actionBtn} onClick={() => copyValue(meetingCode, 'Code')}>
            {copiedText === 'Code' ? 'Code Copied' : 'Copy Code'}
          </button>
          <button className={styles.actionBtn} onClick={() => copyValue(link, 'Link')}>
            {copiedText === 'Link' ? 'Link Copied' : 'Copy Link'}
          </button>
        </div>

        {isHost && (
          <button className={styles.hostBtn} onClick={onToggleLock}>
            {roomLocked ? 'Unlock Meeting' : 'Lock Meeting'}
          </button>
        )}

        <div className={styles.tip}>
          <strong>Security</strong>
          <p>Audio and video travel over encrypted WebRTC transport. Waiting-room approval, device permissions, and room lock are enforced by the backend.</p>
        </div>
      </div>
    </div>
  );
}
