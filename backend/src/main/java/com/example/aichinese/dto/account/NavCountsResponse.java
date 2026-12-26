package com.example.aichinese.dto.account;

import com.fasterxml.jackson.annotation.JsonInclude;

/** Sidebar badge counts for the signed-in user. A count that does not apply to the user's roles is left out. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record NavCountsResponse(Long mistakes, Long aiReports, Long supportOpen) {
}
