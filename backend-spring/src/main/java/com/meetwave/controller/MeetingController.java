package com.meetwave.controller;

import com.meetwave.model.Meeting;
import com.meetwave.service.MeetingService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.HashMap;
import java.util.Map;
import java.util.Optional;

@RestController
@RequestMapping("/api/meetings")
@CrossOrigin(origins = "*")
public class MeetingController {

    @Autowired
    private MeetingService meetingService;

    @PostMapping("/create")
    public ResponseEntity<?> createMeeting(@RequestBody Map<String, String> body) {
        String title = body.getOrDefault("title", "My Meeting");
        String hostName = body.getOrDefault("hostName", "Host");
        String hostEmail = body.getOrDefault("hostEmail", "");

        Meeting meeting = meetingService.createMeeting(title, hostName, hostEmail);
        return ResponseEntity.ok(meetingToMap(meeting, true));
    }

    @GetMapping("/join/{code}")
    public ResponseEntity<?> joinMeeting(@PathVariable String code) {
        Optional<Meeting> meeting = meetingService.getMeetingByCode(code);
        if (meeting.isEmpty()) {
            Map<String, String> error = new HashMap<>();
            error.put("error", "Meeting not found");
            return ResponseEntity.status(HttpStatus.NOT_FOUND).body(error);
        }
        if (!meeting.get().isActive()) {
            return errorResponse(HttpStatus.BAD_REQUEST, "Meeting has ended");
        }
        return ResponseEntity.ok(meetingToMap(meeting.get(), false));
    }

    @PostMapping("/{code}/participant")
    public ResponseEntity<?> addParticipant(
            @PathVariable String code,
            @RequestBody Map<String, String> body) {
        String name = body.getOrDefault("name", "Guest");
        String token = body.getOrDefault("token", "");
        try {
            Meeting meeting = meetingService.addParticipant(code, name, token);
            return ResponseEntity.ok(meetingToMap(meeting, false));
        } catch (IllegalStateException e) {
            HttpStatus status = e.getMessage().toLowerCase().contains("locked")
                    ? HttpStatus.LOCKED
                    : HttpStatus.CONFLICT;
            return errorResponse(status, e.getMessage());
        } catch (RuntimeException e) {
            return errorResponse(HttpStatus.NOT_FOUND, extractErrorMessage(e, "Meeting not found"));
        }
    }

    @PostMapping("/{code}/end")
    public ResponseEntity<?> endMeeting(
            @PathVariable String code,
            @RequestBody(required = false) Map<String, String> body) {
        String token = body == null ? "" : body.getOrDefault("token", "");
        try {
            Meeting meeting = meetingService.endMeeting(code, token);
            return ResponseEntity.ok(meetingToMap(meeting, false));
        } catch (SecurityException e) {
            return errorResponse(HttpStatus.FORBIDDEN, extractErrorMessage(e, "Only the host can end this meeting"));
        } catch (RuntimeException e) {
            return errorResponse(HttpStatus.NOT_FOUND, extractErrorMessage(e, "Meeting not found"));
        }
    }

    @PostMapping("/{code}/verify-host")
    public ResponseEntity<?> verifyHost(
            @PathVariable String code,
            @RequestBody(required = false) Map<String, String> body) {
        String token = body == null ? "" : body.getOrDefault("token", "");
        Map<String, Object> result = new HashMap<>();
        result.put("authorized", meetingService.verifyHostToken(code, token));
        return ResponseEntity.ok(result);
    }

    @PostMapping("/{code}/lock")
    public ResponseEntity<?> setLock(
            @PathVariable String code,
            @RequestBody Map<String, Object> body) {
        String token = String.valueOf(body.getOrDefault("token", ""));
        boolean locked = Boolean.parseBoolean(String.valueOf(body.getOrDefault("locked", false)));

        try {
            Meeting meeting = meetingService.setLocked(code, token, locked);
            return ResponseEntity.ok(meetingToMap(meeting, false));
        } catch (SecurityException e) {
            return errorResponse(HttpStatus.FORBIDDEN, extractErrorMessage(e, "Only the host can change room access"));
        } catch (RuntimeException e) {
            return errorResponse(HttpStatus.NOT_FOUND, extractErrorMessage(e, "Meeting not found"));
        }
    }

    @GetMapping("/validate/{code}")
    public ResponseEntity<?> validateCode(@PathVariable String code) {
        Optional<Meeting> meeting = meetingService.getMeetingByCode(code);
        Map<String, Object> result = new HashMap<>();
        result.put("valid", meeting.isPresent());
        result.put("active", meeting.map(Meeting::isActive).orElse(false));
        result.put("locked", meeting.map(Meeting::isLocked).orElse(false));

        if (meeting.isEmpty()) {
            result.put("message", "Meeting not found. Check the code and try again.");
        } else if (!meeting.get().isActive()) {
            result.put("message", "This meeting has already ended.");
        } else if (meeting.get().isLocked()) {
            result.put("message", "This meeting is locked by the host.");
        } else {
            result.put("message", "Meeting is active.");
        }

        return ResponseEntity.ok(result);
    }

    @GetMapping("/health")
    public ResponseEntity<?> health() {
        Map<String, Object> result = new HashMap<>();
        result.put("status", "ok");
        return ResponseEntity.ok(result);
    }

    private ResponseEntity<Map<String, String>> errorResponse(HttpStatus status, String message) {
        Map<String, String> error = new HashMap<>();
        error.put("error", message);
        return ResponseEntity.status(status).body(error);
    }

    private String extractErrorMessage(Exception exception, String fallback) {
        return exception.getMessage() == null || exception.getMessage().isBlank()
                ? fallback
                : exception.getMessage();
    }

    private Map<String, Object> meetingToMap(Meeting meeting, boolean includeSensitive) {
        Map<String, Object> map = new HashMap<>();
        map.put("id", meeting.getId());
        map.put("meetingCode", meeting.getMeetingCode());
        map.put("title", meeting.getTitle());
        map.put("hostName", meeting.getHostName());
        map.put("hostEmail", meeting.getHostEmail());
        map.put("active", meeting.isActive());
        map.put("locked", meeting.isLocked());
        map.put("participants", meeting.getParticipants());
        map.put("createdAt", meeting.getCreatedAt());
        if (includeSensitive) {
            map.put("hostToken", meeting.getHostToken());
        }
        return map;
    }
}
