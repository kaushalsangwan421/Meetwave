package com.meetwave.model;

import jakarta.persistence.*;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

@Entity
@Table(name = "meetings")
public class Meeting {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(unique = true, nullable = false)
    private String meetingCode;

    @Column(nullable = false)
    private String title;

    @Column(nullable = false)
    private String hostName;

    @Column(nullable = false)
    private String hostEmail;

    @Column(nullable = false)
    private String hostToken;

    private LocalDateTime createdAt;
    private LocalDateTime scheduledAt;
    private boolean active;
    private boolean locked;

    @ElementCollection
    @CollectionTable(name = "meeting_participants", joinColumns = @JoinColumn(name = "meeting_id"))
    @Column(name = "participant_name")
    private List<String> participants = new ArrayList<>();

    public Meeting() {}

    public Meeting(String meetingCode, String title, String hostName, String hostEmail) {
        this.meetingCode = meetingCode;
        this.title = title;
        this.hostName = hostName;
        this.hostEmail = hostEmail;
        this.hostToken = UUID.randomUUID().toString();
        this.createdAt = LocalDateTime.now();
        this.active = true;
        this.locked = false;
    }

    // Getters and Setters
    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }

    public String getMeetingCode() { return meetingCode; }
    public void setMeetingCode(String meetingCode) { this.meetingCode = meetingCode; }

    public String getTitle() { return title; }
    public void setTitle(String title) { this.title = title; }

    public String getHostName() { return hostName; }
    public void setHostName(String hostName) { this.hostName = hostName; }

    public String getHostEmail() { return hostEmail; }
    public void setHostEmail(String hostEmail) { this.hostEmail = hostEmail; }

    public String getHostToken() { return hostToken; }
    public void setHostToken(String hostToken) { this.hostToken = hostToken; }

    public LocalDateTime getCreatedAt() { return createdAt; }
    public void setCreatedAt(LocalDateTime createdAt) { this.createdAt = createdAt; }

    public LocalDateTime getScheduledAt() { return scheduledAt; }
    public void setScheduledAt(LocalDateTime scheduledAt) { this.scheduledAt = scheduledAt; }

    public boolean isActive() { return active; }
    public void setActive(boolean active) { this.active = active; }

    public boolean isLocked() { return locked; }
    public void setLocked(boolean locked) { this.locked = locked; }

    public List<String> getParticipants() { return participants; }
    public void setParticipants(List<String> participants) { this.participants = participants; }
}
