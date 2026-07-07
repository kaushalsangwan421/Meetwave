package com.meetwave.service;

import com.meetwave.model.Meeting;
import com.meetwave.repository.MeetingRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.security.SecureRandom;
import java.util.List;
import java.util.Optional;

@Service
public class MeetingService {

    @Autowired
    private MeetingRepository meetingRepository;

    private static final String CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    private static final SecureRandom random = new SecureRandom();
    private static final int MAX_TITLE_LENGTH = 80;
    private static final int MAX_NAME_LENGTH = 48;
    private static final int MAX_EMAIL_LENGTH = 120;

    public Meeting createMeeting(String title, String hostName, String hostEmail) {
        String code = generateUniqueCode();
        Meeting meeting = new Meeting(
                code,
                normalizeValue(title, "My Meeting", MAX_TITLE_LENGTH),
                normalizeValue(hostName, "Host", MAX_NAME_LENGTH),
                normalizeOptionalValue(hostEmail, MAX_EMAIL_LENGTH)
        );
        meeting.getParticipants().add(meeting.getHostName());
        return meetingRepository.save(meeting);
    }

    public Optional<Meeting> getMeetingByCode(String code) {
        return meetingRepository.findByMeetingCode(normalizeCode(code));
    }

    public boolean meetingExists(String code) {
        return meetingRepository.existsByMeetingCode(normalizeCode(code));
    }

    public Meeting addParticipant(String code, String participantName, String token) {
        Meeting meeting = getRequiredMeeting(code);

        if (!meeting.isActive()) {
            throw new IllegalStateException("Meeting has ended");
        }

        boolean hostAuthorized = isHostTokenValid(meeting, token);
        if (meeting.isLocked() && !hostAuthorized) {
            throw new IllegalStateException("Meeting is locked by the host");
        }

        String normalizedParticipant = normalizeValue(participantName, "Guest", MAX_NAME_LENGTH);
        if (!containsParticipant(meeting.getParticipants(), normalizedParticipant)) {
            meeting.getParticipants().add(normalizedParticipant);
            meetingRepository.save(meeting);
        }
        return meeting;
    }

    public Meeting endMeeting(String code, String token) {
        Meeting meeting = getRequiredMeeting(code);
        ensureHostAuthorized(meeting, token);
        meeting.setActive(false);
        return meetingRepository.save(meeting);
    }

    public Meeting setLocked(String code, String token, boolean locked) {
        Meeting meeting = getRequiredMeeting(code);
        ensureHostAuthorized(meeting, token);
        meeting.setLocked(locked);
        return meetingRepository.save(meeting);
    }

    public boolean verifyHostToken(String code, String token) {
        return meetingRepository.findByMeetingCode(normalizeCode(code))
                .map((meeting) -> isHostTokenValid(meeting, token))
                .orElse(false);
    }

    private String generateUniqueCode() {
        String code;
        do {
            code = generateCode();
        } while (meetingRepository.existsByMeetingCode(code));
        return code;
    }

    private String generateCode() {
        // Format: XXX-XXX-XXX
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < 9; i++) {
            if (i == 3 || i == 6) sb.append('-');
            sb.append(CHARS.charAt(random.nextInt(CHARS.length())));
        }
        return sb.toString();
    }

    private String normalizeCode(String code) {
        return normalizeValue(code, "", 32).toUpperCase();
    }

    private Meeting getRequiredMeeting(String code) {
        return meetingRepository.findByMeetingCode(normalizeCode(code))
                .orElseThrow(() -> new RuntimeException("Meeting not found"));
    }

    private void ensureHostAuthorized(Meeting meeting, String token) {
        if (!isHostTokenValid(meeting, token)) {
            throw new SecurityException("Only the host can perform this action");
        }
    }

    private boolean isHostTokenValid(Meeting meeting, String token) {
        String normalizedToken = normalizeOptionalValue(token, 128);
        return !normalizedToken.isEmpty() && normalizedToken.equals(meeting.getHostToken());
    }

    private boolean containsParticipant(List<String> participants, String candidate) {
        return participants.stream().anyMatch((participant) -> participant.equalsIgnoreCase(candidate));
    }

    private String normalizeValue(String value, String fallback, int maxLength) {
        if (value == null) {
            return fallback;
        }

        String trimmed = value.trim().replaceAll("\\s+", " ");
        if (trimmed.isEmpty()) {
            return fallback;
        }

        return trimToLength(trimmed, maxLength);
    }

    private String normalizeOptionalValue(String value, int maxLength) {
        if (value == null) {
            return "";
        }

        return trimToLength(value.trim(), maxLength);
    }

    private String trimToLength(String value, int maxLength) {
        if (value.length() <= maxLength) {
            return value;
        }

        return value.substring(0, maxLength);
    }
}
