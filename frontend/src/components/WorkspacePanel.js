import React, { useEffect, useMemo, useRef, useState } from 'react';
import styles from './WorkspacePanel.module.css';

export default function WorkspacePanel({
  isModerator,
  settings,
  captions,
  polls,
  questions,
  files,
  whiteboardStrokes,
  networkQuality,
  recordingActive,
  transcribing,
  transcriptionSupported,
  layoutMode,
  onClose,
  onToggleSetting,
  onCreatePoll,
  onVotePoll,
  onClosePoll,
  onSubmitQuestion,
  onUpdateQuestion,
  onShareFile,
  onClearWhiteboard,
  onWhiteboardStroke,
  onToggleRecording,
  onToggleTranscription,
  onChangeLayout,
  onToggleFullscreen
}) {
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [questionText, setQuestionText] = useState('');
  const [brushColor, setBrushColor] = useState('#2f7cf6');
  const [brushSize, setBrushSize] = useState(3);
  const [whiteboardExpanded, setWhiteboardExpanded] = useState(false);

  const whiteboardEnabled = settings?.whiteboardEnabled !== false;
  const whiteboardWriteEnabled = settings?.whiteboardWriteEnabled === true;
  const canWriteWhiteboard = isModerator || whiteboardWriteEnabled;
  const pollEnabled = settings?.pollsEnabled !== false;
  const questionEnabled = settings?.questionsEnabled !== false;
  const captionsEnabled = settings?.captionsEnabled !== false;
  const fileSharingEnabled = settings?.fileSharingEnabled !== false;

  const activePolls = useMemo(() => polls.filter((poll) => !poll.closed), [polls]);

  useEffect(() => {
    if (!whiteboardExpanded) return undefined;

    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleEscape = (event) => {
      if (event.key === 'Escape') {
        setWhiteboardExpanded(false);
      }
    };

    window.addEventListener('keydown', handleEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleEscape);
    };
  }, [whiteboardExpanded]);

  const handleCreatePoll = () => {
    const cleanedOptions = pollOptions.map((option) => option.trim()).filter(Boolean);
    onCreatePoll(pollQuestion.trim(), cleanedOptions);
    setPollQuestion('');
    setPollOptions(['', '']);
  };

  const handleSubmitQuestion = () => {
    const trimmed = questionText.trim();
    if (!trimmed) return;
    onSubmitQuestion(trimmed);
    setQuestionText('');
  };

  const handleFileChange = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const data = await readFileAsDataUrl(file);
      await onShareFile({
        name: file.name,
        mimeType: file.type || 'application/octet-stream',
        size: file.size,
        data
      });
    } finally {
      event.target.value = '';
    }
  };

  const renderWhiteboard = (expanded = false) => (
    <div className={expanded ? styles.whiteboardModalBody : styles.whiteboardInline}>
      <div className={styles.canvasToolbar}>
        <div className={styles.canvasMeta}>
          <span className={styles.sectionTitle}>Whiteboard</span>
          <span className={styles.sectionHint}>
            {whiteboardEnabled
              ? canWriteWhiteboard
                ? 'Draw, sketch, or explain visually in real time.'
                : 'Only host or co-host can draw until they allow guests.'
              : 'The host has disabled the whiteboard.'}
          </span>
        </div>

        <div className={styles.toolRow}>
          <input type="color" value={brushColor} onChange={(event) => setBrushColor(event.target.value)} className={styles.colorPicker} />
          <input
            type="range"
            min="1"
            max="12"
            value={brushSize}
            onChange={(event) => setBrushSize(Number(event.target.value))}
            className={styles.slider}
          />
          {isModerator && (
            <button className={styles.secondaryBtn} onClick={onClearWhiteboard}>
              Clear
            </button>
          )}
          <button className={styles.secondaryBtn} onClick={() => setWhiteboardExpanded((value) => !value)}>
            {expanded ? 'Minimize Board' : 'Expand Board'}
          </button>
        </div>
      </div>

      <WhiteboardCanvas
        strokes={whiteboardStrokes}
        disabled={!whiteboardEnabled || !canWriteWhiteboard}
        color={brushColor}
        size={brushSize}
        onStroke={onWhiteboardStroke}
        canvasWidth={expanded ? 1280 : 760}
        canvasHeight={expanded ? 820 : 420}
      />
    </div>
  );

  return (
    <>
      <div className={styles.panel}>
        <div className={styles.header}>
          <span className={styles.title}>Workspace</span>
          <button className={styles.closeBtn} onClick={onClose}>x</button>
        </div>

        <div className={styles.body}>
          <section className={`${styles.section} ${styles.heroSection}`}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Studio</span>
            </div>

            <div className={styles.toolRow}>
              <button className={`${styles.toolBtn} ${recordingActive ? styles.toolBtnActive : ''}`} onClick={onToggleRecording}>
                {recordingActive ? 'Stop Recording' : 'Start Recording'}
              </button>
              <button
                className={`${styles.toolBtn} ${transcribing ? styles.toolBtnActive : ''}`}
                onClick={onToggleTranscription}
                disabled={!transcriptionSupported || !captionsEnabled}
              >
                {transcribing ? 'Stop Captions' : 'Start Captions'}
              </button>
              <button className={styles.toolBtn} onClick={onToggleFullscreen}>
                Full Screen
              </button>
            </div>

            <div className={styles.layoutRow}>
              {['grid', 'focus', 'compact'].map((mode) => (
                <button
                  key={mode}
                  className={`${styles.layoutBtn} ${layoutMode === mode ? styles.layoutBtnActive : ''}`}
                  onClick={() => onChangeLayout(mode)}
                >
                  {capitalize(mode)}
                </button>
              ))}
            </div>

            <div className={styles.networkCard}>
              <div className={styles.networkLabel}>Network</div>
              <div className={styles.networkValue}>{networkQuality.label}</div>
              <div className={styles.networkMeta}>{networkQuality.detail}</div>
            </div>
          </section>

          {isModerator && (
            <section className={styles.section}>
              <div className={styles.sectionHeader}>
                <span className={styles.sectionTitle}>Room Controls</span>
                <span className={styles.sectionHint}>Control what guests can use inside the meeting.</span>
              </div>

              <div className={styles.toggleGrid}>
                <SettingToggle label="Chat" checked={settings?.chatEnabled !== false} onChange={(value) => onToggleSetting('chatEnabled', value)} />
                <SettingToggle label="Files" checked={fileSharingEnabled} onChange={(value) => onToggleSetting('fileSharingEnabled', value)} />
                <SettingToggle label="Captions" checked={captionsEnabled} onChange={(value) => onToggleSetting('captionsEnabled', value)} />
                <SettingToggle label="Whiteboard" checked={whiteboardEnabled} onChange={(value) => onToggleSetting('whiteboardEnabled', value)} />
                <SettingToggle label="Guest Draw" checked={whiteboardWriteEnabled} onChange={(value) => onToggleSetting('whiteboardWriteEnabled', value)} />
                <SettingToggle label="Polls" checked={pollEnabled} onChange={(value) => onToggleSetting('pollsEnabled', value)} />
                <SettingToggle label="Questions" checked={questionEnabled} onChange={(value) => onToggleSetting('questionsEnabled', value)} />
                <SettingToggle label="Alerts" checked={settings?.notificationsEnabled !== false} onChange={(value) => onToggleSetting('notificationsEnabled', value)} />
              </div>
            </section>
          )}

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Live Captions</span>
              <span className={styles.sectionCount}>{captions.length}</span>
            </div>

            <div className={styles.listCard}>
              {captions.length === 0 ? (
                <div className={styles.empty}>No captions yet.</div>
              ) : (
                captions.slice(-12).map((caption) => (
                  <div key={caption.id} className={styles.captionItem}>
                    <span className={styles.captionSpeaker}>{caption.speakerName}</span>
                    <span className={styles.captionText}>{caption.text}</span>
                  </div>
                ))
              )}
            </div>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Polls</span>
              <span className={styles.sectionCount}>{activePolls.length}</span>
            </div>

            {isModerator && (
              <div className={styles.editorCard}>
                <input
                  className={styles.input}
                  placeholder="Poll question"
                  value={pollQuestion}
                  onChange={(event) => setPollQuestion(event.target.value)}
                  disabled={!pollEnabled}
                />
                <div className={styles.inputGrid}>
                  {pollOptions.map((option, index) => (
                    <input
                      key={index}
                      className={styles.input}
                      placeholder={`Option ${index + 1}`}
                      value={option}
                      onChange={(event) => {
                        setPollOptions((prev) => prev.map((item, optionIndex) => optionIndex === index ? event.target.value : item));
                      }}
                      disabled={!pollEnabled}
                    />
                  ))}
                </div>
                <div className={styles.toolRow}>
                  <button className={styles.secondaryBtn} onClick={() => setPollOptions((prev) => [...prev, ''])} disabled={pollOptions.length >= 6}>
                    Add Option
                  </button>
                  <button className={styles.primaryBtn} onClick={handleCreatePoll} disabled={!pollEnabled}>
                    Launch Poll
                  </button>
                </div>
              </div>
            )}

            <div className={styles.listCard}>
              {polls.length === 0 && <div className={styles.empty}>No polls created yet.</div>}
              {polls.map((poll) => (
                <div key={poll.id} className={styles.pollCard}>
                  <div className={styles.pollTop}>
                    <strong>{poll.question}</strong>
                    {poll.closed && <span className={styles.closedBadge}>Closed</span>}
                  </div>
                  {poll.options.map((option) => (
                    <button
                      key={option.id}
                      className={styles.voteBtn}
                      onClick={() => onVotePoll(poll.id, option.id)}
                      disabled={poll.closed || !pollEnabled}
                    >
                      <span>{option.text}</span>
                      <span>{option.votes}</span>
                    </button>
                  ))}
                  {isModerator && !poll.closed && (
                    <button className={styles.secondaryBtn} onClick={() => onClosePoll(poll.id)}>
                      Close Poll
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Q&A</span>
              <span className={styles.sectionCount}>{questions.length}</span>
            </div>

            <div className={styles.editorCard}>
              <textarea
                className={styles.textarea}
                placeholder="Ask a question..."
                value={questionText}
                onChange={(event) => setQuestionText(event.target.value)}
                disabled={!questionEnabled}
              />
              <button className={styles.primaryBtn} onClick={handleSubmitQuestion} disabled={!questionEnabled}>
                Submit Question
              </button>
            </div>

            <div className={styles.listCard}>
              {questions.length === 0 && <div className={styles.empty}>No questions yet.</div>}
              {questions.map((question) => (
                <div key={question.id} className={styles.questionCard}>
                  <div className={styles.questionTop}>
                    <strong>{question.authorName}</strong>
                    <span className={styles.questionMeta}>{formatTime(question.createdAt)}</span>
                  </div>
                  <p className={styles.questionText}>{question.text}</p>
                  <div className={styles.questionBadges}>
                    {question.pinned && <span className={styles.closedBadge}>Pinned</span>}
                    {question.answered && <span className={styles.closedBadge}>Answered</span>}
                  </div>
                  {isModerator && (
                    <div className={styles.toolRow}>
                      <button className={styles.secondaryBtn} onClick={() => onUpdateQuestion(question.id, { answered: !question.answered })}>
                        {question.answered ? 'Mark Open' : 'Mark Answered'}
                      </button>
                      <button className={styles.secondaryBtn} onClick={() => onUpdateQuestion(question.id, { pinned: !question.pinned })}>
                        {question.pinned ? 'Unpin' : 'Pin'}
                      </button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </section>

          <section className={styles.section}>
            <div className={styles.sectionHeader}>
              <span className={styles.sectionTitle}>Shared Files</span>
              <span className={styles.sectionCount}>{files.length}</span>
            </div>

            <div className={styles.editorCard}>
              <label className={`${styles.fileInputLabel} ${!fileSharingEnabled ? styles.fileInputDisabled : ''}`}>
                <input type="file" className={styles.fileInput} onChange={handleFileChange} disabled={!fileSharingEnabled} />
                Upload File
              </label>
            </div>

            <div className={styles.listCard}>
              {files.length === 0 && <div className={styles.empty}>No shared files yet.</div>}
              {files.map((file) => (
                <div key={file.id} className={styles.fileCard}>
                  <div className={styles.fileCopy}>
                    <div className={styles.fileName}>{file.name}</div>
                    <div className={styles.fileMeta}>{file.senderName} | {formatBytes(file.size)}</div>
                  </div>
                  <button className={styles.secondaryBtn} onClick={() => downloadDataUrl(file)}>
                    Download
                  </button>
                </div>
              ))}
            </div>
          </section>

          <section className={styles.section}>
            {renderWhiteboard(false)}
          </section>
        </div>
      </div>

      {whiteboardExpanded && (
        <div className={styles.whiteboardModal} onClick={() => setWhiteboardExpanded(false)}>
          <div className={styles.whiteboardModalCard} onClick={(event) => event.stopPropagation()}>
            <div className={styles.whiteboardModalHeader}>
              <div>
                <div className={styles.title}>Expanded Whiteboard</div>
                <div className={styles.sectionHint}>Press `Esc` or use the button to close.</div>
              </div>
              <button className={styles.closeBtn} onClick={() => setWhiteboardExpanded(false)}>x</button>
            </div>
            {renderWhiteboard(true)}
          </div>
        </div>
      )}
    </>
  );
}

function SettingToggle({ label, checked, onChange }) {
  return (
    <button className={`${styles.toggleCard} ${checked ? styles.toggleCardActive : ''}`} onClick={() => onChange(!checked)}>
      <span>{label}</span>
      <span>{checked ? 'On' : 'Off'}</span>
    </button>
  );
}

function WhiteboardCanvas({
  strokes,
  disabled,
  color,
  size,
  onStroke,
  canvasWidth = 760,
  canvasHeight = 420
}) {
  const canvasRef = useRef(null);
  const draftRef = useRef([]);
  const drawingRef = useRef(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const context = canvas.getContext('2d');
    context.clearRect(0, 0, canvas.width, canvas.height);
    strokes.forEach((stroke) => {
      drawStroke(context, stroke);
    });
  }, [strokes]);

  const getPoint = (event) => {
    const rect = canvasRef.current.getBoundingClientRect();
    const point = 'touches' in event ? event.touches[0] : event;
    return {
      x: (point.clientX - rect.left) / rect.width,
      y: (point.clientY - rect.top) / rect.height
    };
  };

  const start = (event) => {
    if (disabled) return;
    drawingRef.current = true;
    draftRef.current = [getPoint(event)];
  };

  const move = (event) => {
    if (!drawingRef.current || disabled) return;
    draftRef.current.push(getPoint(event));
    const canvas = canvasRef.current;
    const context = canvas.getContext('2d');
    const draftStroke = { points: draftRef.current, color, size };
    context.clearRect(0, 0, canvas.width, canvas.height);
    strokes.forEach((stroke) => drawStroke(context, stroke));
    drawStroke(context, draftStroke);
  };

  const end = () => {
    if (!drawingRef.current || disabled) return;
    drawingRef.current = false;
    if (draftRef.current.length > 1) {
      onStroke({
        points: draftRef.current,
        color,
        size
      });
    }
    draftRef.current = [];
  };

  return (
    <div className={styles.whiteboardWrap}>
      {disabled && (
        <div className={styles.whiteboardDisabled}>
          Only host or co-host can draw until permission is enabled.
        </div>
      )}
      <canvas
        ref={canvasRef}
        width={canvasWidth}
        height={canvasHeight}
        className={styles.whiteboard}
        onMouseDown={start}
        onMouseMove={move}
        onMouseUp={end}
        onMouseLeave={end}
        onTouchStart={start}
        onTouchMove={move}
        onTouchEnd={end}
      />
    </div>
  );
}

function drawStroke(context, stroke) {
  const points = stroke.points || [];
  if (points.length < 2) return;

  context.strokeStyle = stroke.color || '#2f7cf6';
  context.lineWidth = stroke.size || 3;
  context.lineJoin = 'round';
  context.lineCap = 'round';
  context.beginPath();
  context.moveTo(points[0].x * context.canvas.width, points[0].y * context.canvas.height);
  for (let index = 1; index < points.length; index += 1) {
    context.lineTo(points[index].x * context.canvas.width, points[index].y * context.canvas.height);
  }
  context.stroke();
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read the selected file.'));
    reader.readAsDataURL(file);
  });
}

function downloadDataUrl(file) {
  const link = document.createElement('a');
  link.href = file.data;
  link.download = file.name;
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatTime(timestamp) {
  return new Date(timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function capitalize(value) {
  return value.charAt(0).toUpperCase() + value.slice(1);
}
