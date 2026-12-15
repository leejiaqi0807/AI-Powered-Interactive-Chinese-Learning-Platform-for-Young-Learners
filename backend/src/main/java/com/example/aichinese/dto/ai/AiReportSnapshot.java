package com.example.aichinese.dto.ai;

/** A reported prompt and answer before personal data is removed. Never log the contents. */
public record AiReportSnapshot(String prompt, String response) {

    @Override
    public String toString() {
        return "AiReportSnapshot";
    }
}
