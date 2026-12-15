package com.example.aichinese.service;

import static org.springframework.http.HttpStatus.CONFLICT;

import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import com.example.aichinese.entity.OperationReceipt;
import com.example.aichinese.entity.SupportRequest;
import com.example.aichinese.repository.OperationReceiptRepository;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;

import lombok.RequiredArgsConstructor;

/** A retry of the same write returns its committed result. The receipt and domain write share a transaction. */
@Service
@RequiredArgsConstructor
public class OperationReceipts {

    private final OperationReceiptRepository repository;
    private final ObjectMapper json;

    /** Hashes the same ordered JSON fields for retries and editor revisions. Keep the tree representation stable. */
    public String fingerprint(Object input) {
        return SecureTokens.sha256Hex(json.valueToTree(input).toString());
    }

    private <T> Optional<T> replay(OperationReceipt stored, Long actorId, String hash, Class<T> type) {
        Long owner = stored.getActor() == null ? null : stored.getActor().getId();
        if (!Objects.equals(owner, actorId) || !stored.getRequestHash().equals(hash)) {
            throw new ResponseStatusException(CONFLICT, "This submission no longer matches the original request.");
        }
        try {
            return stored.getResult() == null ? Optional.empty() : Optional.of(json.readValue(stored.getResult(), type));
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Unreadable operation receipt", e);
        }
    }

    /** Optional preflight for operations that do expensive work before opening their write transaction. */
    @Transactional(readOnly = true)
    public <T> Optional<T> completed(UUID key, Long actorId, Object input, Class<T> type) {
        if (key == null) {
            return Optional.empty();
        }
        return repository.findById(key.toString()).flatMap(row -> replay(row, actorId, fingerprint(input), type));
    }

    public record ExternalPreparation<T>(Optional<T> completed, boolean callProvider) {
    }

    /** Reserve a single external call. After interruption the caller must recover without repeating the external request. */
    @Transactional(propagation = Propagation.MANDATORY)
    public <T> ExternalPreparation<T> prepareExternal(UUID key, Long actorId, Object input, Class<T> type,
            Duration activeWindow, String busyMessage) {
        String hash = fingerprint(input);
        repository.lockOrCreate(key.toString(), actorId, hash);
        OperationReceipt receipt = repository.findById(key.toString()).orElseThrow();
        var result = replay(receipt, actorId, hash, type);
        if (result.isPresent()) {
            return new ExternalPreparation<>(result, false);
        }
        LocalDateTime now = LocalDateTime.now();
        LocalDateTime previous = receipt.getStartedAt();
        if (previous != null && previous.isAfter(now.minus(activeWindow))) {
            throw new ResponseStatusException(CONFLICT, busyMessage);
        }
        receipt.setStartedAt(now);
        return new ExternalPreparation<>(Optional.empty(), previous == null);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void releaseBeforeProvider(UUID key, Long actorId) {
        repository.releaseBeforeProvider(key.toString(), actorId);
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public <T> T run(UUID key, Long actorId, Object input, Class<T> type, Supplier<T> write) {
        return runWithReference(key, actorId, input, type, write, Function.identity(), Function.identity());
    }

    /** Store only the reference needed to rebuild a current response when the original acknowledgement was lost. */
    @Transactional(propagation = Propagation.MANDATORY)
    public <T, R> T runWithReference(UUID key, Long actorId, Object input, Class<R> type, Supplier<T> write,
            Function<T, R> reference, Function<R, T> reload) {
        if (key == null) {
            return write.get();
        }
        String hash = fingerprint(input);
        repository.lockOrCreate(key.toString(), actorId, hash);
        OperationReceipt receipt = repository.findById(key.toString()).orElseThrow();
        var prior = replay(receipt, actorId, hash, type);
        if (prior.isPresent()) {
            return reload.apply(prior.get());
        }
        T result = Objects.requireNonNull(write.get());
        // Some domain writes flush and clear the persistence context before returning.
        repository.getReferenceById(key.toString()).setResult(json.valueToTree(reference.apply(result)).toString());
        return result;
    }

    /** Ticket erasure also removes its submission and reply receipts, including anonymous submissions. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void attachToSupportRequest(UUID key, SupportRequest request) {
        if (key != null) {
            repository.getReferenceById(key.toString()).setSupportRequest(request);
        }
    }
}
