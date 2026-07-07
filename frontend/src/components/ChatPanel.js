import React, { useEffect, useMemo, useRef, useState } from 'react';
import styles from './ChatPanel.module.css';

export default function ChatPanel({
  messages,
  participants,
  myName,
  mySocketId,
  canModerate,
  chatEnabled,
  onSend,
  onPinMessage,
  onExport,
  onClose
}) {
  const [text, setText] = useState('');
  const [targetSocketId, setTargetSocketId] = useState('');
  const bottomRef = useRef(null);

  const participantMap = useMemo(() => {
    return participants.reduce((acc, participant) => {
      acc[participant.id] = participant;
      return acc;
    }, {});
  }, [participants]);

  const privateTargets = participants.filter((participant) => participant.id !== mySocketId);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSend = () => {
    const trimmed = text.trim();
    if (!trimmed) return;
    onSend(trimmed, targetSocketId);
    setText('');
  };

  const handleKey = (event) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      handleSend();
    }
  };

  return (
    <div className={styles.panel}>
      <div className={styles.header}>
        <div>
          <span className={styles.title}>Chat</span>
          {!chatEnabled && <span className={styles.headerBadge}>Host Only</span>}
        </div>
        <div className={styles.headerActions}>
          <button className={styles.headerBtn} onClick={onExport}>Export</button>
          <button className={styles.closeBtn} onClick={onClose}>x</button>
        </div>
      </div>

      <div className={styles.filterRow}>
        <label className={styles.filterLabel}>
          Send to
          <select
            className={styles.select}
            value={targetSocketId}
            onChange={(event) => setTargetSocketId(event.target.value)}
          >
            <option value="">Everyone</option>
            {privateTargets.map((participant) => (
              <option key={participant.id} value={participant.id}>
                {participant.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className={styles.messages}>
        {messages.length === 0 && (
          <div className={styles.empty}>
            <span>No messages yet</span>
            <span className={styles.emptyHint}>Start the conversation or pin key updates.</span>
          </div>
        )}

        {messages.map((message) => {
          const isSystem = Boolean(message.system);
          const isMe = !isSystem && message.senderId === mySocketId;
          const privateTargetName = message.targetSocketId
            ? participantMap[message.targetSocketId]?.name || 'Private'
            : '';
          const privateLabel = message.private
            ? isMe
              ? `Private to ${privateTargetName || 'participant'}`
              : message.targetSocketId === mySocketId
                ? 'Private to you'
                : 'Private'
            : '';

          return (
            <div
              key={message.id}
              className={`${styles.msgWrap} ${isSystem ? styles.system : isMe ? styles.mine : styles.theirs}`}
            >
              {!isMe && !isSystem && (
                <div className={styles.senderRow}>
                  <span className={styles.sender}>{message.senderName}</span>
                  {privateLabel && <span className={styles.privateBadge}>{privateLabel}</span>}
                  {message.pinned && <span className={styles.pinnedBadge}>Pinned</span>}
                </div>
              )}
              {isMe && (
                <div className={styles.senderRow}>
                  {privateLabel && <span className={styles.privateBadge}>{privateLabel}</span>}
                  {message.pinned && <span className={styles.pinnedBadge}>Pinned</span>}
                </div>
              )}
              <div className={`${styles.bubble} ${isSystem ? styles.bubbleSystem : isMe ? styles.bubbleMine : styles.bubbleTheirs}`}>
                {message.message}
              </div>
              <div className={styles.metaRow}>
                <span className={styles.time}>{formatTime(message.timestamp)}</span>
                {canModerate && !isSystem && !message.private && (
                  <button
                    className={styles.pinBtn}
                    onClick={() => onPinMessage(message.id, !message.pinned)}
                  >
                    {message.pinned ? 'Unpin' : 'Pin'}
                  </button>
                )}
              </div>
            </div>
          );
        })}

        <div ref={bottomRef} />
      </div>

      <div className={styles.inputRow}>
        <textarea
          className={styles.input}
          placeholder={chatEnabled || canModerate ? 'Type a message...' : 'Chat is disabled by the host.'}
          value={text}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={handleKey}
          rows={1}
          disabled={!chatEnabled && !canModerate}
        />
        <button
          className={styles.sendBtn}
          onClick={handleSend}
          disabled={!text.trim() || (!chatEnabled && !canModerate)}
        >
          Send
        </button>
      </div>
    </div>
  );
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}
