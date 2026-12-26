package com.example.aichinese.dto;

import java.util.List;
import java.util.function.Function;

import org.springframework.data.domain.Page;

import com.fasterxml.jackson.annotation.JsonProperty;

/** One page of a list; {@code totalPages} is always derived from {@code totalItems} and {@code size}. */
public record PageResponse<T>(
        List<T> items,
        int page,
        int size,
        long totalItems) {

    /** A page whose query already returned the response type. */
    public static <T> PageResponse<T> from(Page<T> source) {
        return new PageResponse<>(source.getContent(), source.getNumber(), source.getSize(), source.getTotalElements());
    }

    /** The content of {@code source} mapped item by item, with its page, size and total. */
    public static <E, T> PageResponse<T> from(Page<E> source, Function<? super E, ? extends T> mapper) {
        return from(source.map(mapper));
    }

    @JsonProperty("totalPages")
    public long totalPages() {
        return Math.ceilDiv(totalItems, size);
    }
}
